import type { Env, SessionUser } from './lib'
import type { StorageProviderId } from './storage/types'
import { requireUser } from './auth'
import { isValidTtl, sanitizeName, SHORT_TTL_LIMIT } from './files'
import { ApiError, isUniqueViolation, now, readJson, str } from './lib'
import { normalizeCode, randomPasteCode } from './paste'
import { getStorageConfig } from './storage/config'
import { assertAnyStorageAvailable, resolveTargetProviderForUser, storageDelete, storageGet, storagePut } from './storage/router'

/**
 * 图床：图片本体存放在 R2，元数据存放在 D1。
 * - 上传：网页版直接将图片二进制作为请求体（最大 20 MB）；小程序使用 uploadFile 表单上传（最大 10 MB）
 * - 校验：严格校验文件头魔数（JPEG / PNG / WebP / GIF / AVIF），拒绝 SVG 等可执行文本格式
 * - 去重：同一用户上传相同 SHA-256 的未过期图片直接秒传复用
 * - 外链：/i/<code> 或 /i/<code>.<ext> 公开读取，inline 渲染 + 强缓存 + ETag 304
 */

export interface ImageRow {
  id: number
  user_id: number
  code: string
  r2_key: string
  storage_provider?: StorageProviderId
  storage_meta?: string
  name: string
  ext: string
  mime: string
  size: number
  width: number
  height: number
  sha256: string
  expires_at: number
  views: number
  created_at: number
}

export const MAX_IMAGE_SIZE = 20 * 1024 * 1024
export const MAX_FORM_IMAGE_SIZE = 10 * 1024 * 1024
export const MAX_IMAGES_PER_USER = 500
export const MAX_BYTES_PER_USER = 1024 * 1024 * 1024

/** 常用有效期（秒）：0 表示永久，其余为 1 天 / 7 天 / 30 天 */
export const IMAGE_TTLS = [0, 86400, 7 * 86400, 30 * 86400] as const

export interface DetectedImage {
  ext: 'jpg' | 'png' | 'webp' | 'gif' | 'avif'
  mime: string
}

/** 校验图片文件头魔数，防止伪造扩展名或上传 SVG/HTML 等高危文件 */
export function detectImageFormat(data: Uint8Array): DetectedImage | null {
  if (data.length < 12)
    return null

  // JPEG: FF D8 FF
  if (data[0] === 0xFF && data[1] === 0xD8 && data[2] === 0xFF)
    return { ext: 'jpg', mime: 'image/jpeg' }

  // PNG: 89 50 4E 47 0D 0A 1A 0A
  if (
    data[0] === 0x89 && data[1] === 0x50 && data[2] === 0x4E && data[3] === 0x47
    && data[4] === 0x0D && data[5] === 0x0A && data[6] === 0x1A && data[7] === 0x0A
  ) {
    return { ext: 'png', mime: 'image/png' }
  }

  // GIF: GIF87a / GIF89a
  if (
    data[0] === 0x47 && data[1] === 0x49 && data[2] === 0x46 && data[3] === 0x38
    && (data[4] === 0x37 || data[4] === 0x39) && data[5] === 0x61
  ) {
    return { ext: 'gif', mime: 'image/gif' }
  }

  // WebP: RIFF....WEBP
  if (
    data[0] === 0x52 && data[1] === 0x49 && data[2] === 0x46 && data[3] === 0x46
    && data[8] === 0x57 && data[9] === 0x45 && data[10] === 0x42 && data[11] === 0x50
  ) {
    return { ext: 'webp', mime: 'image/webp' }
  }

  // AVIF: ....ftypavif / ....ftypavis
  if (
    data[4] === 0x66 && data[5] === 0x74 && data[6] === 0x79 && data[7] === 0x70
    && data[8] === 0x61 && data[9] === 0x76 && data[10] === 0x69
    && (data[11] === 0x66 || data[11] === 0x73)
  ) {
    return { ext: 'avif', mime: 'image/avif' }
  }

  return null
}

