import type {
  MemoAttachment,
  MemoFilter,
  MemoHeatmapDay,
  MemoItem,
  MemoSecret,
  MemoStatus,
  MemoTagStat,
  MemoVisibility,
} from '../../src/pages-tools/memos/types'
import type { Env } from './lib'
import type { StorageObjectRef, StorageProviderId } from './storage/types'
import { extractTags, hasAnyTodo, matchTagFilter } from '../../src/pages-tools/memos/markdown'
import { requireUser } from './auth'
import { decryptJson, encryptJson, fromBase64 } from './crypto'
import { ApiError, now, readJson, str } from './lib'
import { parseSharePassword, randomShareCode, safeEqual, SHARE_LIMIT, SHARE_TTLS, SHARE_WINDOW } from './notes'
import { assertNotLimited, clientKey, recordFailure } from './ratelimit'
import { resolveTargetProviderForUser, storageDelete, storageGet, storagePut } from './storage/router'

interface MemoRow {
  id: number
  user_id: number
  status: MemoStatus
  visibility: MemoVisibility
  pinned: number
  has_media: number
  has_todo: number
  day: string
  share_code: string | null
  share_password: string | null
  share_expires_at: number
  data: string
  created_at: number
  updated_at: number
  nickname?: string
  username?: string
}

interface MemoAttRow {
  id: number
  user_id: number
  storage_key: string
  provider: StorageProviderId
  mime: string
  size_bytes: number
  meta: string
  created_at: number
}

const VALID_STATUS: MemoStatus[] = ['active', 'archived']
const VALID_VISIBILITY: MemoVisibility[] = ['private', 'protected', 'public']
const MAX_IMAGE_BYTES = 500 * 1024
const MAX_USER_IMAGE_BYTES = 100 * 1024 * 1024

function parseId(value: unknown, label = 'ID') {
  const n = Number(value)
  if (!Number.isInteger(n) || n <= 0)
    throw new ApiError(400, `无效的${label}`)
  return n
}

function isValidYmd(s: string) {
  return /^\d{4}-\d{2}-\d{2}$/.test(s)
}

