import type {
  MedColor,
  MedIconType,
  MedItem,
  MedItemSecret,
  MedLog,
  MedLogSecret,
  MedMealTiming,
  MedScheduleType,
  MedSlot,
} from '../../src/pages-tools/meds/types'
import type { Env } from './lib'
import { requireUser } from './auth'
import { decryptJson, encryptJson } from './crypto'
import { ApiError, now, readJson, str } from './lib'

interface MedItemRow {
  id: number
  user_id: number
  schedule_type: MedScheduleType
  active: number
  sort: number
  data: string
  created_at: number
  updated_at: number
}

interface MedLogRow {
  id: number
  user_id: number
  med_id: number
  day: string
  slot_key: string
  taken_at: number
  data: string
  created_at: number
}

const VALID_SCHEDULE: MedScheduleType[] = ['daily', 'interval', 'weekly', 'prn']
const VALID_MEAL: MedMealTiming[] = ['any', 'before_meal', 'after_meal', 'with_meal', 'empty', 'morning_fasting', 'bedtime']
const VALID_ICON: MedIconType[] = ['pill', 'capsule', 'drop', 'spray', 'syrup', 'patch']
const VALID_COLOR: MedColor[] = ['emerald', 'blue', 'amber', 'rose', 'violet', 'cyan']

const DEFAULT_SLOTS: MedSlot[] = [{ key: 'morning', label: '早', time: '08:00' }]

function parseId(value: unknown, label = 'ID') {
  const n = Number(value)
  if (!Number.isInteger(n) || n <= 0)
    throw new ApiError(400, `无效的${label}`)
  return n
}

function isValidYmd(s: string) {
  return /^\d{4}-\d{2}-\d{2}$/.test(s)
}

function parseSlots(raw: unknown, scheduleType: MedScheduleType): MedSlot[] {
  if (scheduleType === 'prn')
    return []
  if (!Array.isArray(raw) || raw.length === 0)
    return DEFAULT_SLOTS
  const seen = new Set<string>()
  const out: MedSlot[] = []
  for (const item of raw.slice(0, 8)) {
    if (!item || typeof item !== 'object')
      continue
    const rec = item as Record<string, unknown>
    const key = str(rec.key, '时段标识', { required: true, max: 32 }).trim()
    const label = str(rec.label, '时段名称', { required: true, max: 16 }).trim()
    const time = str(rec.time, '时段时刻', { max: 10 }).trim()
    if (!key || !label || seen.has(key))
      continue
    seen.add(key)
    out.push(time ? { key, label, time } : { key, label })
  }
  return out.length ? out : DEFAULT_SLOTS
}

function parseStock(raw: unknown): number | null {
  if (raw === undefined || raw === null || raw === '')
    return null
  const n = Number(raw)
  if (!Number.isFinite(n) || n < 0 || n > 99999)
    throw new ApiError(400, '余量需在 0 ~ 99999 之间')
  return Math.round(n)
}

function parseIntervalDays(raw: unknown): number {
  const n = Number(raw)
  if (Number.isInteger(n) && n >= 2 && n <= 90)
    return n
  return 2
}

function parseWeekdays(raw: unknown): number[] {
  if (!Array.isArray(raw))
    return [1, 3, 5]
  const out = Array.from(new Set(raw.map(Number).filter(n => Number.isInteger(n) && n >= 1 && n <= 7))).sort((a, b) => a - b)
  return out.length ? out : [1, 3, 5]
}

async function toMedItem(env: Env, row: MedItemRow): Promise<MedItem> {
  const secret = await decryptJson<MedItemSecret>(env.VAULT_KEY, row.user_id, row.data)
  const scheduleType: MedScheduleType = VALID_SCHEDULE.includes(row.schedule_type as MedScheduleType)
    ? (row.schedule_type as MedScheduleType)
    : 'daily'
  return {
    id: row.id,
    scheduleType,
    active: !!row.active,
    sort: row.sort,
    name: secret.name,
    dosage: secret.dosage || '',
    mealTiming: VALID_MEAL.includes(secret.mealTiming) ? secret.mealTiming : 'any',
    slots: Array.isArray(secret.slots) ? secret.slots : [],
    intervalDays: secret.intervalDays,
    startDay: secret.startDay,
    weekdays: Array.isArray(secret.weekdays) ? secret.weekdays : undefined,
    color: VALID_COLOR.includes(secret.color) ? secret.color : 'emerald',
    icon: VALID_ICON.includes(secret.icon) ? secret.icon : 'pill',
    note: secret.note || '',
    stock: typeof secret.stock === 'number' ? secret.stock : null,
    createdAt: row.created_at,
    updatedAt: row.updated_at,
  }
}