/** 31 天以内放 tmp/img/（有 R2 生命周期兜底），更长或永久放 keep/img/ */
export function imageObjectKey(userId: number, ttl: number, ext: string, id = crypto.randomUUID()) {
  const prefix = ttl > 0 && ttl <= SHORT_TTL_LIMIT ? 'tmp' : 'keep'
  return `${prefix}/img/${userId}/${id}.${ext}`
}

export function isImageExpired(row: Pick<ImageRow, 'expires_at'>, t = now()) {
  return row.expires_at > 0 && row.expires_at <= t
}

/** 解析 /i/:slug，支持 <code> 或 <code>.<ext> */
export function parseImageSlug(slug: string) {
  const cleaned = slug.trim()
  const dot = cleaned.indexOf('.')
  const rawCode = dot >= 0 ? cleaned.slice(0, dot) : cleaned
  const ext = dot >= 0 ? cleaned.slice(dot + 1).toLowerCase() : ''
  if (ext && !/^[a-z0-9]{1,8}$/.test(ext))
    return null
  try {
    const code = normalizeCode(rawCode)
    return { code, ext }
  }
  catch {
    return null
  }
}

function toSummary(row: ImageRow, deduplicated = false) {
  return {
    code: row.code,
    name: row.name,
    ext: row.ext,
    mime: row.mime,
    size: row.size,
    width: row.width,
    height: row.height,
    views: row.views,
    urlPath: `/i/${row.code}.${row.ext}`,
    expiresAt: row.expires_at || null,
    createdAt: row.created_at,
    deduplicated,
  }
}

async function sha256Hex(data: Uint8Array) {
  const buf = await crypto.subtle.digest('SHA-256', data as unknown as BufferSource)
  return Array.from(new Uint8Array(buf), b => b.toString(16).padStart(2, '0')).join('')
}

function parseDim(raw: string | null) {
  if (!raw)
    return 0
  const n = Number(raw)
  return Number.isInteger(n) && n > 0 && n <= 30000 ? n : 0
}

function parseTtl(raw: string | null) {
  if (raw === null || raw === '')
    return 0
  const ttl = Number(raw)
  if (!isValidTtl(ttl))
    throw new ApiError(400, '有效期不正确：可选永久，或 1 小时 ~ 365 天')
  return ttl
}

async function getUsage(env: Env, userId: number) {
  const row = await env.DB.prepare(
    'SELECT COUNT(*) AS n, COALESCE(SUM(size), 0) AS bytes FROM images WHERE user_id = ? AND (expires_at = 0 OR expires_at > ?)',
  ).bind(userId, now()).first<{ n: number, bytes: number }>()
  return { count: row?.n ?? 0, bytes: row?.bytes ?? 0 }
}

async function checkQuota(env: Env, userId: number, size: number) {
  const [usage, cfg] = await Promise.all([
    getUsage(env, userId),
    getStorageConfig(env),
  ])
  if (cfg.imagesMaxCount > 0 && usage.count >= cfg.imagesMaxCount)
    throw new ApiError(400, `最多同时保留 ${cfg.imagesMaxCount} 张图片，请先删除一些`)
  if (cfg.imagesQuotaBytes > 0 && usage.bytes + size > cfg.imagesQuotaBytes)
    throw new ApiError(400, '图床空间不足，请先删除一些图片')
}

async function insertRow(
  env: Env,
  user: SessionUser,
  meta: { key: string, storageProvider: StorageProviderId, storageMeta: string, name: string, ext: string, mime: string, size: number, width: number, height: number, sha256: string, ttl: number },
) {
  const t = now()
  const expiresAt = meta.ttl ? t + meta.ttl : 0
  for (let attempt = 0; attempt < 5; attempt++) {
    try {
      return await env.DB.prepare(
        `INSERT INTO images (user_id, code, r2_key, storage_provider, storage_meta, name, ext, mime, size, width, height, sha256, expires_at, created_at)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?) RETURNING *`,
      ).bind(
        user.id,
        randomPasteCode(),
        meta.key,
        meta.storageProvider,
        meta.storageMeta,
        meta.name,
        meta.ext,
        meta.mime,
        meta.size,
        meta.width,
        meta.height,
        meta.sha256,
        expiresAt,
        t,
      ).first<ImageRow>()
    }
    catch (e) {
      if (!isUniqueViolation(e))
        throw e
    }
  }
  throw new ApiError(500, '生成图片短链失败，请重试')
}

