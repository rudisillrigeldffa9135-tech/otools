import type { ILxSong } from '@/api/music'
import { proxyMusicRequest } from '@/api/music'

export interface LxInitInfo {
  sources: Record<string, { name?: string, type?: string, actions?: string[], qualitys?: string[] }>
}

/**
 * 在隔离 Web Worker 沙箱中执行 LX Music 自定义音源脚本：
 * - 主线程零 eval，脚本直接内联到 Blob Worker 顶层执行（不触发 CSP 'unsafe-eval' 限制）
 * - 所有 lx.request(...) 请求通过 Worker 代理转发以解决 CORS 与安全限制
 */
export function resolveMusicUrlInSandbox(
  script: string,
  song: ILxSong,
  quality: '128k' | '320k' | 'flac' = '320k',
  timeoutMs = 15000,
): Promise<{ url: string, initInfo?: LxInitInfo }> {
  return new Promise((resolve, reject) => {
    if (typeof Worker === 'undefined') {
      reject(new Error('当前运行环境不支持 Web Worker 沙箱'))
      return
    }

    const plainSong = JSON.parse(JSON.stringify(song))
    const prelude = `
      const EVENT_NAMES = { inited: 'inited', request: 'request', updateAlert: 'updateAlert' };
      let requestHandler = null;
      const pendingHttp = new Map();
      let httpSeq = 0;

      globalThis.lx = {
        EVENT_NAMES,
        version: '2.0.0',
        env: 'web',
        on(event, fn) {
          if (event === EVENT_NAMES.request) requestHandler = fn;
        },
        send(event, data) {
          if (event === EVENT_NAMES.inited) {
            self.postMessage({ type: 'inited', data });
          }
        },
        request(url, options, cb) {
          if (typeof options === 'function') { cb = options; options = {}; }
          const id = ++httpSeq;
          pendingHttp.set(id, cb);
          self.postMessage({ type: 'http', id, url, options: options || {} });
          return () => pendingHttp.delete(id);
        },
        utils: {
          buffer: { from: (s) => new TextEncoder().encode(String(s)) },
        },
      };

      self.onmessage = async (e) => {
        const msg = e.data;
        if (msg.type === 'http_res') {
          const cb = pendingHttp.get(msg.id);
          pendingHttp.delete(msg.id);
          if (cb) cb(msg.err ? new Error(msg.err) : null, msg.resp, msg.resp?.body);
          return;
        }
        if (msg.type === 'run') {
          try {
            if (!requestHandler) throw new Error('音源未注册 request 监听器');
            const url = await requestHandler({
              source: msg.song.source || 'kw',
              action: 'musicUrl',
              info: { type: msg.quality, musicInfo: msg.song },
            });
            self.postMessage({ type: 'result', url });
          } catch (err) {
            self.postMessage({ type: 'error', message: err?.message || String(err) });
          }
        }
      };
    `

    const safeScript = String(script || '')
    const workerCode = `${prelude}\n;try {\n${safeScript}\n} catch (err) {\n  self.postMessage({ type: 'error', message: err?.message || String(err) });\n}\n`
    const blob = new Blob([workerCode], { type: 'application/javascript' })
    const workerUrl = URL.createObjectURL(blob)
    const worker = new Worker(workerUrl)
    let initInfo: LxInitInfo | undefined
    let timer: ReturnType<typeof setTimeout> | undefined

    const cleanup = () => {
      if (timer)
        clearTimeout(timer)
      worker.terminate()
      URL.revokeObjectURL(workerUrl)
    }

    timer = setTimeout(() => {
      cleanup()
      reject(new Error('音源解析超时'))
    }, timeoutMs)

    worker.onmessage = async (e) => {
      const msg = e.data
      if (msg.type === 'inited') {
        initInfo = msg.data
      }
      else if (msg.type === 'http') {
        try {
          const resp = await proxyMusicRequest({
            url: msg.url,
            method: msg.options?.method || 'GET',
            headers: msg.options?.headers,
            body: msg.options?.body || msg.options?.form,
          })
          worker.postMessage({
            type: 'http_res',
            id: msg.id,
            resp: { statusCode: resp.statusCode, body: resp.body },
          })
        }
        catch (err: any) {
          worker.postMessage({
            type: 'http_res',
            id: msg.id,
            err: err?.message || '代理请求失败',
          })
        }
      }
      else if (msg.type === 'result') {
        cleanup()
        if (typeof msg.url === 'string' && /^https?:\/\/.+/.test(msg.url))
          resolve({ url: msg.url, initInfo })
        else
          reject(new Error('音源未返回有效播放地址'))
      }
      else if (msg.type === 'error') {
        cleanup()
        reject(new Error(msg.message || '音源解析失败'))
      }
    }

    worker.onerror = (err) => {
      cleanup()
      reject(new Error(err.message || '音源沙箱异常'))
    }

    worker.postMessage({ type: 'run', song: plainSong, quality })
  })
}