async function toMedLog(env: Env, row: MedLogRow): Promise<MedLog> {
  const secret = await decryptJson<MedLogSecret>(env.VAULT_KEY, row.user_id, row.data)
  return {
    id: row.id,
    medId: row.med_id,
    day: row.day,
    slotKey: row.slot_key,
    takenAt: row.taken_at,
    medName: secret.medName || '',
    doseText: secret.doseText || '',
    note: secret.note || '',
    createdAt: row.created_at,
  }
}

function daysAgoYmd(days: number) {
  const d = new Date(Date.now() - days * 86400_000)
  const y = d.getFullYear()
  const m = String(d.getMonth() + 1).padStart(2, '0')
  const day = String(d.getDate()).padStart(2, '0')
  return `${y}-${m}-${day}`
}

export async function overview(req: Request, env: Env) {
  const user = await requireUser(req, env)
  const url = new URL(req.url)
  const rawDays = Number(url.searchParams.get('days') || 35)
  const days = Number.isInteger(rawDays) && rawDays >= 7 && rawDays <= 90 ? rawDays : 35
  const sinceDay = daysAgoYmd(days)

  const [itemRes, logRes] = await Promise.all([
    env.DB.prepare('SELECT * FROM med_items WHERE user_id = ? ORDER BY active DESC, sort ASC, id DESC')
      .bind(user.id)
      .all<MedItemRow>(),
    env.DB.prepare('SELECT * FROM med_logs WHERE user_id = ? AND day >= ? ORDER BY taken_at DESC, id DESC LIMIT 1000')
      .bind(user.id, sinceDay)
      .all<MedLogRow>(),
  ])

  const [items, logs] = await Promise.all([
    Promise.all((itemRes.results || []).map(r => toMedItem(env, r))),
    Promise.all((logRes.results || []).map(r => toMedLog(env, r))),
  ])

  return { items, logs }
}

export async function createItem(req: Request, env: Env) {
  const user = await requireUser(req, env)
  const body = await readJson(req)

  const countRow = await env.DB.prepare('SELECT COUNT(*) AS cnt FROM med_items WHERE user_id = ?')
    .bind(user.id)
    .first<{ cnt: number }>()
  if ((countRow?.cnt || 0) >= 100)
    throw new ApiError(400, '常用药物数量已达上限（100）')

  const scheduleType: MedScheduleType = VALID_SCHEDULE.includes(body.scheduleType as MedScheduleType)
    ? (body.scheduleType as MedScheduleType)
    : 'daily'

  const startDay = str(body.startDay, '起始日期', { max: 10 }).trim()
  const secret: MedItemSecret = {
    name: str(body.name, '药品名称', { required: true, max: 60 }).trim(),
    dosage: str(body.dosage, '每次剂量', { max: 40 }).trim(),
    mealTiming: VALID_MEAL.includes(body.mealTiming as MedMealTiming)
      ? (body.mealTiming as MedMealTiming)
      : 'any',
    slots: parseSlots(body.slots, scheduleType),
    intervalDays: scheduleType === 'interval' ? parseIntervalDays(body.intervalDays) : undefined,
    startDay: scheduleType === 'interval' && isValidYmd(startDay) ? startDay : (scheduleType === 'interval' ? daysAgoYmd(0) : undefined),
    weekdays: scheduleType === 'weekly' ? parseWeekdays(body.weekdays) : undefined,
    color: VALID_COLOR.includes(body.color as MedColor) ? (body.color as MedColor) : 'emerald',
    icon: VALID_ICON.includes(body.icon as MedIconType) ? (body.icon as MedIconType) : 'pill',
    note: str(body.note, '医嘱备注', { max: 200 }).trim(),
    stock: parseStock(body.stock),
  }

  const ts = now()
  const active = body.active === false ? 0 : 1
  const sort = typeof body.sort === 'number' && Number.isFinite(body.sort) ? body.sort : ts
  const encrypted = await encryptJson(env.VAULT_KEY, user.id, secret)

  const res = await env.DB.prepare(
    'INSERT INTO med_items (user_id, schedule_type, active, sort, data, created_at, updated_at) VALUES (?, ?, ?, ?, ?, ?, ?)',
  ).bind(user.id, scheduleType, active, sort, encrypted, ts, ts).run()

  const created = await env.DB.prepare('SELECT * FROM med_items WHERE id = ?')
    .bind(res.meta.last_row_id)
    .first<MedItemRow>()
  return toMedItem(env, created!)
}