/* ---------------- 上传 ---------------- */

export async function uploadImage(req: Request, env: Env) {
  const user = await requireUser(req, env)
  await assertAnyStorageAvailable(env)
  const url = new URL(req.url)
  const contentType = req.headers.get('Content-Type') || ''

  let bytes: Uint8Array
  let rawName = 'image'
  let ttl = 0
  let width = 0
  let height = 0

  if (contentType.startsWith('multipart/form-data')) {
    const declared = Number(req.headers.get('Content-Length') || 0)
    if (declared > MAX_FORM_IMAGE_SIZE + 64 * 1024)
      throw new ApiError(413, `小程序单张图片最大 ${MAX_FORM_IMAGE_SIZE / 1024 / 1024} MB`)
    const form = await req.formData()
    const file = form.get('file')
    if (!file || typeof file === 'string')
      throw new ApiError(400, '没有收到图片')
    if (file.size > MAX_FORM_IMAGE_SIZE)
      throw new ApiError(413, `小程序单张图片最大 ${MAX_FORM_IMAGE_SIZE / 1024 / 1024} MB`)
    rawName = String(form.get('name') || file.name || 'image')
    ttl = parseTtl((form.get('expiresIn') as string | null) ?? url.searchParams.get('expiresIn'))
    width = parseDim((form.get('width') as string | null) ?? url.searchParams.get('width'))
    height = parseDim((form.get('height') as string | null) ?? url.searchParams.get('height'))
    bytes = new Uint8Array(await file.arrayBuffer())
  }
  else {
    const declared = Number(req.headers.get('Content-Length') || 0)
    if (declared > MAX_IMAGE_SIZE)
      throw new ApiError(413, `单张图片最大 ${MAX_IMAGE_SIZE / 1024 / 1024} MB`)
    if (!req.body)
      throw new ApiError(400, '没有收到图片')
    let headerName = req.headers.get('X-File-Name') || 'image'
    try {
      headerName = decodeURIComponent(headerName)
    }
    catch {}
    rawName = headerName
    ttl = parseTtl(url.searchParams.get('expiresIn'))
    width = parseDim(url.searchParams.get('width'))
    height = parseDim(url.searchParams.get('height'))
    bytes = new Uint8Array(await req.arrayBuffer())
    if (bytes.length > MAX_IMAGE_SIZE)
      throw new ApiError(413, `单张图片最大 ${MAX_IMAGE_SIZE / 1024 / 1024} MB`)
  }

  if (!bytes.length)
    throw new ApiError(400, '不能上传空图片')

  const detected = detectImageFormat(bytes)
  if (!detected)
    throw new ApiError(400, '仅支持 JPG、PNG、WebP、GIF、AVIF 格式图片')

  const hash = await sha256Hex(bytes)
  const existing = await env.DB.prepare(
    'SELECT * FROM images WHERE user_id = ? AND sha256 = ? AND (expires_at = 0 OR expires_at > ?) ORDER BY id DESC LIMIT 1',
  ).bind(user.id, hash, now()).first<ImageRow>()
  if (existing)
    return toSummary(existing, true)

  await checkQuota(env, user.id, bytes.length)

  const name = sanitizeName(rawName)
  const { provider } = await resolveTargetProviderForUser(env, user, bytes.length)
  const key = imageObjectKey(user.id, ttl, detected.ext)
  const fileName = name.includes('.') ? name : `${name}.${detected.ext}`
  const ref = await storagePut(env, provider, key, bytes, { mime: detected.mime, fileName })

  try {
    const row = await insertRow(env, user, {
      key: ref.key,
      storageProvider: ref.provider,
      storageMeta: ref.meta || '',
      name,
      ext: detected.ext,
      mime: detected.mime,
      size: bytes.length,
      width,
      height,
      sha256: hash,
      ttl,
    })
    return toSummary(row!)
  }
  catch (e) {
    await storageDelete(env, [ref]).catch(() => {})
    throw e
  }
}