function todayYmd() {
  const d = new Date()
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`
}

function parseAttachments(raw: unknown): MemoAttachment[] {
  if (!Array.isArray(raw))
    return []
  const out: MemoAttachment[] = []
  for (const item of raw.slice(0, 9)) {
    if (!item || typeof item !== 'object')
      continue
    const rec = item as Record<string, unknown>
    const key = typeof rec.key === 'string' ? rec.key.trim() : ''
    const mime = typeof rec.mime === 'string' ? rec.mime.trim() : 'image/jpeg'
    const provider = rec.provider === 'hf' || rec.provider === 'tg' ? rec.provider : 'r2'
    const size = Number(rec.size || 0)
    if (!key)
      continue
    const meta = typeof rec.meta === 'string' && rec.meta.length <= 2000 ? rec.meta : undefined
    out.push({ key, provider, mime, size: Number.isFinite(size) ? size : 0, meta })
  }
  return out
}

async function toMemoItem(env: Env, row: MemoRow): Promise<MemoItem> {
  const secret = await decryptJson<MemoSecret>(env.VAULT_KEY, row.user_id, row.data)
  return {
    id: row.id,
    userId: row.user_id,
    authorName: row.nickname || row.username || undefined,
    status: row.status === 'archived' ? 'archived' : 'active',
    visibility: VALID_VISIBILITY.includes(row.visibility) ? row.visibility : 'private',
    pinned: !!row.pinned,
    hasMedia: !!row.has_media,
    hasTodo: !!row.has_todo,
    day: row.day,
    shareCode: row.share_code || null,
    shareExpiresAt: row.share_expires_at || 0,
    shareLocked: !!row.share_password,
    content: secret.content || '',
    tags: Array.isArray(secret.tags) ? secret.tags : [],
    attachments: Array.isArray(secret.attachments) ? secret.attachments : [],
    createdAt: row.created_at,
    updatedAt: row.updated_at,
  }
}

export async function listMemos(req: Request, env: Env) {
  const user = await requireUser(req, env)
  const url = new URL(req.url)
  const statusParam = url.searchParams.get('status') || 'active'
  const status: MemoStatus = statusParam === 'archived' ? 'archived' : 'active'
  const filter = (url.searchParams.get('filter') || 'all') as MemoFilter
  const day = (url.searchParams.get('day') || '').trim()
  const tag = (url.searchParams.get('tag') || '').trim().replace(/^#/, '')
  const q = (url.searchParams.get('q') || '').trim().toLowerCase()
  const limit = Math.min(200, Math.max(10, Number(url.searchParams.get('limit') || 100)))

  const [rowsRes, activeCountRow, heatmapRes] = await Promise.all([
    env.DB.prepare(
      'SELECT * FROM memos WHERE user_id = ? AND status = ? ORDER BY pinned DESC, created_at DESC, id DESC LIMIT 500',
    ).bind(user.id, status).all<MemoRow>(),
    env.DB.prepare('SELECT COUNT(*) AS cnt FROM memos WHERE user_id = ? AND status = \'active\'')
      .bind(user.id)
      .first<{ cnt: number }>(),
    env.DB.prepare(
      'SELECT day, COUNT(*) AS count FROM memos WHERE user_id = ? AND status = \'active\' GROUP BY day ORDER BY day DESC LIMIT 180',
    ).bind(user.id).all<MemoHeatmapDay>(),
  ])

  const allItems = await Promise.all((rowsRes.results || []).map(r => toMemoItem(env, r)))

  // 统计标签
  const tagCounts = new Map<string, number>()
  for (const item of allItems) {
    for (const t of item.tags)
      tagCounts.set(t, (tagCounts.get(t) || 0) + 1)
  }
  const tags: MemoTagStat[] = Array.from(tagCounts.entries())
    .map(([t, count]) => ({ tag: t, count }))
    .sort((a, b) => b.count - a.count || a.tag.localeCompare(b.tag, 'zh'))

  // 内存过滤（加密内容）
  const filtered = allItems.filter((item) => {
    if (day && item.day !== day)
      return false
    if (filter === 'pinned' && !item.pinned)
      return false
    if (filter === 'media' && !item.hasMedia)
      return false
    if (filter === 'todo' && !item.hasTodo)
      return false
    if (tag && !matchTagFilter(item.tags, tag))
      return false
    if (q && !item.content.toLowerCase().includes(q) && !item.tags.some(t => t.toLowerCase().includes(q)))
      return false
    return true
  })

  const heatmap = heatmapRes.results || []
  return {
    items: filtered.slice(0, limit),
    total: filtered.length,
    tags,
    heatmap,
    stats: {
      totalActive: activeCountRow?.cnt || 0,
      totalDays: heatmap.length,
      totalTags: tags.length,
    },
  }
}

export async function exploreMemos(req: Request, env: Env) {
  const user = await requireUser(req, env)
  const url = new URL(req.url)
  const q = (url.searchParams.get('q') || '').trim().toLowerCase()
  const rows = await env.DB.prepare(
    `SELECT m.*, u.nickname, u.username
     FROM memos m
     JOIN users u ON u.id = m.user_id
     WHERE m.status = 'active' AND (m.visibility IN ('public', 'protected') OR m.user_id = ?)
     ORDER BY m.created_at DESC, m.id DESC
     LIMIT 100`,
  ).bind(user.id).all<MemoRow>()

  const allItems = await Promise.all(
    (rows.results || [])
      .filter(r => r.visibility === 'public' || r.visibility === 'protected')
      .map(r => toMemoItem(env, r)),
  )

  const filtered = q
    ? allItems.filter(i => i.content.toLowerCase().includes(q) || i.tags.some(t => t.toLowerCase().includes(q)))
    : allItems

  return { items: filtered, total: filtered.length }
}

export async function createMemo(req: Request, env: Env) {
  const user = await requireUser(req, env)
  const body = await readJson(req)
  const content = str(body.content, '随心记内容', { max: 20000 }).trim()
  const attachments = parseAttachments(body.attachments)
  if (!content && !attachments.length)
    throw new ApiError(400, '内容和图片不能同时为空')

  const visibility: MemoVisibility = VALID_VISIBILITY.includes(body.visibility as MemoVisibility)
    ? (body.visibility as MemoVisibility)
    : 'private'
  const pinned = body.pinned ? 1 : 0
  const rawDay = str(body.day, '日期', { max: 10 }).trim()
  const day = isValidYmd(rawDay) ? rawDay : todayYmd()

  const tags = extractTags(content)
  const hasMedia = attachments.length > 0 ? 1 : 0
  const hasTodo = hasAnyTodo(content) ? 1 : 0
  const ts = now()

  const secret: MemoSecret = { content, tags, attachments }
  const encrypted = await encryptJson(env.VAULT_KEY, user.id, secret)

  const res = await env.DB.prepare(
    `INSERT INTO memos (user_id, status, visibility, pinned, has_media, has_todo, day, data, created_at, updated_at)
     VALUES (?, 'active', ?, ?, ?, ?, ?, ?, ?, ?)`,
  ).bind(user.id, visibility, pinned, hasMedia, hasTodo, day, encrypted, ts, ts).run()

  const created = await env.DB.prepare('SELECT * FROM memos WHERE id = ?')
    .bind(res.meta.last_row_id)
    .first<MemoRow>()
  return toMemoItem(env, created!)
}

export async function updateMemo(req: Request, env: Env, params: Record<string, string>) {
  const user = await requireUser(req, env)
  const id = parseId(params.id, '随心记 ID')
  const row = await env.DB.prepare('SELECT * FROM memos WHERE id = ? AND user_id = ?')
    .bind(id, user.id)
    .first<MemoRow>()
  if (!row)
    throw new ApiError(404, '随心记不存在')

  const existing = await toMemoItem(env, row)
  const body = await readJson(req)

  const content = body.content !== undefined
    ? str(body.content, '随心记内容', { max: 20000 })
    : existing.content
  const attachments = body.attachments !== undefined
    ? parseAttachments(body.attachments)
    : existing.attachments
  if (!content.trim() && !attachments.length)
    throw new ApiError(400, '内容和图片不能同时为空')

  const status: MemoStatus = body.status !== undefined
    ? (VALID_STATUS.includes(body.status as MemoStatus) ? (body.status as MemoStatus) : existing.status)
    : existing.status
  const visibility: MemoVisibility = body.visibility !== undefined
    ? (VALID_VISIBILITY.includes(body.visibility as MemoVisibility) ? (body.visibility as MemoVisibility) : existing.visibility)
    : existing.visibility
  const pinned = body.pinned !== undefined ? (body.pinned ? 1 : 0) : (existing.pinned ? 1 : 0)
  const tags = extractTags(content)
  const hasMedia = attachments.length > 0 ? 1 : 0
  const hasTodo = hasAnyTodo(content) ? 1 : 0
  const ts = now()

  const secret: MemoSecret = { content, tags, attachments }
  const encrypted = await encryptJson(env.VAULT_KEY, user.id, secret)

  await env.DB.prepare(
    `UPDATE memos
     SET status = ?, visibility = ?, pinned = ?, has_media = ?, has_todo = ?, data = ?, updated_at = ?
     WHERE id = ? AND user_id = ?`,
  ).bind(status, visibility, pinned, hasMedia, hasTodo, encrypted, ts, id, user.id).run()

  const updated = await env.DB.prepare('SELECT * FROM memos WHERE id = ?')
    .bind(id)
    .first<MemoRow>()
  return toMemoItem(env, updated!)
}

export async function deleteMemo(req: Request, env: Env, params: Record<string, string>) {
  const user = await requireUser(req, env)
  const id = parseId(params.id, '随心记 ID')
  const row = await env.DB.prepare('SELECT * FROM memos WHERE id = ? AND user_id = ?')
    .bind(id, user.id)
    .first<MemoRow>()
  if (!row)
    throw new ApiError(404, '随心记不存在')

  const memo = await toMemoItem(env, row)
  if (memo.attachments.length) {
    const refs: StorageObjectRef[] = memo.attachments.map(a => ({
      provider: a.provider || 'r2',
      key: a.key,
      meta: a.meta,
    }))
    await storageDelete(env, refs).catch(() => {})
    for (const a of memo.attachments) {
      await env.DB.prepare('DELETE FROM memo_attachments WHERE storage_key = ? AND user_id = ?')
        .bind(a.key, user.id)
        .run()
    }
  }

  await env.DB.prepare('DELETE FROM memos WHERE id = ? AND user_id = ?')
    .bind(id, user.id)
    .run()
  return null
}

/* ---------------- 分享 ---------------- */

async function decryptSharePw(env: Env, userId: number, cipher: string | null): Promise<string | null> {
  if (!cipher)
    return null
  try {
    const obj = await decryptJson<{ p: string }>(env.VAULT_KEY, userId, cipher)
    return typeof obj?.p === 'string' ? obj.p : null
  }
  catch {
    return null
  }
}

export async function getShare(req: Request, env: Env, params: Record<string, string>) {
  const user = await requireUser(req, env)
  const id = parseId(params.id, '随心记 ID')
  const row = await env.DB.prepare('SELECT * FROM memos WHERE id = ? AND user_id = ?')
    .bind(id, user.id)
    .first<MemoRow>()
  if (!row)
    throw new ApiError(404, '随心记不存在')

  const sharePassword = await decryptSharePw(env, user.id, row.share_password)

  return {
    id: row.id,
    shareCode: row.share_code || null,
    shareExpiresAt: row.share_expires_at || 0,
    shareLocked: !!row.share_password,
    sharePassword,
  }
}

export async function shareMemo(req: Request, env: Env, params: Record<string, string>) {
  const user = await requireUser(req, env)
  const id = parseId(params.id, '随心记 ID')
  const row = await env.DB.prepare('SELECT * FROM memos WHERE id = ? AND user_id = ?')
    .bind(id, user.id)
    .first<MemoRow>()
  if (!row)
    throw new ApiError(404, '随心记不存在')

  const body = await readJson(req)
  const ttl = Number(body.expiresIn ?? 0)
  if (!SHARE_TTLS.includes(ttl))
    throw new ApiError(400, '不支持的分享有效期')

  const shareCode = body.renew || !row.share_code ? randomShareCode() : row.share_code
  const expiresAt = ttl === 0 ? 0 : now() + ttl

  let sharePassword = row.share_password
  if (body.password !== undefined) {
    const plain = parseSharePassword(body.password)
    sharePassword = plain ? await encryptJson(env.VAULT_KEY, user.id, { p: plain }) : null
  }

  await env.DB.prepare(
    'UPDATE memos SET share_code = ?, share_password = ?, share_expires_at = ?, updated_at = ? WHERE id = ? AND user_id = ?',
  ).bind(shareCode, sharePassword, expiresAt, now(), id, user.id).run()

  return {
    id,
    shareCode,
    shareExpiresAt: expiresAt,
    shareLocked: !!sharePassword,
    sharePassword: await decryptSharePw(env, user.id, sharePassword),
  }
}

export async function unshareMemo(req: Request, env: Env, params: Record<string, string>) {
  const user = await requireUser(req, env)
  const id = parseId(params.id, '随心记 ID')
  await env.DB.prepare(
    'UPDATE memos SET share_code = NULL, share_password = NULL, share_expires_at = 0 WHERE id = ? AND user_id = ?',
  ).bind(id, user.id).run()
  return { id, shareCode: null, shareExpiresAt: 0, shareLocked: false, sharePassword: null }
}

export async function getSharedMemo(req: Request, env: Env, params: Record<string, string>) {
  const code = params.code || ''
  const row = await env.DB.prepare(
    `SELECT m.*, u.nickname, u.username
     FROM memos m
     JOIN users u ON u.id = m.user_id
     WHERE m.share_code = ?`,
  ).bind(code).first<MemoRow>()
  if (!row)
    throw new ApiError(404, '分享链接不存在或已取消')
  if (row.share_expires_at > 0 && row.share_expires_at < now())
    throw new ApiError(410, '分享链接已过期')

  if (row.share_password) {
    const ip = req.headers.get('cf-connecting-ip') || ''
    const key = `memo-share:${code}:${clientKey(ip)}`
    await assertNotLimited(env, key, SHARE_LIMIT)
    const provided = req.headers.get('X-Share-Password') || new URL(req.url).searchParams.get('password') || ''
    const expected = await decryptSharePw(env, row.user_id, row.share_password)
    if (!provided || !expected || !safeEqual(provided, expected)) {
      await recordFailure(env, key, SHARE_WINDOW)
      throw new ApiError(401, provided ? '访问密码不正确' : '需要输入访问密码')
    }
  }

  const secret = await decryptJson<MemoSecret>(env.VAULT_KEY, row.user_id, row.data)
  return {
    content: secret.content || '',
    tags: Array.isArray(secret.tags) ? secret.tags : [],
    visibility: row.visibility,
    authorName: row.nickname || row.username || '匿名',
    createdAt: row.created_at,
    shareExpiresAt: row.share_expires_at || 0,
    attachmentCount: Array.isArray(secret.attachments) ? secret.attachments.length : 0,
  }
}

/* ---------------- 压缩图片附件 ---------------- */

export async function uploadImage(req: Request, env: Env) {
  const user = await requireUser(req, env)
  let bytes: Uint8Array
  let mime = 'image/jpeg'
  const ct = (req.headers.get('content-type') || '').toLowerCase()

  if (ct.includes('application/json')) {
    const body = await readJson(req)
    const b64 = str(body.base64, '图片数据', { required: true, max: 900000 })
    mime = str(body.mime, '图片类型', { max: 40 }) || 'image/jpeg'
    bytes = fromBase64(b64)
  }
  else {
    mime = ct.split(';')[0] || 'image/jpeg'
    bytes = new Uint8Array(await req.arrayBuffer())
  }

  if (!['image/webp', 'image/jpeg', 'image/jpg', 'image/png'].includes(mime))
    throw new ApiError(400, '仅支持 WebP / JPEG / PNG 图片')
  if (bytes.byteLength === 0)
    throw new ApiError(400, '图片内容为空')
  if (bytes.byteLength > MAX_IMAGE_BYTES)
    throw new ApiError(413, '单张压缩后图片不能超过 500KB')

  const usage = await env.DB.prepare('SELECT COALESCE(SUM(size_bytes), 0) AS total FROM memo_attachments WHERE user_id = ?')
    .bind(user.id)
    .first<{ total: number }>()
  if ((usage?.total || 0) + bytes.byteLength > MAX_USER_IMAGE_BYTES)
    throw new ApiError(413, '随心记图片空间已达 100MB 上限，请清理旧记录后重试')

  const ext = mime === 'image/webp' ? 'webp' : (mime === 'image/png' ? 'png' : 'jpg')
  const key = `memo/${user.id}/${crypto.randomUUID()}.${ext}`
  const { provider } = await resolveTargetProviderForUser(env, user, bytes.byteLength)
  const ref = await storagePut(env, provider, key, bytes, {
    mime,
    fileName: `memo_${Date.now()}.${ext}`,
  })

  await env.DB.prepare(
    'INSERT INTO memo_attachments (user_id, storage_key, provider, mime, size_bytes, meta, created_at) VALUES (?, ?, ?, ?, ?, ?, ?)',
  ).bind(user.id, ref.key, ref.provider, mime, bytes.byteLength, ref.meta || '', now()).run()

  return {
    key: ref.key,
    provider: ref.provider,
    mime,
    size: bytes.byteLength,
    meta: ref.meta,
  } satisfies MemoAttachment
}

export async function getImage(req: Request, env: Env) {
  const user = await requireUser(req, env)
  const url = new URL(req.url)
  const key = url.searchParams.get('key') || ''
  if (!key)
    throw new ApiError(400, '缺少图片 key')

  const att = await env.DB.prepare('SELECT * FROM memo_attachments WHERE storage_key = ?')
    .bind(key)
    .first<MemoAttRow>()
  if (!att)
    throw new ApiError(404, '图片不存在')

  if (att.user_id !== user.id) {
    // 非本人仅当存在对应公开/站内可见 memo 时放行
    const pub = await env.DB.prepare(
      `SELECT data FROM memos WHERE user_id = ? AND visibility IN ('public', 'protected') AND has_media = 1 LIMIT 200`,
    ).bind(att.user_id).all<{ data: string }>()
    let allowed = false
    for (const r of pub.results || []) {
      const s = await decryptJson<MemoSecret>(env.VAULT_KEY, att.user_id, r.data).catch(() => null)
      if (s?.attachments?.some(a => a.key === key)) {
        allowed = true
        break
      }
    }
    if (!allowed)
      throw new ApiError(403, '无权访问该图片')
  }

  const obj = await storageGet(env, {
    provider: att.provider || 'r2',
    key: att.storage_key,
    meta: att.meta || undefined,
  })
  if (!obj)
    throw new ApiError(404, '图片文件已失效')

  return new Response(obj.body, {
    headers: {
      'content-type': att.mime || 'image/jpeg',
      'cache-control': 'private, max-age=86400',
      'x-content-type-options': 'nosniff',
    },
  })
}

export async function deleteImage(req: Request, env: Env) {
  const user = await requireUser(req, env)
  const url = new URL(req.url)
  const key = url.searchParams.get('key') || ''
  if (!key)
    throw new ApiError(400, '缺少图片 key')

  const att = await env.DB.prepare('SELECT * FROM memo_attachments WHERE storage_key = ? AND user_id = ?')
    .bind(key, user.id)
    .first<MemoAttRow>()
  if (!att)
    return null

  await storageDelete(env, [{ provider: att.provider || 'r2', key: att.storage_key, meta: att.meta || undefined }])
  await env.DB.prepare('DELETE FROM memo_attachments WHERE storage_key = ? AND user_id = ?')
    .bind(key, user.id)
    .run()
  return null
}