export async function updateItem(req: Request, env: Env, params: Record<string, string>) {
  const user = await requireUser(req, env)
  const id = parseId(params.id, '药物 ID')
  const row = await env.DB.prepare('SELECT * FROM med_items WHERE id = ? AND user_id = ?')
    .bind(id, user.id)
    .first<MedItemRow>()
  if (!row)
    throw new ApiError(404, '药物不存在')

  const existing = await toMedItem(env, row)
  const body = await readJson(req)

  const scheduleType: MedScheduleType = body.scheduleType !== undefined
    ? (VALID_SCHEDULE.includes(body.scheduleType as MedScheduleType) ? (body.scheduleType as MedScheduleType) : 'daily')
    : existing.scheduleType

  const startDay = body.startDay !== undefined ? str(body.startDay, '起始日期', { max: 10 }).trim() : (existing.startDay || daysAgoYmd(0))
  const secret: MedItemSecret = {
    name: body.name !== undefined ? str(body.name, '药品名称', { required: true, max: 60 }).trim() : existing.name,
    dosage: body.dosage !== undefined ? str(body.dosage, '每次剂量', { max: 40 }).trim() : existing.dosage,
    mealTiming: body.mealTiming !== undefined
      ? (VALID_MEAL.includes(body.mealTiming as MedMealTiming) ? (body.mealTiming as MedMealTiming) : 'any')
      : existing.mealTiming,
    slots: body.slots !== undefined ? parseSlots(body.slots, scheduleType) : (scheduleType === 'prn' ? [] : existing.slots),
    intervalDays: scheduleType === 'interval'
      ? (body.intervalDays !== undefined ? parseIntervalDays(body.intervalDays) : (existing.intervalDays || 2))
      : undefined,
    startDay: scheduleType === 'interval' ? (isValidYmd(startDay) ? startDay : daysAgoYmd(0)) : undefined,
    weekdays: scheduleType === 'weekly'
      ? (body.weekdays !== undefined ? parseWeekdays(body.weekdays) : (existing.weekdays || [1, 3, 5]))
      : undefined,
    color: body.color !== undefined
      ? (VALID_COLOR.includes(body.color as MedColor) ? (body.color as MedColor) : existing.color)
      : existing.color,
    icon: body.icon !== undefined
      ? (VALID_ICON.includes(body.icon as MedIconType) ? (body.icon as MedIconType) : existing.icon)
      : existing.icon,
    note: body.note !== undefined ? str(body.note, '医嘱备注', { max: 200 }).trim() : existing.note,
    stock: body.stock !== undefined ? parseStock(body.stock) : existing.stock,
  }

  const active = body.active !== undefined ? (body.active ? 1 : 0) : (existing.active ? 1 : 0)
  const sort = typeof body.sort === 'number' && Number.isFinite(body.sort) ? body.sort : existing.sort
  const ts = now()
  const encrypted = await encryptJson(env.VAULT_KEY, user.id, secret)

  await env.DB.prepare(
    'UPDATE med_items SET schedule_type = ?, active = ?, sort = ?, data = ?, updated_at = ? WHERE id = ? AND user_id = ?',
  ).bind(scheduleType, active, sort, encrypted, ts, id, user.id).run()

  const updated = await env.DB.prepare('SELECT * FROM med_items WHERE id = ?')
    .bind(id)
    .first<MedItemRow>()
  return toMedItem(env, updated!)
}

export async function deleteItem(req: Request, env: Env, params: Record<string, string>) {
  const user = await requireUser(req, env)
  const id = parseId(params.id, '药物 ID')
  const res = await env.DB.prepare('DELETE FROM med_items WHERE id = ? AND user_id = ?')
    .bind(id, user.id)
    .run()
  if (!res.meta.changes)
    throw new ApiError(404, '药物不存在')
  return null
}