/* ---------------- 列表、更新、删除 ---------------- */

export async function listImages(req: Request, env: Env) {
  const user = await requireUser(req, env)
  const url = new URL(req.url)
  const q = (url.searchParams.get('q') || '').trim().toLowerCase()
  const limit = Math.min(100, Math.max(1, Number(url.searchParams.get('limit') || 60) || 60))
  const offset = Math.max(0, Number(url.searchParams.get('offset') || 0) || 0)
  const t = now()

  let rows: ImageRow[]
  let total: number
  if (q) {
    const like = `%${q.replace(/[%_\\]/g, '\\$&')}%`
    const countRow = await env.DB.prepare(
      'SELECT COUNT(*) AS n FROM images WHERE user_id = ? AND (expires_at = 0 OR expires_at > ?) AND LOWER(name) LIKE ? ESCAPE \'\\\'',
    ).bind(user.id, t, like).first<{ n: number }>()
    total = countRow?.n ?? 0
    const res = await env.DB.prepare(
      'SELECT * FROM images WHERE user_id = ? AND (expires_at = 0 OR expires_at > ?) AND LOWER(name) LIKE ? ESCAPE \'\\\' ORDER BY created_at DESC, id DESC LIMIT ? OFFSET ?',
    ).bind(user.id, t, like, limit, offset).all<ImageRow>()
    rows = res.results
  }
  else {
    const countRow = await env.DB.prepare(
      'SELECT COUNT(*) AS n FROM images WHERE user_id = ? AND (expires_at = 0 OR expires_at > ?)',
    ).bind(user.id, t).first<{ n: number }>()
    total = countRow?.n ?? 0
    const res = await env.DB.prepare(
      'SELECT * FROM images WHERE user_id = ? AND (expires_at = 0 OR expires_at > ?) ORDER BY created_at DESC, id DESC LIMIT ? OFFSET ?',
    ).bind(user.id, t, limit, offset).all<ImageRow>()
    rows = res.results
  }

  const [usage, cfg] = await Promise.all([
    getUsage(env, user.id),
    getStorageConfig(env),
  ])
  return {
    items: rows.map(r => toSummary(r)),
    total,
    usedCount: usage.count,
    usedBytes: usage.bytes,
    maxCount: cfg.imagesMaxCount,
    maxBytes: cfg.imagesQuotaBytes,
  }
}

export async function updateImage(req: Request, env: Env, params: Record<string, string>) {
  const user = await requireUser(req, env)
  const code = normalizeCode(params.code || '')
  const row = await env.DB.prepare('SELECT * FROM images WHERE code = ? AND user_id = ?').bind(code, user.id).first<ImageRow>()
  if (!row || isImageExpired(row))
    throw new ApiError(404, '图片不存在或已过期')

  const body = await readJson(req)
  let nextName = row.name
  let nextExpiresAt = row.expires_at
  let nextKey = row.r2_key

  if (body.name !== undefined)
    nextName = sanitizeName(str(body.name, '文件名', { required: true, max: 200 }))

  if (body.expiresIn !== undefined) {
    const ttl = Number(body.expiresIn)
    if (!isValidTtl(ttl))
      throw new ApiError(400, '有效期不正确：可选永久，或 1 小时 ~ 365 天')
    const t = now()
    nextExpiresAt = ttl ? t + ttl : 0
    const wantKeep = ttl === 0 || ttl > SHORT_TTL_LIMIT
    const isTmp = row.r2_key.startsWith('tmp/')
    // 若从 tmp/ 改为永久或 >31 天，复制到 keep/ 防止被 R2 生命周期规则误删
    if (wantKeep && isTmp && env.FILES) {
      const obj = await env.FILES.get(row.r2_key)
      if (!obj)
        throw new ApiError(404, '图片文件已丢失')
      nextKey = imageObjectKey(user.id, ttl, row.ext)
      await env.FILES.put(nextKey, obj.body, { httpMetadata: { contentType: row.mime } })
    }
  }

  await env.DB.prepare('UPDATE images SET name = ?, expires_at = ?, r2_key = ? WHERE id = ?')
    .bind(nextName, nextExpiresAt, nextKey, row.id)
    .run()

  if (nextKey !== row.r2_key)
    await env.FILES?.delete(row.r2_key).catch(() => {})

  const updated = await env.DB.prepare('SELECT * FROM images WHERE id = ?').bind(row.id).first<ImageRow>()
  return toSummary(updated!)
}

