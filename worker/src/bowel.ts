import type {
  BowelAttachment,
  BowelKind,
  BowelLog,
  BowelLogSecret,
  BristolType,
  StoolColor,
  StoolFeeling,
  UrineColor,
  UrineVolume,
} from '../../src/pages-tools/bowel/types'
import type { Env } from './lib'
import type { StorageObjectRef, StorageProviderId } from './storage/types'
import { requireUser } from './auth'
import { decryptJson, encryptJson, fromBase64 } from './crypto'
import { ApiError, now, readJson, str } from './lib'
import { resolveTargetProviderForUser, storageDelete, storageGet, storagePut } from './storage/router'

interface BowelLogRow {
  id: number
  user_id: number
  kind: BowelKind
  day: string
  logged_at: number
  data: string
  created_at: number
}

interface BowelAttRow {
  id: number
  user_id: number
  storage_key: string
  provider: StorageProviderId
  mime: string
  size_bytes: number
  meta: string
  created_at: number
}

const VALID_STOOL_COLOR: StoolColor[] = ['brown', 'yellow', 'dark', 'green', 'red', 'pale']
const VALID_FEELING: StoolFeeling[] = ['smooth', 'strain', 'urgent', 'pain', 'incomplete']
const VALID_URINE_COLOR: UrineColor[] = ['clear', 'pale_yellow', 'yellow', 'dark_yellow', 'amber', 'red']
const VALID_URINE_VOL: UrineVolume[] = ['low', 'normal', 'high']

const MAX_IMAGE_BYTES = 500 * 1024 // 单张压缩后上限 500 KB
const MAX_USER_IMAGE_BYTES = 100 * 1024 * 1024 // 单用户总计上限 100 MB

function parseId(value: unknown, label = 'ID') {
  const n = Number(value)
  if (!Number.isInteger(n) || n <= 0)
    throw new ApiError(400, `无效的${label}`)
  return n
}

function isValidYmd(s: string) {
  return /^\d{4}-\d{2}-\d{2}$/.test(s)
}

function daysAgoYmd(days: number) {
  const d = new Date(Date.now() - days * 86400_000)
  const y = d.getFullYear()
  const m = String(d.getMonth() + 1).padStart(2, '0')
  const day = String(d.getDate()).padStart(2, '0')
  return `${y}-${m}-${day}`
}

function parseBristol(v: unknown): BristolType {
  const n = Number(v)
  if (Number.isInteger(n) && n >= 1 && n <= 7)
    return n as BristolType
  return 4
}

function parseSymptoms(raw: unknown): string[] {
  if (!Array.isArray(raw))
    return []
  return raw
    .filter((x): x is string => typeof x === 'string')
    .map(x => x.trim().slice(0, 20))
    .filter(Boolean)
    .slice(0, 8)
}