export async function checkin(req: Request, env: Env) {
  const user = await requireUser(req, env)
  const body = await readJson(req)
  const medId = parseId(body.medId, '药物 ID')

  const medRow = await env.DB.prepare('SELECT * FROM med_items WHERE id = ? AND user_id = ?')
    .bind(medId, user.id)
    .first<MedItemRow>()
  if (!medRow)
    throw new ApiError(404, '药物不存在')

  const med = await toMedItem(env, medRow)
  const day = str(body.day, '日期', { required: true, max: 10 }).trim()
  if (!isValidYmd(day))
    throw new ApiError(400, '日期格式需为 YYYY-MM-DD')

  const slotKey = str(body.slotKey, '时段', { max: 32 }).trim() || (med.scheduleType === 'prn' ? 'prn' : 'default')
  const ts = now()
  const takenAt = typeof body.takenAt === 'number' && Number.isFinite(body.takenAt) && body.takenAt > 0
    ? Math.floor(body.takenAt)
    : ts

  const logSecret: MedLogSecret = {
    medName: med.name,
    doseText: str(body.doseText, '剂量', { max: 40 }).trim() || med.dosage,
    note: str(body.note, '备注', { max: 160 }).trim(),
  }

  const encryptedLog = await encryptJson(env.VAULT_KEY, user.id, logSecret)
  const insertRes = await env.DB.prepare(
    'INSERT INTO med_logs (user_id, med_id, day, slot_key, taken_at, data, created_at) VALUES (?, ?, ?, ?, ?, ?, ?)',
  ).bind(user.id, medId, day, slotKey, takenAt, encryptedLog, ts).run()

  let updatedMed = med
  if (med.stock !== null && med.stock > 0) {
    const nextSecret: MedItemSecret = {
      name: med.name,
      dosage: med.dosage,
      mealTiming: med.mealTiming,
      slots: med.slots,
      color: med.color,
      icon: med.icon,
      note: med.note,
      stock: med.stock - 1,
    }
    const encryptedMed = await encryptJson(env.VAULT_KEY, user.id, nextSecret)
    await env.DB.prepare('UPDATE med_items SET data = ?, updated_at = ? WHERE id = ? AND user_id = ?')
      .bind(encryptedMed, ts, medId, user.id)
      .run()
    updatedMed = { ...med, stock: med.stock - 1, updatedAt: ts }
  }

  const createdLog = await env.DB.prepare('SELECT * FROM med_logs WHERE id = ?')
    .bind(insertRes.meta.last_row_id)
    .first<MedLogRow>()

  return {
    log: await toMedLog(env, createdLog!),
    item: updatedMed,
  }
}

export async function deleteLog(req: Request, env: Env, params: Record<string, string>) {
  const user = await requireUser(req, env)
  const id = parseId(params.id, '打卡记录 ID')
  const existing = await env.DB.prepare('SELECT * FROM med_logs WHERE id = ? AND user_id = ?')
    .bind(id, user.id)
    .first<MedLogRow>()
  if (!existing)
    throw new ApiError(404, '打卡记录不存在')

  await env.DB.prepare('DELETE FROM med_logs WHERE id = ? AND user_id = ?')
    .bind(id, user.id)
    .run()

  const medRow = await env.DB.prepare('SELECT * FROM med_items WHERE id = ? AND user_id = ?')
    .bind(existing.med_id, user.id)
    .first<MedItemRow>()
  let updatedItem: MedItem | null = null
  if (medRow) {
    const med = await toMedItem(env, medRow)
    if (med.stock !== null) {
      const ts = now()
      const nextSecret: MedItemSecret = {
        name: med.name,
        dosage: med.dosage,
        mealTiming: med.mealTiming,
        slots: med.slots,
        color: med.color,
        icon: med.icon,
        note: med.note,
        stock: med.stock + 1,
      }
      const encryptedMed = await encryptJson(env.VAULT_KEY, user.id, nextSecret)
      await env.DB.prepare('UPDATE med_items SET data = ?, updated_at = ? WHERE id = ? AND user_id = ?')
        .bind(encryptedMed, ts, med.id, user.id)
        .run()
      updatedItem = { ...med, stock: med.stock + 1, updatedAt: ts }
    }
    else {
      updatedItem = med
    }
  }

  return { item: updatedItem }
}