async function removeRows(env: Env, rows: Pick<ImageRow, 'id' | 'r2_key' | 'storage_provider' | 'storage_meta'>[]) {
  if (!rows.length)
    return
  await storageDelete(
    env,
    rows.map(r => ({ provider: r.storage_provider || 'r2', key: r.r2_key, meta: r.storage_meta || '' })),
  )
  const ids = rows.map(r => r.id)
  for (let i = 0; i < ids.length; i += 90) {
    const chunk = ids.slice(i, i + 90)
    await env.DB.prepare(`DELETE FROM images WHERE id IN (${chunk.map(() => '?').join(',')})`).bind(...chunk).run()
  }
}

export async function deleteImage(req: Request, env: Env, params: Record<string, string>) {
  const user = await requireUser(req, env)
  const code = normalizeCode(params.code || '')
  const row = await env.DB.prepare('SELECT * FROM images WHERE code = ? AND user_id = ?').bind(code, user.id).first<ImageRow>()
  if (!row)
    throw new ApiError(404, '图片不存在')
  await removeRows(env, [row])
  return null
}

/* ---------------- 公开外链读取 ---------------- */

export async function serveImage(req: Request, env: Env, ctx: ExecutionContext, slug: string) {
  const parsed = parseImageSlug(slug)
  if (!parsed)
    return new Response('Not Found', { status: 404 })

  const row = await env.DB.prepare('SELECT * FROM images WHERE code = ?').bind(parsed.code).first<ImageRow>()
  if (!row)
    return new Response('Not Found', { status: 404 })

  const t = now()
  if (isImageExpired(row, t)) {
    ctx.waitUntil(removeRows(env, [row]))
    return new Response('Not Found', { status: 404 })
  }

  const etag = `"${row.sha256 || row.code}"`
  if (req.headers.get('If-None-Match') === etag) {
    return new Response(null, {
      status: 304,
      headers: {
        'ETag': etag,
        'Cache-Control': row.expires_at ? `public, max-age=${Math.max(60, row.expires_at - t)}` : 'public, max-age=31536000, immutable',
      },
    })
  }

  const obj = await storageGet(env, {
    provider: row.storage_provider || 'r2',
    key: row.r2_key,
    meta: row.storage_meta || '',
  })
  if (!obj)
    return new Response('Not Found', { status: 404 })

  if (req.method === 'GET') {
    ctx.waitUntil(
      env.DB.prepare('UPDATE images SET views = views + 1 WHERE id = ?').bind(row.id).run().catch(() => {}),
    )
  }

  const cacheControl = row.expires_at
    ? `public, max-age=${Math.max(60, row.expires_at - t)}`
    : 'public, max-age=31536000, immutable'

  return new Response(req.method === 'HEAD' ? null : obj.body, {
    headers: {
      'Content-Type': row.mime,
      'Content-Length': String(row.size),
      'Content-Disposition': `inline; filename="${row.code}.${row.ext}"`,
      'Cache-Control': cacheControl,
      'ETag': etag,
      'X-Content-Type-Options': 'nosniff',
      'Access-Control-Allow-Origin': '*',
    },
  })
}

export async function cleanupExpiredImages(env: Env) {
  const { results } = await env.DB.prepare(
    'SELECT id, r2_key, storage_provider, storage_meta FROM images WHERE expires_at > 0 AND expires_at <= ? LIMIT 500',
  ).bind(now()).all<Pick<ImageRow, 'id' | 'r2_key' | 'storage_provider' | 'storage_meta'>>()
  await removeRows(env, results)
  return results.length
}