function parseAttachments(raw: unknown): BowelAttachment[] {
  if (!Array.isArray(raw))
    return []
  const out: BowelAttachment[] = []
  for (const item of raw.slice(0, 3)) {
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

async function toBowelLog(env: Env, row: BowelLogRow): Promise<BowelLog> {
  const secret = await decryptJson<BowelLogSecret>(env.VAULT_KEY, row.user_id, row.data)
  return {
    id: row.id,
    kind: row.kind === 'urine' ? 'urine' : 'stool',
    day: row.day,
    loggedAt: row.logged_at,
    createdAt: row.created_at,
    bristol: secret.bristol,
    stoolColor: secret.stoolColor,
    feeling: secret.feeling,
    urineColor: secret.urineColor,
    urineVolume: secret.urineVolume,
    symptoms: Array.isArray(secret.symptoms) ? secret.symptoms : [],
    durationSec: secret.durationSec,
    note: secret.note || '',
    attachments: Array.isArray(secret.attachments) ? secret.attachments : [],
  }
}

export async function overview(req: Request, env: Env) {
  const user = await requireUser(req, env)
  const url = new URL(req.url)
  const rawDays = Number(url.searchParams.get('days') || 45)
  const days = Number.isInteger(rawDays) && rawDays >= 7 && rawDays <= 180 ? rawDays : 45
  const sinceDay = daysAgoYmd(days)

  const res = await env.DB.prepare(
    'SELECT * FROM bowel_logs WHERE user_id = ? AND day >= ? ORDER BY logged_at DESC, id DESC LIMIT 1000',
  ).bind(user.id, sinceDay).all<BowelLogRow>()

  const logs = await Promise.all((res.results || []).map(r => toBowelLog(env, r)))
  return { logs }
}

export async function createLog(req: Request, env: Env) {
  const user = await requireUser(req, env)
  const body = await readJson(req)

  const kind: BowelKind = body.kind === 'urine' ? 'urine' : 'stool'
  const day = str(body.day, '日期', { required: true, max: 10 }).trim()
  if (!isValidYmd(day))
    throw new ApiError(400, '日期格式需为 YYYY-MM-DD')

  const ts = now()
  const loggedAt = typeof body.loggedAt === 'number' && Number.isFinite(body.loggedAt) && body.loggedAt > 0
    ? Math.floor(body.loggedAt)
    : ts

  const durationRaw = Number(body.durationSec)
  const durationSec = Number.isFinite(durationRaw) && durationRaw > 0 && durationRaw <= 7200
    ? Math.round(durationRaw)
    : undefined

  const secret: BowelLogSecret = kind === 'stool'
    ? {
        bristol: parseBristol(body.bristol),
        stoolColor: VALID_STOOL_COLOR.includes(body.stoolColor as StoolColor)
          ? (body.stoolColor as StoolColor)
          : 'brown',
        feeling: VALID_FEELING.includes(body.feeling as StoolFeeling)
          ? (body.feeling as StoolFeeling)
          : 'smooth',
        symptoms: parseSymptoms(body.symptoms),
        durationSec,
        note: str(body.note, '备注', { max: 200 }).trim(),
        attachments: parseAttachments(body.attachments),
      }
    : {
        urineColor: VALID_URINE_COLOR.includes(body.urineColor as UrineColor)
          ? (body.urineColor as UrineColor)
          : 'pale_yellow',
        urineVolume: VALID_URINE_VOL.includes(body.urineVolume as UrineVolume)
          ? (body.urineVolume as UrineVolume)
          : 'normal',
        symptoms: parseSymptoms(body.symptoms),
        note: str(body.note, '备注', { max: 200 }).trim(),
        attachments: parseAttachments(body.attachments),
      }

  const encrypted = await encryptJson(env.VAULT_KEY, user.id, secret)
  const res = await env.DB.prepare(
    'INSERT INTO bowel_logs (user_id, kind, day, logged_at, data, created_at) VALUES (?, ?, ?, ?, ?, ?)',
  ).bind(user.id, kind, day, loggedAt, encrypted, ts).run()

  const created = await env.DB.prepare('SELECT * FROM bowel_logs WHERE id = ?')
    .bind(res.meta.last_row_id)
    .first<BowelLogRow>()
  return toBowelLog(env, created!)
}

export async function updateLog(req: Request, env: Env, params: Record<string, string>) {
  const user = await requireUser(req, env)
  const id = parseId(params.id, '记录 ID')
  const row = await env.DB.prepare('SELECT * FROM bowel_logs WHERE id = ? AND user_id = ?')
    .bind(id, user.id)
    .first<BowelLogRow>()
  if (!row)
    throw new ApiError(404, '记录不存在')

  const existing = await toBowelLog(env, row)
  const body = await readJson(req)

  const kind: BowelKind = body.kind !== undefined
    ? (body.kind === 'urine' ? 'urine' : 'stool')
    : existing.kind

  const day = body.day !== undefined
    ? str(body.day, '日期', { required: true, max: 10 }).trim()
    : existing.day
  if (!isValidYmd(day))
    throw new ApiError(400, '日期格式需为 YYYY-MM-DD')

  const loggedAt = typeof body.loggedAt === 'number' && Number.isFinite(body.loggedAt) && body.loggedAt > 0
    ? Math.floor(body.loggedAt)
    : existing.loggedAt

  const durationRaw = body.durationSec !== undefined ? Number(body.durationSec) : existing.durationSec
  const durationSec = durationRaw !== undefined && Number.isFinite(durationRaw) && durationRaw > 0 && durationRaw <= 7200
    ? Math.round(durationRaw)
    : undefined

  const attachments = body.attachments !== undefined ? parseAttachments(body.attachments) : existing.attachments
  const symptoms = body.symptoms !== undefined ? parseSymptoms(body.symptoms) : existing.symptoms
  const note = body.note !== undefined ? str(body.note, '备注', { max: 200 }).trim() : existing.note

  const secret: BowelLogSecret = kind === 'stool'
    ? {
        bristol: body.bristol !== undefined ? parseBristol(body.bristol) : (existing.bristol || 4),
        stoolColor: body.stoolColor !== undefined
          ? (VALID_STOOL_COLOR.includes(body.stoolColor as StoolColor) ? (body.stoolColor as StoolColor) : 'brown')
          : (existing.stoolColor || 'brown'),
        feeling: body.feeling !== undefined
          ? (VALID_FEELING.includes(body.feeling as StoolFeeling) ? (body.feeling as StoolFeeling) : 'smooth')
          : (existing.feeling || 'smooth'),
        symptoms,
        durationSec,
        note,
        attachments,
      }
    : {
        urineColor: body.urineColor !== undefined
          ? (VALID_URINE_COLOR.includes(body.urineColor as UrineColor) ? (body.urineColor as UrineColor) : 'pale_yellow')
          : (existing.urineColor || 'pale_yellow'),
        urineVolume: body.urineVolume !== undefined
          ? (VALID_URINE_VOL.includes(body.urineVolume as UrineVolume) ? (body.urineVolume as UrineVolume) : 'normal')
          : (existing.urineVolume || 'normal'),
        symptoms,
        note,
        attachments,
      }

  const encrypted = await encryptJson(env.VAULT_KEY, user.id, secret)
  await env.DB.prepare(
    'UPDATE bowel_logs SET kind = ?, day = ?, logged_at = ?, data = ? WHERE id = ? AND user_id = ?',
  ).bind(kind, day, loggedAt, encrypted, id, user.id).run()

  const updated = await env.DB.prepare('SELECT * FROM bowel_logs WHERE id = ?')
    .bind(id)
    .first<BowelLogRow>()
  return toBowelLog(env, updated!)
}

export async function deleteLog(req: Request, env: Env, params: Record<string, string>) {
  const user = await requireUser(req, env)
  const id = parseId(params.id, '记录 ID')
  const row = await env.DB.prepare('SELECT * FROM bowel_logs WHERE id = ? AND user_id = ?')
    .bind(id, user.id)
    .first<BowelLogRow>()
  if (!row)
    throw new ApiError(404, '记录不存在')

  const log = await toBowelLog(env, row)
  if (log.attachments.length) {
    const refs: StorageObjectRef[] = log.attachments.map(a => ({
      provider: a.provider || 'r2',
      key: a.key,
      meta: a.meta,
    }))
    await storageDelete(env, refs)
    for (const a of log.attachments) {
      await env.DB.prepare('DELETE FROM bowel_attachments WHERE storage_key = ? AND user_id = ?')
        .bind(a.key, user.id)
        .run()
    }
  }

  await env.DB.prepare('DELETE FROM bowel_logs WHERE id = ? AND user_id = ?')
    .bind(id, user.id)
    .run()
  return null
}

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

  const usage = await env.DB.prepare('SELECT COALESCE(SUM(size_bytes), 0) AS total FROM bowel_attachments WHERE user_id = ?')
    .bind(user.id)
    .first<{ total: number }>()
  if ((usage?.total || 0) + bytes.byteLength > MAX_USER_IMAGE_BYTES)
    throw new ApiError(413, '附件空间已达 100MB 上限，请清理旧记录后重试')

  const ext = mime === 'image/webp' ? 'webp' : (mime === 'image/png' ? 'png' : 'jpg')
  const key = `bowel/${user.id}/${crypto.randomUUID()}.${ext}`
  const { provider } = await resolveTargetProviderForUser(env, user, bytes.byteLength)
  const ref = await storagePut(env, provider, key, bytes, {
    mime,
    fileName: `bowel_${Date.now()}.${ext}`,
  })

  const ts = now()
  await env.DB.prepare(
    'INSERT INTO bowel_attachments (user_id, storage_key, provider, mime, size_bytes, meta, created_at) VALUES (?, ?, ?, ?, ?, ?, ?)',
  ).bind(user.id, ref.key, ref.provider, mime, bytes.byteLength, ref.meta || '', ts).run()

  return {
    key: ref.key,
    provider: ref.provider,
    mime,
    size: bytes.byteLength,
    meta: ref.meta,
  } satisfies BowelAttachment
}

export async function getImage(req: Request, env: Env) {
  const user = await requireUser(req, env)
  const url = new URL(req.url)
  const key = url.searchParams.get('key') || ''
  if (!key)
    throw new ApiError(400, '缺少图片 key')

  const att = await env.DB.prepare('SELECT * FROM bowel_attachments WHERE storage_key = ? AND user_id = ?')
    .bind(key, user.id)
    .first<BowelAttRow>()
  if (!att)
    throw new ApiError(404, '图片不存在或无权访问')

  const obj = await storageGet(env, {
    provider: att.provider || 'r2',
    key: att.storage_key,
    meta: att.meta || undefined,
  })
  if (!obj)
    throw new ApiError(404, '图片文件已失效或被删除')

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

  const att = await env.DB.prepare('SELECT * FROM bowel_attachments WHERE storage_key = ? AND user_id = ?')
    .bind(key, user.id)
    .first<BowelAttRow>()
  if (!att)
    return null

  await storageDelete(env, [{ provider: att.provider || 'r2', key: att.storage_key, meta: att.meta || undefined }])
  await env.DB.prepare('DELETE FROM bowel_attachments WHERE storage_key = ? AND user_id = ?')
    .bind(key, user.id)
    .run()
  return null
}
