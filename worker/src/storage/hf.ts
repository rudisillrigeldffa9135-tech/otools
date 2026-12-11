import type { StorageConfig, StorageObjectRef, StorageProbeResult, StorageReadResult } from './types'
import { ApiError } from '../lib'

export interface ParsedHfRepo {
  kind: 'datasets' | 'buckets'
  owner: string
  name: string
  fullId: string
}

export function parseHfRepo(raw: string): ParsedHfRepo {
  const cleaned = raw.trim().replace(/^https?:\/\/huggingface\.co\//i, '').replace(/^\/+|\/+$/g, '')
  const parts = cleaned.split('/').filter(Boolean)
  if (parts.length === 2) {
    return { kind: 'datasets', owner: parts[0], name: parts[1], fullId: `${parts[0]}/${parts[1]}` }
  }
  if (parts.length === 3 && (parts[0] === 'datasets' || parts[0] === 'buckets')) {
    return { kind: parts[0], owner: parts[1], name: parts[2], fullId: `${parts[1]}/${parts[2]}` }
  }
  throw new ApiError(400, 'Hugging Face 仓库格式不正确，示例：datasets/username/otools-drive')
}

function encodeHfPath(key: string) {
  return key.split('/').filter(Boolean).map(encodeURIComponent).join('/')
}

async function sha256HexBytes(bytes: Uint8Array): Promise<string> {
  const digest = await crypto.subtle.digest('SHA-256', bytes as unknown as BufferSource)
  return Array.from(new Uint8Array(digest), b => b.toString(16).padStart(2, '0')).join('')
}

function hfHeaders(token: string, extra?: Record<string, string>) {
  return {
    'Authorization': `Bearer ${token}`,
    'User-Agent': 'otools-worker/1.0',
    ...extra,
  }
}

export async function hfPut(
  cfg: StorageConfig,
  key: string,
  body: ReadableStream<Uint8Array> | ArrayBuffer | Uint8Array | Blob,
  opts: { mime: string, fileName?: string },
): Promise<StorageObjectRef> {
  if (!cfg.hfEnabled || !cfg.hfToken || !cfg.hfRepo)
    throw new ApiError(503, 'Hugging Face 存储未配置或未启用')

  const repo = parseHfRepo(cfg.hfRepo)
  if (repo.kind === 'buckets')
    throw new ApiError(400, '当前 Worker 直传模式请使用 Private Dataset 仓库（如 datasets/用户名/仓库名）')

  let targetKey = key
  if (opts.fileName) {
    // eslint-disable-next-line no-control-regex
    const safeName = opts.fileName.replace(/^.*[\\/]/, '').replace(/[\u0000-\u001F\u007F]/g, '').trim().slice(0, 120)
    if (safeName && !targetKey.endsWith(safeName))
      targetKey = `${targetKey}_${safeName}`
  }

  const buf = body instanceof Uint8Array
    ? body
    : body instanceof ArrayBuffer
      ? new Uint8Array(body)
      : body instanceof Blob
        ? new Uint8Array(await body.arrayBuffer())
        : new Uint8Array(await new Response(body).arrayBuffer())

  const size = buf.byteLength
  const oid = await sha256HexBytes(buf)

  // 1. Git LFS Batch API 申请上传地址
  const batchRes = await fetch(`https://huggingface.co/datasets/${repo.fullId}.git/info/lfs/objects/batch`, {
    method: 'POST',
    headers: hfHeaders(cfg.hfToken, {
      'Accept': 'application/vnd.git-lfs+json',
      'Content-Type': 'application/vnd.git-lfs+json',
    }),
    body: JSON.stringify({
      operation: 'upload',
      transfers: ['basic', 'multipart'],
      hash_algo: 'sha256',
      objects: [{ oid, size }],
    }),
  })
  if (!batchRes.ok) {
    const errText = await batchRes.text().catch(() => '')
    throw new ApiError(502, `Hugging Face LFS 预检失败（HTTP ${batchRes.status}）：${errText.slice(0, 160)}`)
  }

  const batchJson = await batchRes.json() as {
    transfer?: string
    objects?: Array<{
      oid: string
      size: number
      error?: { code: number, message: string }
      actions?: {
        upload?: { href: string, header?: Record<string, string> }
        verify?: { href: string, header?: Record<string, string> }
      }
    }>
  }

  const obj = batchJson.objects?.[0]
  if (!obj)
    throw new ApiError(502, 'Hugging Face LFS 返回空对象')
  if (obj.error)
    throw new ApiError(502, `Hugging Face LFS 错误：${obj.error.message}`)

  // 2. 若仓库中尚无该 OID，则执行上传
  if (obj.actions?.upload) {
    const { href, header } = obj.actions.upload
    if (batchJson.transfer === 'multipart' && header?.chunk_size) {
      const chunkSize = Number(header.chunk_size)
      const partEntries = Object.entries(header)
        .filter(([k]) => /^\d+$/.test(k))
        .sort((a, b) => Number(a[0]) - Number(b[0]))
      const completedParts: Array<{ partNumber: number, etag: string }> = []
      for (const [partNumStr, partUrl] of partEntries) {
        const idx = Number(partNumStr) - 1
        const start = idx * chunkSize
        const slice = buf.subarray(start, Math.min(size, start + chunkSize))
        const putRes = await fetch(partUrl, {
          method: 'PUT',
          headers: { 'Content-Type': opts.mime || 'application/octet-stream' },
          body: slice,
        })
        if (!putRes.ok)
          throw new ApiError(502, `Hugging Face 分片 ${partNumStr} 上传失败（HTTP ${putRes.status}）`)
        const etag = (putRes.headers.get('ETag') || '').replace(/"/g, '')
        completedParts.push({ partNumber: Number(partNumStr), etag })
      }
      if (obj.actions.verify) {
        const verifyRes = await fetch(obj.actions.verify.href, {
          method: 'POST',
          headers: {
            'Accept': 'application/vnd.git-lfs+json',
            'Content-Type': 'application/vnd.git-lfs+json',
            ...(obj.actions.verify.header || {}),
          },
          body: JSON.stringify({ oid, parts: completedParts }),
        })
        if (!verifyRes.ok)
          throw new ApiError(502, `Hugging Face 分片校验失败（HTTP ${verifyRes.status}）`)
      }
    }
    else {
      const putRes = await fetch(href, {
        method: 'PUT',
        headers: {
          ...(header || {}),
          'Content-Type': opts.mime || 'application/octet-stream',
        },
        body: buf,
        signal: AbortSignal.timeout(55000),
      })
      if (!putRes.ok)
        throw new ApiError(502, `Hugging Face 对象上传失败（HTTP ${putRes.status}）`)
    }
  }

  // 3. Commit API 将 LFS 指针写入仓库目录
  const ndjson = [
    JSON.stringify({ key: 'header', value: { summary: `Upload ${targetKey}` } }),
    JSON.stringify({ key: 'lfsFile', value: { path: targetKey, algo: 'sha256', oid, size } }),
  ].join('\n')

  const commitRes = await fetch(`https://huggingface.co/api/datasets/${repo.fullId}/commit/main`, {
    method: 'POST',
    headers: hfHeaders(cfg.hfToken, { 'Content-Type': 'application/x-ndjson' }),
    body: ndjson,
  })
  if (!commitRes.ok) {
    const errText = await commitRes.text().catch(() => '')
    throw new ApiError(502, `Hugging Face 提交失败（HTTP ${commitRes.status}）：${errText.slice(0, 160)}`)
  }

  return {
    provider: 'hf',
    key: targetKey,
    meta: JSON.stringify({ repo: `datasets/${repo.fullId}`, oid, size }),
  }
}

export async function hfGet(
  cfg: StorageConfig,
  ref: StorageObjectRef,
  range?: { offset: number, length: number },
): Promise<StorageReadResult | null> {
  if (!cfg.hfEnabled || !cfg.hfToken || !cfg.hfRepo)
    throw new ApiError(503, 'Hugging Face 存储未配置或未启用')

  let repoRaw = cfg.hfRepo
  if (ref.meta) {
    try {
      const parsed = JSON.parse(ref.meta) as { repo?: string }
      if (parsed.repo)
        repoRaw = parsed.repo
    }
    catch {}
  }

  const repo = parseHfRepo(repoRaw)
  const encodedPath = encodeHfPath(ref.key)
  const resolveUrl = repo.kind === 'buckets'
    ? `https://huggingface.co/buckets/${repo.fullId}/resolve/${encodedPath}`
    : `https://huggingface.co/datasets/${repo.fullId}/resolve/main/${encodedPath}`

  const headers: Record<string, string> = hfHeaders(cfg.hfToken)
  if (range)
    headers.Range = `bytes=${range.offset}-${range.offset + range.length - 1}`

  const res = await fetch(resolveUrl, { headers })
  if (res.status === 404)
    return null
  if (!res.ok && res.status !== 206)
    throw new ApiError(502, `Hugging Face 读取失败（HTTP ${res.status}）`)

  const len = Number(res.headers.get('Content-Length') || (range ? range.length : 0))
  return {
    body: res.body as ReadableStream<Uint8Array> | null,
    size: Number.isFinite(len) ? len : 0,
    etag: res.headers.get('ETag') || undefined,
  }
}

export async function hfDelete(cfg: StorageConfig, refs: StorageObjectRef[]) {
  if (!cfg.hfEnabled || !cfg.hfToken || !cfg.hfRepo || !refs.length)
    return

  const byRepo = new Map<string, string[]>()
  for (const r of refs) {
    let repoRaw = cfg.hfRepo
    if (r.meta) {
      try {
        const parsed = JSON.parse(r.meta) as { repo?: string }
        if (parsed.repo)
          repoRaw = parsed.repo
      }
      catch {}
    }
    const repo = parseHfRepo(repoRaw)
    if (repo.kind === 'buckets')
      continue
    const list = byRepo.get(repo.fullId) || []
    list.push(r.key)
    byRepo.set(repo.fullId, list)
  }

  for (const [fullId, keys] of byRepo) {
    for (let i = 0; i < keys.length; i += 50) {
      const batch = keys.slice(i, i + 50)
      const ndjson = [
        JSON.stringify({ key: 'header', value: { summary: `Delete ${batch.length} file(s)` } }),
        ...batch.map(k => JSON.stringify({ key: 'deletedFile', value: { path: k } })),
      ].join('\n')
      await fetch(`https://huggingface.co/api/datasets/${fullId}/commit/main`, {
        method: 'POST',
        headers: hfHeaders(cfg.hfToken, { 'Content-Type': 'application/x-ndjson' }),
        body: ndjson,
      }).catch(() => {})
    }
  }
}

export async function probeHf(repoRaw: string, token: string): Promise<StorageProbeResult> {
  if (!repoRaw.trim() || !token.trim())
    return { ok: false, provider: 'hf', message: '请填写 Hugging Face 仓库路径和 Access Token' }

  const repo = parseHfRepo(repoRaw)
  const apiUrl = repo.kind === 'buckets'
    ? `https://huggingface.co/api/buckets/${repo.fullId}`
    : `https://huggingface.co/api/datasets/${repo.fullId}`

  try {
    const res = await fetch(apiUrl, { headers: hfHeaders(token.trim()) })
    if (res.status === 401 || res.status === 403)
      return { ok: false, provider: 'hf', message: `鉴权失败（HTTP ${res.status}），请检查 Token 是否具备 Write 权限` }
    if (res.status === 404)
      return { ok: false, provider: 'hf', message: '未找到该仓库，请先在 Hugging Face 创建 Private Dataset 仓库' }
    if (!res.ok)
      return { ok: false, provider: 'hf', message: `连接异常（HTTP ${res.status}）` }

    const info = await res.json() as { private?: boolean, id?: string }
    if (info.private === false) {
      return {
        ok: true,
        provider: 'hf',
        message: '已连接，但检测到该仓库为 Public（公开），强烈建议改为 Private（私有）以保护文件隐私！',
        detail: { private: false, id: info.id },
      }
    }
    return {
      ok: true,
      provider: 'hf',
      message: `连接成功！已绑定私有仓库 ${repo.kind}/${repo.fullId}（100 GB 免费私有额度）`,
      detail: { private: true, id: info.id },
    }
  }
  catch {
    return { ok: false, provider: 'hf', message: '无法连接 huggingface.co，请稍后重试' }
  }
}
