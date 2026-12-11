import type { ILxSong } from '@/api/music'
import { proxyMusicRequest } from '@/api/music'

export interface LxInitInfo {
  sources: Record<string, { name?: string, type?: string, actions?: string[], qualitys?: string[] }>
}

/**
 * 在隔离 Web Worker 沙箱中执行 LX Music 自定义音源脚本：
 * - 主线程零 eval，脚本内联到独立 IIFE + Blob Worker 执行（不触发 CSP 'unsafe-eval' 限制，且不污染脚本作用域）
 * - 完整兼容 LX Music v2 globalThis.lx API（EVENT_NAMES / on / send / request / utils.buffer / utils.crypto.md5）
 * - 所有 lx.request(...) 请求通过 Worker 代理转发以解决 CORS 与 Referer 限制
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

    const rawSong = JSON.parse(JSON.stringify(song))
    const plainSong = {
      ...rawSong,
      songmid: rawSong.songmid || rawSong.meta?.songId || rawSong.id,
      hash: rawSong.hash || rawSong.meta?.hash || rawSong.id,
    }
    const prelude = `
      (() => {
        const __EVENT_NAMES = { inited: 'inited', request: 'request', updateAlert: 'updateAlert' };
        let __requestHandler = null;
        const __pendingHttp = new Map();
        let __httpSeq = 0;

        // 轻量级同步 MD5（兼容 lx.utils.crypto.md5）
        function __md5(str) {
          const utf8 = unescape(encodeURIComponent(String(str)));
          const x = [];
          for (let i = 0; i < utf8.length; i += 4) {
            x[i >> 2] = (utf8.charCodeAt(i) & 0xff)
              | ((utf8.charCodeAt(i + 1) & 0xff) << 8)
              | ((utf8.charCodeAt(i + 2) & 0xff) << 16)
              | ((utf8.charCodeAt(i + 3) & 0xff) << 24);
          }
          x[utf8.length >> 2] = (x[utf8.length >> 2] || 0) | (0x80 << ((utf8.length % 4) * 8));
          x[(((utf8.length + 8) >> 6) << 4) + 14] = utf8.length * 8;
          let a = 1732584193, b = -271733879, c = -1732584194, d = 271733878;
          const add = (m, n) => ((m + n) | 0);
          const rol = (num, cnt) => (num << cnt) | (num >>> (32 - cnt));
          const cmn = (q, a0, b0, x0, s, t) => add(rol(add(add(a0, q), add(x0, t)), s), b0);
          const ff = (a0, b0, c0, d0, x0, s, t) => cmn((b0 & c0) | ((~b0) & d0), a0, b0, x0, s, t);
          const gg = (a0, b0, c0, d0, x0, s, t) => cmn((b0 & d0) | (c0 & (~d0)), a0, b0, x0, s, t);
          const hh = (a0, b0, c0, d0, x0, s, t) => cmn(b0 ^ c0 ^ d0, a0, b0, x0, s, t);
          const ii = (a0, b0, c0, d0, x0, s, t) => cmn(c0 ^ (b0 | (~d0)), a0, b0, x0, s, t);
          for (let i = 0; i < x.length; i += 16) {
            const oa = a, ob = b, oc = c, od = d;
            const xi = (idx) => x[i + idx] || 0;
            a = ff(a, b, c, d, xi(0), 7, -680876936); d = ff(d, a, b, c, xi(1), 12, -389564586); c = ff(c, d, a, b, xi(2), 17, 606105819); b = ff(b, c, d, a, xi(3), 22, -1044525330);
            a = ff(a, b, c, d, xi(4), 7, -176418897); d = ff(d, a, b, c, xi(5), 12, 1200080426); c = ff(c, d, a, b, xi(6), 17, -1473231341); b = ff(b, c, d, a, xi(7), 22, -45705983);
            a = ff(a, b, c, d, xi(8), 7, 1770035416); d = ff(d, a, b, c, xi(9), 12, -1958414417); c = ff(c, d, a, b, xi(10), 17, -42063); b = ff(b, c, d, a, xi(11), 22, -1990404162);
            a = ff(a, b, c, d, xi(12), 7, 1804603682); d = ff(d, a, b, c, xi(13), 12, -40341101); c = ff(c, d, a, b, xi(14), 17, -1502002290); b = ff(b, c, d, a, xi(15), 22, 1236535329);
            a = gg(a, b, c, d, xi(1), 5, -165796510); d = gg(d, a, b, c, xi(6), 9, -1069501632); c = gg(c, d, a, b, xi(11), 14, 643717713); b = gg(b, c, d, a, xi(0), 20, -373897302);
            a = gg(a, b, c, d, xi(5), 5, -701558691); d = gg(d, a, b, c, xi(10), 9, 38016083); c = gg(c, d, a, b, xi(15), 14, -660478335); b = gg(b, c, d, a, xi(4), 20, -405537848);
            a = gg(a, b, c, d, xi(9), 5, 568446438); d = gg(d, a, b, c, xi(14), 9, -1019803690); c = gg(c, d, a, b, xi(3), 14, -187363961); b = gg(b, c, d, a, xi(8), 20, 1163531501);
            a = gg(a, b, c, d, xi(13), 5, -1444681467); d = gg(d, a, b, c, xi(2), 9, -51403784); c = gg(c, d, a, b, xi(7), 14, 1735328473); b = gg(b, c, d, a, xi(12), 20, -1926607734);
            a = hh(a, b, c, d, xi(5), 4, -378558); d = hh(d, a, b, c, xi(8), 11, -2022574463); c = hh(c, d, a, b, xi(11), 16, 1839030562); b = hh(b, c, d, a, xi(14), 23, -35309556);
            a = hh(a, b, c, d, xi(1), 4, -1530992060); d = hh(d, a, b, c, xi(4), 11, 1272893353); c = hh(c, d, a, b, xi(7), 16, -155497632); b = hh(b, c, d, a, xi(10), 23, -1094730640);
            a = hh(a, b, c, d, xi(13), 4, 681279174); d = hh(d, a, b, c, xi(0), 11, -358537222); c = hh(c, d, a, b, xi(3), 16, -722521979); b = hh(b, c, d, a, xi(6), 23, 76029189);
            a = hh(a, b, c, d, xi(9), 4, -640364487); d = hh(d, a, b, c, xi(12), 11, -421815835); c = hh(c, d, a, b, xi(15), 16, 530742520); b = hh(b, c, d, a, xi(2), 23, -995338651);
            a = ii(a, b, c, d, xi(0), 6, -198630844); d = ii(d, a, b, c, xi(7), 10, 1126891415); c = ii(c, d, a, b, xi(14), 15, -1416354905); b = ii(b, c, d, a, xi(5), 21, -57434055);
            a = ii(a, b, c, d, xi(12), 6, 1700485571); d = ii(d, a, b, c, xi(3), 10, -1894986606); c = ii(c, d, a, b, xi(10), 15, -1051523); b = ii(b, c, d, a, xi(1), 21, -2054922799);
            a = ii(a, b, c, d, xi(8), 6, 1873313359); d = ii(d, a, b, c, xi(15), 10, -30611744); c = ii(c, d, a, b, xi(6), 15, -1560198380); b = ii(b, c, d, a, xi(13), 21, 1309151649);
            a = ii(a, b, c, d, xi(4), 6, -145523070); d = ii(d, a, b, c, xi(11), 10, -1120210379); c = ii(c, d, a, b, xi(2), 15, 718787259); b = ii(b, c, d, a, xi(9), 21, -343485551);
            a = add(a, oa); b = add(b, ob); c = add(c, oc); d = add(d, od);
          }
          const hex = (n) => {
            let s = '';
            for (let j = 0; j < 4; j++) s += ((n >> (j * 8 + 4)) & 0xf).toString(16) + ((n >> (j * 8)) & 0xf).toString(16);
            return s;
          };
          return hex(a) + hex(b) + hex(c) + hex(d);
        }

        function __bufFrom(input, encoding) {
          if (input instanceof Uint8Array) return input;
          if (Array.isArray(input)) return new Uint8Array(input);
          const s = String(input ?? '');
          if (encoding === 'base64') {
            const bin = atob(s);
            const arr = new Uint8Array(bin.length);
            for (let i = 0; i < bin.length; i++) arr[i] = bin.charCodeAt(i);
            return arr;
          }
          if (encoding === 'hex') {
            const arr = new Uint8Array(s.length >> 1);
            for (let i = 0; i < arr.length; i++) arr[i] = parseInt(s.substr(i * 2, 2), 16);
            return arr;
          }
          return new TextEncoder().encode(s);
        }

        function __bufToString(buf, format) {
          const u8 = buf instanceof Uint8Array ? buf : new Uint8Array(buf || []);
          if (format === 'base64') {
            let bin = '';
            for (let i = 0; i < u8.length; i++) bin += String.fromCharCode(u8[i]);
            return btoa(bin);
          }
          if (format === 'hex') {
            let h = '';
            for (let i = 0; i < u8.length; i++) h += u8[i].toString(16).padStart(2, '0');
            return h;
          }
          return new TextDecoder().decode(u8);
        }

        globalThis.lx = {
          EVENT_NAMES: __EVENT_NAMES,
          version: '2.0.0',
          env: 'desktop',
          currentScriptInfo: { name: 'custom-source', description: '', version: '1.0.0', author: '', homepage: '' },
          on(event, fn) {
            if (event === __EVENT_NAMES.request) __requestHandler = fn;
          },
          send(event, data) {
            if (event === __EVENT_NAMES.inited) {
              self.postMessage({ type: 'inited', data });
            }
          },
          request(url, options, cb) {
            if (typeof options === 'function') { cb = options; options = {}; }
            const opts = options || {};
            let reqUrl = String(url || '');
            if (opts.qs && typeof opts.qs === 'object') {
              const sep = reqUrl.includes('?') ? '&' : '?';
              const q = Object.entries(opts.qs).map(([k, v]) => encodeURIComponent(k) + '=' + encodeURIComponent(String(v ?? ''))).join('&');
              if (q) reqUrl += sep + q;
            }
            const id = ++__httpSeq;
            __pendingHttp.set(id, cb);
            self.postMessage({ type: 'http', id, url: reqUrl, options: opts });
            return () => __pendingHttp.delete(id);
          },
          utils: {
            buffer: { from: __bufFrom, bufToString: __bufToString },
            crypto: {
              md5: __md5,
              randomBytes: (size) => crypto.getRandomValues(new Uint8Array(Number(size) || 16)),
            },
          },
        };

        self.onmessage = async (e) => {
          const msg = e.data;
          if (msg.type === 'http_res') {
            const cb = __pendingHttp.get(msg.id);
            __pendingHttp.delete(msg.id);
            if (cb) cb(msg.err ? new Error(msg.err) : null, msg.resp, msg.resp?.body);
            return;
          }
          if (msg.type === 'run') {
            try {
              if (!__requestHandler) {
                await new Promise((r) => setTimeout(r, 800));
              }
              if (!__requestHandler) throw new Error('音源未注册 request 监听器');
              const url = await __requestHandler({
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
      })();
    `

    const safeScript = String(script || '')
    const workerCode = `${prelude}\n;(function() {\ntry {\n${safeScript}\n} catch (err) {\n  self.postMessage({ type: 'error', message: err?.message || String(err) });\n}\n})();\n`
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
          const isForm = Boolean(msg.options?.form && !msg.options?.body)
          const resp = await proxyMusicRequest({
            url: msg.url,
            method: msg.options?.method || 'GET',
            headers: msg.options?.headers,
            body: msg.options?.body ?? msg.options?.form,
            isForm,
          })
          worker.postMessage({
            type: 'http_res',
            id: msg.id,
            resp: {
              statusCode: resp.statusCode,
              headers: resp.headers || {},
              body: resp.body,
            },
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
