import type {
  BreakdownItem,
  CycleUnit,
  PerkItem,
  PresetType,
  PricingMode,
  QuoteDraft,
  RecordDomainMeta,
  RenewMode,
  SubRecordSecret,
  SubSecret,
  SubStatus,
} from '../../src/pages-tools/sub/calc'
import type { Env } from './lib'
import { parseYmd } from '../../src/pages-tools/datecalc/date'
import {
  advanceCycle,
  ALLOWED_REMIND_DAYS,
  computeNextSubRemind,
  computeRebateRemindAt,
  CYCLE_UNITS,
  isValidYmd,
  periodEndFromNextDue,
  planAutoRenewals,
  PRESET_TYPES,
  PRICING_MODES,
  RENEW_MODES,
  SUB_STATUSES,
  todayAtTz,
} from '../../src/pages-tools/sub/calc'
import { requireUser } from './auth'
import { decryptJson, encryptJson } from './crypto'
import { ApiError, now, readJson, str } from './lib'

/**
 * 订阅与续费（含车险等周期性价格波动追踪）：
 * - 契约主表 subscriptions + 历期续费记录表 subscription_records
 * - 敏感内容（名称、服务商/保司、金额明细、返点、比价草稿、软权益、备注）用 AES-256-GCM 加密保存
 * - 周期与提醒时间戳明文索引，支持每 15 分钟 Cron 定时提醒、自动顺延与 iCalendar 日历订阅
 */

export interface SubRow {
  id: number
  user_id: number
  preset: PresetType
  pricing_mode: PricingMode
  renew_mode: RenewMode
  cycle_unit: CycleUnit
  cycle_count: number
  anchor_day: number
  currency: string
  status: SubStatus
  start_date: string
  current_start: string
  next_due_date: string
  remind_days: string
  remind_time: string
  next_remind_at: number
  tz_offset: number
  whereis_asset_id: number | null
  color: string
  pinned: number
  sort: number
  data: string
  created_at: number
  updated_at: number
}

export interface SubRecordRow {
  id: number
  subscription_id: number
  user_id: number
  period_start: string
  period_end: string
  paid_date: string
  currency: string
  rebate_pending: number
  rebate_remind_at: number
  data: string
  created_at: number
  updated_at: number
}

export const MAX_SUBSCRIPTIONS_PER_USER = 500
export const MAX_RECORDS_PER_SUB = 120
const COLORS = ['', 'red', 'orange', 'amber', 'green', 'teal', 'blue', 'indigo', 'purple', 'pink', 'gray']

function parseId(val: unknown, label = 'ID') {
  const n = Number(val)
  if (!Number.isInteger(n) || n <= 0)
    throw new ApiError(400, `无效的${label}`)
  return n
}

function parseCents(val: unknown, label: string, max = 1_000_000_000): number {
  if (val === undefined || val === null || val === '')
    return 0
  const n = Number(val)
  if (!Number.isFinite(n) || n < 0 || n > max)
    throw new ApiError(400, `${label}金额不正确`)
  return Math.round(n)
}

function parseCurrency(val: unknown): string {
  if (typeof val !== 'string' || !val.trim())
    return 'CNY'
  const code = val.trim().toUpperCase()
  if (!/^[A-Z]{3}$/.test(code))
    throw new ApiError(400, '币种代码不正确')
  return code
}

function parseTz(val: unknown): number {
  const n = Number(val)
  return Number.isInteger(n) && n >= -14 * 60 && n <= 14 * 60 ? n : -480
}

function parseRemindDays(val: unknown, fallback: number[] = [7, 1]): number[] {
  if (!Array.isArray(val))
    return fallback
  return [...new Set(val.map(Number).filter(n => ALLOWED_REMIND_DAYS.includes(n)))].sort((a, b) => b - a)
}

function parseRemindTime(val: unknown): string {
  if (val === undefined || val === null || val === '')
    return '09:00'
  if (typeof val !== 'string' || !/^(?:[01]\d|2[0-3]):[0-5]\d$/.test(val))
    throw new ApiError(400, '提醒时间格式不正确')
  return val
}

function parseEmoji(val: unknown): string {
  if (typeof val !== 'string')
    return ''
  return Array.from(val.trim()).slice(0, 4).join('')
}

function parseBreakdown(val: unknown): BreakdownItem[] | undefined {
  if (!Array.isArray(val))
    return undefined
  const allowedKeys = new Set(['compulsory', 'tax', 'commercial', 'other'])
  const items: BreakdownItem[] = []
  for (const raw of val.slice(0, 15)) {
    if (!raw || typeof raw !== 'object')
      continue
    const r = raw as Record<string, unknown>
    const key = allowedKeys.has(String(r.key)) ? (r.key as BreakdownItem['key']) : 'other'
    const label = str(r.label, '费用项名称', { required: true, max: 40 }).trim()
    const amountCents = parseCents(r.amountCents, label)
    const detail = str(r.detail, '险种说明', { max: 200 }).trim()
    items.push({ key, label, amountCents, ...(detail ? { detail } : {}) })
  }
  return items.length ? items : undefined
}

function parsePerks(val: unknown): PerkItem[] | undefined {
  if (!Array.isArray(val))
    return undefined
  const items: PerkItem[] = []
  for (const raw of val.slice(0, 20)) {
    if (!raw || typeof raw !== 'object')
      continue
    const r = raw as Record<string, unknown>
    const label = str(r.label, '附赠权益名称', { required: true, max: 60 }).trim()
    const totalCount = Math.max(1, Math.min(999, Math.floor(Number(r.totalCount) || 1)))
    const usedCount = Math.max(0, Math.min(totalCount, Math.floor(Number(r.usedCount) || 0)))
    const valueCents = parseCents(r.valueCents, '权益估值')
    items.push({
      id: str(r.id, '权益 ID', { max: 32 }) || crypto.randomUUID().slice(0, 8),
      label,
      deductNet: r.deductNet === true,
      ...(valueCents > 0 ? { valueCents } : {}),
      totalCount,
      usedCount,
    })
  }
  return items.length ? items : undefined
}

function parseDomainMeta(val: unknown): RecordDomainMeta | undefined {
  if (!val || typeof val !== 'object' || Array.isArray(val))
    return undefined
  const m = val as Record<string, unknown>
  const out: RecordDomainMeta = {}
  if (m.claimCount !== undefined && m.claimCount !== null && m.claimCount !== '') {
    const c = Math.floor(Number(m.claimCount))
    if (Number.isFinite(c) && c >= 0 && c <= 20)
      out.claimCount = c
  }
  if (m.ncdFactor !== undefined && m.ncdFactor !== null && m.ncdFactor !== '') {
    const f = Number(m.ncdFactor)
    if (Number.isFinite(f) && f > 0 && f <= 5)
      out.ncdFactor = Number(f.toFixed(3))
  }
  if (m.policyNo)
    out.policyNo = str(m.policyNo, '保单号', { max: 80 }).trim()
  if (m.insuredPerson)
    out.insuredPerson = str(m.insuredPerson, '被保人', { max: 40 }).trim()
  if (m.termCurrent !== undefined && m.termCurrent !== null && m.termCurrent !== '') {
    const tc = Math.floor(Number(m.termCurrent))
    if (tc >= 1 && tc <= 100)
      out.termCurrent = tc
  }
  if (m.termTotal !== undefined && m.termTotal !== null && m.termTotal !== '') {
    const tt = Math.floor(Number(m.termTotal))
    if (tt >= 1 && tt <= 100)
      out.termTotal = tt
  }
  if (m.isPromo === true)
    out.isPromo = true
  return Object.keys(out).length ? out : undefined
}

function parseQuotes(val: unknown): QuoteDraft[] | undefined {
  if (!Array.isArray(val))
    return undefined
  const items: QuoteDraft[] = []
  for (const raw of val.slice(0, 15)) {
    if (!raw || typeof raw !== 'object')
      continue
    const r = raw as Record<string, unknown>
    const vendor = str(r.vendor, '报价保司', { required: true, max: 60 }).trim()
    const compulsoryCents = parseCents(r.compulsoryCents, '交强险')
    const taxCents = parseCents(r.taxCents, '车船税')
    const commercialCents = parseCents(r.commercialCents, '商业险')
    const discountCents = parseCents(r.discountCents, '优惠立减')
    const rebateCents = parseCents(r.rebateCents, '返现抵扣')
    const gross = compulsoryCents + taxCents + commercialCents
    const fallbackNet = Math.max(0, gross - discountCents - rebateCents)
    const netCents = r.netCents !== undefined ? parseCents(r.netCents, '净保费') : fallbackNet
    items.push({
      id: str(r.id, '报价 ID', { max: 32 }) || crypto.randomUUID().slice(0, 8),
      vendor,
      compulsoryCents,
      taxCents,
      commercialCents,
      discountCents,
      rebateCents,
      netCents,
      perksSummary: str(r.perksSummary, '附赠权益说明', { max: 200 }).trim(),
      coverageNote: str(r.coverageNote, '险种说明', { max: 200 }).trim(),
      updatedAt: now(),
    })
  }
  return items
}

/* ---------------- 加解密与响应转换 ---------------- */

export async function decryptSub(env: Env, row: Pick<SubRow, 'user_id' | 'data'>): Promise<SubSecret> {
  try {
    return await decryptJson<SubSecret>(env.VAULT_KEY, row.user_id, row.data)
  }
  catch (e) {
    console.error(e)
    throw new ApiError(500, '解密订阅数据失败，VAULT_KEY 可能已变更')
  }
}

export async function decryptSubRecord(env: Env, row: Pick<SubRecordRow, 'user_id' | 'data'>): Promise<SubRecordSecret> {
  try {
    return await decryptJson<SubRecordSecret>(env.VAULT_KEY, row.user_id, row.data)
  }
  catch (e) {
    console.error(e)
    throw new ApiError(500, '解密续费历史失败，VAULT_KEY 可能已变更')
  }
}

export function parseRowRemindDays(row: Pick<SubRow, 'remind_days'>): number[] {
  try {
    const parsed = JSON.parse(row.remind_days)
    return Array.isArray(parsed) ? parsed.map(Number).filter(n => Number.isInteger(n) && n >= 0) : []
  }
  catch {
    return []
  }
}

export function computeRowNextRemind(row: SubRow, nowMs = Date.now()) {
  return computeNextSubRemind({
    status: row.status,
    renewMode: row.renew_mode,
    cycleUnit: row.cycle_unit,
    cycleCount: row.cycle_count,
    anchorDay: row.anchor_day,
    nextDueDate: row.next_due_date,
    remindDays: parseRowRemindDays(row),
    remindTime: row.remind_time,
    tzOffset: row.tz_offset,
  }, nowMs)
}

export async function toSubDto(env: Env, row: SubRow) {
  const secret = await decryptSub(env, row)
  return {
    id: row.id,
    preset: row.preset,
    pricingMode: row.pricing_mode,
    renewMode: row.renew_mode,
    cycleUnit: row.cycle_unit,
    cycleCount: row.cycle_count,
    anchorDay: row.anchor_day,
    currency: row.currency,
    status: row.status,
    startDate: row.start_date,
    currentStart: row.current_start,
    nextDueDate: row.next_due_date,
    remindDays: parseRowRemindDays(row),
    remindTime: row.remind_time,
    nextRemindAt: row.next_remind_at || null,
    whereisAssetId: row.whereis_asset_id,
    color: row.color,
    pinned: !!row.pinned,
    sort: row.sort,
    title: secret.title,
    emoji: secret.emoji,
    vendor: secret.vendor,
    subjectTag: secret.subjectTag,
    expectedGrossCents: secret.expectedGrossCents,
    expectedNetCents: secret.expectedNetCents,
    regularPriceCents: secret.regularPriceCents ?? 0,
    isPromo: !!secret.isPromo,
    paymentMethod: secret.paymentMethod ?? '',
    cancelUrl: secret.cancelUrl ?? '',
    insurerPhone: secret.insurerPhone ?? '',
    quotes: secret.quotes ?? [],
    note: secret.note,
    createdAt: row.created_at,
    updatedAt: row.updated_at,
  }
}

export async function toRecordDto(env: Env, row: SubRecordRow) {
  const secret = await decryptSubRecord(env, row)
  return {
    id: row.id,
    subscriptionId: row.subscription_id,
    periodStart: row.period_start,
    periodEnd: row.period_end,
    paidDate: row.paid_date,
    currency: row.currency,
    rebatePending: !!row.rebate_pending,
    vendor: secret.vendor,
    grossCents: secret.grossCents,
    discountCents: secret.discountCents,
    rebateCents: secret.rebateCents,
    netCents: secret.netCents,
    fxRateToCny: secret.fxRateToCny,
    breakdown: secret.breakdown ?? [],
    perks: secret.perks ?? [],
    meta: secret.meta ?? {},
    note: secret.note,
    createdAt: row.created_at,
    updatedAt: row.updated_at,
  }
}

/* ---------------- 自动续费推进（幂等） ---------------- */

/**
 * 扫描并推进已到期的「定额 + 自动扣款 + 生效中」订阅：
 * - userId 传入时仅推进该用户（用于 GET /api/subscriptions 实时一致）
 * - userId 省略时扫描全库到期项（用于 Cron 后台推进）
 */
export async function advanceDueAutoRenewals(env: Env, userId?: number, nowMs = Date.now()) {
  const maxYmd = todayAtTz(-840, nowMs) // UTC+14 最早跨日上界，避免遗漏时区
  const { results: dueRows } = userId
    ? await env.DB.prepare(
        `SELECT * FROM subscriptions
         WHERE user_id = ? AND status = 'active' AND pricing_mode = 'fixed' AND renew_mode = 'auto' AND next_due_date <= ?`,
      ).bind(userId, maxYmd).all<SubRow>()
    : await env.DB.prepare(
        `SELECT * FROM subscriptions
         WHERE status = 'active' AND pricing_mode = 'fixed' AND renew_mode = 'auto' AND next_due_date <= ? LIMIT 200`,
      ).bind(maxYmd).all<SubRow>()

  let advancedCount = 0
  for (const row of dueRows) {
    const localToday = todayAtTz(row.tz_offset, nowMs)
    if (row.next_due_date > localToday)
      continue

    const { results: recStarts } = await env.DB.prepare(
      'SELECT period_start, COUNT(*) AS cnt FROM subscription_records WHERE subscription_id = ? GROUP BY period_start',
    ).bind(row.id).all<{ period_start: string, cnt: number }>()
    const existingSet = new Set(recStarts.map(r => r.period_start))
    const totalCount = recStarts.reduce((acc, r) => acc + r.cnt, 0)

    const plan = planAutoRenewals({
      status: row.status,
      pricingMode: row.pricing_mode,
      renewMode: row.renew_mode,
      cycleUnit: row.cycle_unit,
      cycleCount: row.cycle_count,
      anchorDay: row.anchor_day,
      currentStart: row.current_start,
      nextDueDate: row.next_due_date,
    }, existingSet, localToday)

    if (!plan)
      continue

    const secret = await decryptSub(env, row)
    const t = Math.floor(nowMs / 1000)
    const stmts: D1PreparedStatement[] = []
    const allowedInserts = Math.max(0, MAX_RECORDS_PER_SUB - totalCount)

    for (const step of plan.recordsToInsert.slice(0, allowedInserts)) {
      const recSecret: SubRecordSecret = {
        vendor: secret.vendor,
        grossCents: secret.expectedGrossCents,
        discountCents: Math.max(0, secret.expectedGrossCents - secret.expectedNetCents),
        rebateCents: 0,
        netCents: secret.expectedNetCents,
        note: '系统自动续期记录',
      }
      const enc = await encryptJson(env.VAULT_KEY, row.user_id, recSecret)
      stmts.push(
        env.DB.prepare(
          `INSERT INTO subscription_records
           (subscription_id, user_id, period_start, period_end, paid_date, currency, rebate_pending, rebate_remind_at, data, created_at, updated_at)
           VALUES (?, ?, ?, ?, ?, ?, 0, 0, ?, ?, ?)`,
        ).bind(row.id, row.user_id, step.periodStart, step.periodEnd, step.paidDate, row.currency, enc, t, t),
      )
    }

    const updatedRow: SubRow = {
      ...row,
      current_start: plan.newCurrentStart,
      next_due_date: plan.newNextDueDate,
    }
    const nextRemindAt = computeRowNextRemind(updatedRow, nowMs)?.at ?? 0
    stmts.push(
      env.DB.prepare(
        'UPDATE subscriptions SET current_start = ?, next_due_date = ?, next_remind_at = ?, updated_at = ? WHERE id = ?',
      ).bind(plan.newCurrentStart, plan.newNextDueDate, nextRemindAt, t, row.id),
    )

    await env.DB.batch(stmts)
    advancedCount++
  }
  return advancedCount
}

/* ---------------- 内部读取与记录构建 ---------------- */

async function getSubRow(env: Env, userId: number, id: number): Promise<SubRow> {
  const row = await env.DB.prepare('SELECT * FROM subscriptions WHERE id = ? AND user_id = ?').bind(id, userId).first<SubRow>()
  if (!row)
    throw new ApiError(404, '订阅项目不存在或已删除')
  return row
}

async function getRecordRow(env: Env, userId: number, recordId: number): Promise<SubRecordRow> {
  const row = await env.DB.prepare('SELECT * FROM subscription_records WHERE id = ? AND user_id = ?').bind(recordId, userId).first<SubRecordRow>()
  if (!row)
    throw new ApiError(404, '续费记录不存在或已删除')
  return row
}

function buildRecordSecret(body: Record<string, unknown>, fallbackVendor = ''): SubRecordSecret {
  const breakdown = parseBreakdown(body.breakdown)
  const breakdownSum = breakdown ? breakdown.reduce((s, b) => s + b.amountCents, 0) : 0
  const rawGross = body.grossCents !== undefined ? parseCents(body.grossCents, '账面总额') : breakdownSum
  const discountCents = parseCents(body.discountCents, '优惠立减')
  const rebateCents = parseCents(body.rebateCents, '返现抵扣')
  const grossCents = Math.max(rawGross, breakdownSum)
  const defaultNet = Math.max(0, grossCents - discountCents - rebateCents)
  const netCents = body.netCents !== undefined ? parseCents(body.netCents, '实际净支出') : defaultNet

  let fxRateToCny: number | undefined
  if (body.fxRateToCny !== undefined && body.fxRateToCny !== null && body.fxRateToCny !== '') {
    const r = Number(body.fxRateToCny)
    if (Number.isFinite(r) && r > 0 && r < 100000)
      fxRateToCny = Number(r.toFixed(6))
  }

  return {
    vendor: str(body.vendor, '服务商/承保方', { max: 80 }).trim() || fallbackVendor,
    grossCents,
    discountCents,
    rebateCents,
    netCents,
    ...(fxRateToCny ? { fxRateToCny } : {}),
    ...(breakdown ? { breakdown } : {}),
    ...(parsePerks(body.perks) ? { perks: parsePerks(body.perks) } : {}),
    ...(parseDomainMeta(body.meta) ? { meta: parseDomainMeta(body.meta) } : {}),
    note: str(body.note, '账期备注', { max: 1000 }),
  }
}

/* ---------------- HTTP 接口实现 ---------------- */

export async function listSubscriptions(req: Request, env: Env) {
  const user = await requireUser(req, env)
  await advanceDueAutoRenewals(env, user.id)

  const [subsRes, recsRes] = await Promise.all([
    env.DB.prepare('SELECT * FROM subscriptions WHERE user_id = ? ORDER BY pinned DESC, sort ASC, id DESC').bind(user.id).all<SubRow>(),
    env.DB.prepare('SELECT * FROM subscription_records WHERE user_id = ? ORDER BY period_start DESC, id DESC').bind(user.id).all<SubRecordRow>(),
  ])

  const [subscriptions, records] = await Promise.all([
    Promise.all(subsRes.results.map(r => toSubDto(env, r))),
    Promise.all(recsRes.results.map(r => toRecordDto(env, r))),
  ])

  return { subscriptions, records }
}

const SUB_COLUMNS = [
  'preset',
  'pricing_mode',
  'renew_mode',
  'cycle_unit',
  'cycle_count',
  'anchor_day',
  'currency',
  'status',
  'start_date',
  'current_start',
  'next_due_date',
  'remind_days',
  'remind_time',
  'next_remind_at',
  'tz_offset',
  'whereis_asset_id',
  'color',
  'pinned',
  'sort',
] as const

export async function createSubscription(req: Request, env: Env) {
  const user = await requireUser(req, env)
  const body = await readJson(req)

  const count = await env.DB.prepare('SELECT COUNT(*) AS n FROM subscriptions WHERE user_id = ?').bind(user.id).first<{ n: number }>()
  if ((count?.n ?? 0) >= MAX_SUBSCRIPTIONS_PER_USER)
    throw new ApiError(400, `最多保存 ${MAX_SUBSCRIPTIONS_PER_USER} 个订阅项目`)

  const title = str(body.title, '名称', { required: true, max: 60 }).trim()
  const preset: PresetType = PRESET_TYPES.includes(body.preset as PresetType) ? (body.preset as PresetType) : 'sub'
  const pricingMode: PricingMode = PRICING_MODES.includes(body.pricingMode as PricingMode)
    ? (body.pricingMode as PricingMode)
    : (preset === 'sub' ? 'fixed' : 'variable')
  const renewMode: RenewMode = RENEW_MODES.includes(body.renewMode as RenewMode)
    ? (body.renewMode as RenewMode)
    : (preset === 'sub' ? 'auto' : 'manual')
  const cycleUnit: CycleUnit = CYCLE_UNITS.includes(body.cycleUnit as CycleUnit)
    ? (body.cycleUnit as CycleUnit)
    : (preset === 'sub' ? 'month' : 'year')
  const cycleCount = Math.max(1, Math.min(100, Math.floor(Number(body.cycleCount) || 1)))
  const currency = parseCurrency(body.currency)
  const status: SubStatus = SUB_STATUSES.includes(body.status as SubStatus) ? (body.status as SubStatus) : 'active'
  const tzOffset = parseTz(body.tzOffset)
  const localToday = todayAtTz(tzOffset)

  const currentStart = isValidYmd(body.currentStart)
    ? body.currentStart
    : (isValidYmd(body.startDate) ? body.startDate : localToday)
  const startDate = isValidYmd(body.startDate) ? body.startDate : currentStart
  const anchorDay = body.anchorDay !== undefined
    ? Math.max(1, Math.min(31, Math.floor(Number(body.anchorDay) || parseYmd(startDate).d)))
    : parseYmd(startDate).d
  const nextDueDate = isValidYmd(body.nextDueDate)
    ? body.nextDueDate
    : advanceCycle(currentStart, cycleUnit, cycleCount, anchorDay)

  const defaultRemind = preset === 'car_ins' || preset === 'cloud' ? [30, 7, 1] : [7, 1]
  const remindDays = parseRemindDays(body.remindDays, defaultRemind)
  const remindTime = parseRemindTime(body.remindTime)
  const color = COLORS.includes(body.color as string) ? (body.color as string) : ''
  const whereisAssetId = body.whereisAssetId ? parseId(body.whereisAssetId, '归属资产 ID') : null

  if (whereisAssetId) {
    const exists = await env.DB.prepare('SELECT id FROM whereis_assets WHERE id = ? AND user_id = ?').bind(whereisAssetId, user.id).first()
    if (!exists)
      throw new ApiError(400, '关联的归属查询资产不存在')
  }

  const expectedGrossCents = parseCents(body.expectedGrossCents, '预计账面金额')
  const expectedNetCents = body.expectedNetCents !== undefined
    ? parseCents(body.expectedNetCents, '预计净支出')
    : expectedGrossCents
  const regularPriceCents = parseCents(body.regularPriceCents, '恢复原价')

  const secret: SubSecret = {
    title,
    emoji: parseEmoji(body.emoji),
    vendor: str(body.vendor, '服务商/保司', { max: 80 }).trim(),
    subjectTag: str(body.subjectTag, '归属标签', { max: 40 }).trim(),
    expectedGrossCents,
    expectedNetCents,
    ...(regularPriceCents > 0 ? { regularPriceCents } : {}),
    ...(body.isPromo === true ? { isPromo: true } : {}),
    paymentMethod: str(body.paymentMethod, '扣款方式', { max: 60 }).trim(),
    cancelUrl: str(body.cancelUrl, '退订指引/链接', { max: 500 }).trim(),
    insurerPhone: str(body.insurerPhone, '客服/报案电话', { max: 40 }).trim(),
    ...(body.quotes !== undefined ? { quotes: parseQuotes(body.quotes) } : {}),
    note: str(body.note, '备注', { max: 1000 }),
  }

  const t = now()
  const draftRow: SubRow = {
    id: 0,
    user_id: user.id,
    preset,
    pricing_mode: pricingMode,
    renew_mode: renewMode,
    cycle_unit: cycleUnit,
    cycle_count: cycleCount,
    anchor_day: anchorDay,
    currency,
    status,
    start_date: startDate,
    current_start: currentStart,
    next_due_date: nextDueDate,
    remind_days: JSON.stringify(remindDays),
    remind_time: remindTime,
    next_remind_at: 0,
    tz_offset: tzOffset,
    whereis_asset_id: whereisAssetId,
    color,
    pinned: body.pinned === true ? 1 : 0,
    sort: typeof body.sort === 'number' && Number.isFinite(body.sort) ? body.sort : t,
    data: await encryptJson(env.VAULT_KEY, user.id, secret),
    created_at: t,
    updated_at: t,
  }
  draftRow.next_remind_at = computeRowNextRemind(draftRow)?.at ?? 0

  const inserted = await env.DB.prepare(
    `INSERT INTO subscriptions (user_id, data, ${SUB_COLUMNS.join(', ')}, created_at, updated_at)
     VALUES (?, ?, ${SUB_COLUMNS.map(() => '?').join(', ')}, ?, ?) RETURNING *`,
  ).bind(user.id, draftRow.data, ...SUB_COLUMNS.map(c => draftRow[c] ?? null), t, t).first<SubRow>()

  // 可选同步写入首期履约记录（如已付当期车险或已扣首期订阅）
  let initialRecord = null
  if (body.initialRecord && typeof body.initialRecord === 'object' && !Array.isArray(body.initialRecord)) {
    const recBody = body.initialRecord as Record<string, unknown>
    const periodStart = isValidYmd(recBody.periodStart) ? recBody.periodStart : currentStart
    const periodEnd = isValidYmd(recBody.periodEnd) ? recBody.periodEnd : periodEndFromNextDue(periodStart, nextDueDate)
    const paidDate = isValidYmd(recBody.paidDate) ? recBody.paidDate : periodStart
    const recSecret = buildRecordSecret({
      vendor: secret.vendor,
      grossCents: expectedGrossCents,
      netCents: expectedNetCents,
      ...recBody,
    }, secret.vendor)
    const rebatePending = recBody.rebatePending === true && recSecret.rebateCents > 0 ? 1 : 0
    const rebateRemindAt = rebatePending ? computeRebateRemindAt(paidDate, tzOffset) : 0
    const recInserted = await env.DB.prepare(
      `INSERT INTO subscription_records
       (subscription_id, user_id, period_start, period_end, paid_date, currency, rebate_pending, rebate_remind_at, data, created_at, updated_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?) RETURNING *`,
    ).bind(
      inserted!.id,
      user.id,
      periodStart,
      periodEnd,
      paidDate,
      currency,
      rebatePending,
      rebateRemindAt,
      await encryptJson(env.VAULT_KEY, user.id, recSecret),
      t,
      t,
    ).first<SubRecordRow>()
    if (recInserted)
      initialRecord = await toRecordDto(env, recInserted)
  }

  return {
    subscription: await toSubDto(env, inserted!),
    initialRecord,
  }
}

export async function updateSubscription(req: Request, env: Env, params: Record<string, string>) {
  const user = await requireUser(req, env)
  const id = parseId(params.id, '订阅 ID')
  const old = await getSubRow(env, user.id, id)
  const body = await readJson(req)
  const secret = await decryptSub(env, old)

  const row: SubRow = { ...old }
  if (body.preset !== undefined && PRESET_TYPES.includes(body.preset as PresetType))
    row.preset = body.preset as PresetType
  if (body.pricingMode !== undefined && PRICING_MODES.includes(body.pricingMode as PricingMode))
    row.pricing_mode = body.pricingMode as PricingMode
  if (body.renewMode !== undefined && RENEW_MODES.includes(body.renewMode as RenewMode))
    row.renew_mode = body.renewMode as RenewMode
  if (body.cycleUnit !== undefined && CYCLE_UNITS.includes(body.cycleUnit as CycleUnit))
    row.cycle_unit = body.cycleUnit as CycleUnit
  if (body.cycleCount !== undefined)
    row.cycle_count = Math.max(1, Math.min(100, Math.floor(Number(body.cycleCount) || 1)))
  if (body.currency !== undefined)
    row.currency = parseCurrency(body.currency)
  if (body.status !== undefined && SUB_STATUSES.includes(body.status as SubStatus))
    row.status = body.status as SubStatus
  if (body.startDate !== undefined) {
    if (!isValidYmd(body.startDate))
      throw new ApiError(400, '起算日期不正确')
    row.start_date = body.startDate
  }
  if (body.currentStart !== undefined) {
    if (!isValidYmd(body.currentStart))
      throw new ApiError(400, '本期起始日期不正确')
    row.current_start = body.currentStart
  }
  if (body.anchorDay !== undefined)
    row.anchor_day = Math.max(1, Math.min(31, Math.floor(Number(body.anchorDay) || 1)))
  if (body.nextDueDate !== undefined) {
    if (!isValidYmd(body.nextDueDate))
      throw new ApiError(400, '下次续费日期不正确')
    row.next_due_date = body.nextDueDate
  }
  if (body.remindDays !== undefined)
    row.remind_days = JSON.stringify(parseRemindDays(body.remindDays, []))
  if (body.remindTime !== undefined)
    row.remind_time = parseRemindTime(body.remindTime)
  if (body.tzOffset !== undefined)
    row.tz_offset = parseTz(body.tzOffset)
  if (body.color !== undefined)
    row.color = COLORS.includes(body.color as string) ? (body.color as string) : ''
  if (body.pinned !== undefined)
    row.pinned = body.pinned === true ? 1 : 0
  if (typeof body.sort === 'number' && Number.isFinite(body.sort))
    row.sort = body.sort
  if (body.whereisAssetId !== undefined) {
    if (!body.whereisAssetId) {
      row.whereis_asset_id = null
    }
    else {
      const aid = parseId(body.whereisAssetId, '归属资产 ID')
      const exists = await env.DB.prepare('SELECT id FROM whereis_assets WHERE id = ? AND user_id = ?').bind(aid, user.id).first()
      if (!exists)
        throw new ApiError(400, '关联的归属查询资产不存在')
      row.whereis_asset_id = aid
    }
  }

  if (body.title !== undefined)
    secret.title = str(body.title, '名称', { required: true, max: 60 }).trim()
  if (body.emoji !== undefined)
    secret.emoji = parseEmoji(body.emoji)
  if (body.vendor !== undefined)
    secret.vendor = str(body.vendor, '服务商/保司', { max: 80 }).trim()
  if (body.subjectTag !== undefined)
    secret.subjectTag = str(body.subjectTag, '归属标签', { max: 40 }).trim()
  if (body.expectedGrossCents !== undefined)
    secret.expectedGrossCents = parseCents(body.expectedGrossCents, '预计账面金额')
  if (body.expectedNetCents !== undefined)
    secret.expectedNetCents = parseCents(body.expectedNetCents, '预计净支出')
  if (body.regularPriceCents !== undefined) {
    const rp = parseCents(body.regularPriceCents, '恢复原价')
    secret.regularPriceCents = rp > 0 ? rp : undefined
  }
  if (body.isPromo !== undefined)
    secret.isPromo = body.isPromo === true
  if (body.paymentMethod !== undefined)
    secret.paymentMethod = str(body.paymentMethod, '扣款方式', { max: 60 }).trim()
  if (body.cancelUrl !== undefined)
    secret.cancelUrl = str(body.cancelUrl, '退订指引/链接', { max: 500 }).trim()
  if (body.insurerPhone !== undefined)
    secret.insurerPhone = str(body.insurerPhone, '客服/报案电话', { max: 40 }).trim()
  if (body.quotes !== undefined)
    secret.quotes = parseQuotes(body.quotes)
  if (body.note !== undefined)
    secret.note = str(body.note, '备注', { max: 1000 })

  row.next_remind_at = computeRowNextRemind(row)?.at ?? 0
  const enc = await encryptJson(env.VAULT_KEY, user.id, secret)

  const updated = await env.DB.prepare(
    `UPDATE subscriptions SET data = ?, ${SUB_COLUMNS.map(c => `${c} = ?`).join(', ')}, updated_at = ?
     WHERE id = ? AND user_id = ? RETURNING *`,
  ).bind(enc, ...SUB_COLUMNS.map(c => row[c] ?? null), now(), id, user.id).first<SubRow>()

  return toSubDto(env, updated!)
}

export async function deleteSubscription(req: Request, env: Env, params: Record<string, string>) {
  const user = await requireUser(req, env)
  const row = await getSubRow(env, user.id, parseId(params.id, '订阅 ID'))
  await env.DB.batch([
    env.DB.prepare('DELETE FROM subscription_records WHERE subscription_id = ? AND user_id = ?').bind(row.id, user.id),
    env.DB.prepare('DELETE FROM subscriptions WHERE id = ? AND user_id = ?').bind(row.id, user.id),
  ])
  return null
}

/** 一键确认本期续费/续保：生成新一期履约记录并推进主表周期 */
export async function renewSubscription(req: Request, env: Env, params: Record<string, string>) {
  const user = await requireUser(req, env)
  const sub = await getSubRow(env, user.id, parseId(params.id, '订阅 ID'))
  const body = await readJson(req)

  const recCount = await env.DB.prepare('SELECT COUNT(*) AS n FROM subscription_records WHERE subscription_id = ?').bind(sub.id).first<{ n: number }>()
  if ((recCount?.n ?? 0) >= MAX_RECORDS_PER_SUB)
    throw new ApiError(400, `单个项目最多保存 ${MAX_RECORDS_PER_SUB} 期续费记录`)

  const subSecret = await decryptSub(env, sub)
  const tzOffset = body.tzOffset !== undefined ? parseTz(body.tzOffset) : sub.tz_offset
  const localToday = todayAtTz(tzOffset)

  const periodStart = isValidYmd(body.periodStart) ? body.periodStart : sub.next_due_date
  const nextDueDate = isValidYmd(body.nextDueDate)
    ? body.nextDueDate
    : advanceCycle(periodStart, sub.cycle_unit, sub.cycle_count, sub.anchor_day)
  const periodEnd = isValidYmd(body.periodEnd)
    ? body.periodEnd
    : periodEndFromNextDue(periodStart, nextDueDate)
  const paidDate = isValidYmd(body.paidDate) ? body.paidDate : localToday
  const currency = body.currency !== undefined ? parseCurrency(body.currency) : sub.currency

  const recSecret = buildRecordSecret(body, subSecret.vendor)
  const rebatePending = body.rebatePending === true && recSecret.rebateCents > 0 ? 1 : 0
  const rebateRemindAt = rebatePending ? computeRebateRemindAt(paidDate, tzOffset) : 0

  // 同步更新主契约的服务商、预计价格、状态与下一次提醒；若转正后默认关闭首期特惠标记并清空比价沙盒
  subSecret.vendor = recSecret.vendor || subSecret.vendor
  subSecret.expectedGrossCents = recSecret.grossCents
  subSecret.expectedNetCents = recSecret.netCents
  if (body.insurerPhone !== undefined)
    subSecret.insurerPhone = str(body.insurerPhone, '报案电话', { max: 40 }).trim()
  if (body.isPromo !== undefined)
    subSecret.isPromo = body.isPromo === true
  else
    subSecret.isPromo = false
  if (body.clearQuotes !== false)
    subSecret.quotes = []

  const updatedSubDraft: SubRow = {
    ...sub,
    currency,
    status: 'active',
    current_start: periodStart,
    next_due_date: nextDueDate,
    tz_offset: tzOffset,
  }
  const nextRemindAt = computeRowNextRemind(updatedSubDraft)?.at ?? 0
  const t = now()

  const recInserted = await env.DB.prepare(
    `INSERT INTO subscription_records
     (subscription_id, user_id, period_start, period_end, paid_date, currency, rebate_pending, rebate_remind_at, data, created_at, updated_at)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?) RETURNING *`,
  ).bind(
    sub.id,
    user.id,
    periodStart,
    periodEnd,
    paidDate,
    currency,
    rebatePending,
    rebateRemindAt,
    await encryptJson(env.VAULT_KEY, user.id, recSecret),
    t,
    t,
  ).first<SubRecordRow>()

  const subUpdated = await env.DB.prepare(
    `UPDATE subscriptions
     SET data = ?, currency = ?, status = 'active', current_start = ?, next_due_date = ?, tz_offset = ?, next_remind_at = ?, updated_at = ?
     WHERE id = ? AND user_id = ? RETURNING *`,
  ).bind(
    await encryptJson(env.VAULT_KEY, user.id, subSecret),
    currency,
    periodStart,
    nextDueDate,
    tzOffset,
    nextRemindAt,
    t,
    sub.id,
    user.id,
  ).first<SubRow>()

  return {
    subscription: await toSubDto(env, subUpdated!),
    record: await toRecordDto(env, recInserted!),
  }
}

/** 补录过往历史账单（不强制覆盖当前 next_due_date，便于补录前几年车险生成波动曲线） */
export async function createRecord(req: Request, env: Env, params: Record<string, string>) {
  const user = await requireUser(req, env)
  const sub = await getSubRow(env, user.id, parseId(params.id, '订阅 ID'))
  const body = await readJson(req)

  const recCount = await env.DB.prepare('SELECT COUNT(*) AS n FROM subscription_records WHERE subscription_id = ?').bind(sub.id).first<{ n: number }>()
  if ((recCount?.n ?? 0) >= MAX_RECORDS_PER_SUB)
    throw new ApiError(400, `单个项目最多保存 ${MAX_RECORDS_PER_SUB} 期续费记录`)

  if (!isValidYmd(body.periodStart))
    throw new ApiError(400, '请选择账期生效起期')
  const periodStart = body.periodStart
  const defaultNext = advanceCycle(periodStart, sub.cycle_unit, sub.cycle_count, sub.anchor_day)
  const periodEnd = isValidYmd(body.periodEnd) ? body.periodEnd : periodEndFromNextDue(periodStart, defaultNext)
  if (periodEnd < periodStart)
    throw new ApiError(400, '终止止期不能早于生效起期')
  const paidDate = isValidYmd(body.paidDate) ? body.paidDate : periodStart
  const currency = body.currency !== undefined ? parseCurrency(body.currency) : sub.currency

  const subSecret = await decryptSub(env, sub)
  const recSecret = buildRecordSecret(body, subSecret.vendor)
  const rebatePending = body.rebatePending === true && recSecret.rebateCents > 0 ? 1 : 0
  const rebateRemindAt = rebatePending ? computeRebateRemindAt(paidDate, sub.tz_offset) : 0
  const t = now()

  const inserted = await env.DB.prepare(
    `INSERT INTO subscription_records
     (subscription_id, user_id, period_start, period_end, paid_date, currency, rebate_pending, rebate_remind_at, data, created_at, updated_at)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?) RETURNING *`,
  ).bind(
    sub.id,
    user.id,
    periodStart,
    periodEnd,
    paidDate,
    currency,
    rebatePending,
    rebateRemindAt,
    await encryptJson(env.VAULT_KEY, user.id, recSecret),
    t,
    t,
  ).first<SubRecordRow>()

  return toRecordDto(env, inserted!)
}

/** 修改历史账单、确认返现已到账、或更新附赠软权益打卡次数 */
export async function updateRecord(req: Request, env: Env, params: Record<string, string>) {
  const user = await requireUser(req, env)
  const rid = parseId(params.rid, '续费记录 ID')
  const old = await getRecordRow(env, user.id, rid)
  const body = await readJson(req)
  const oldSecret = await decryptSubRecord(env, old)

  const periodStart = body.periodStart !== undefined
    ? (isValidYmd(body.periodStart) ? body.periodStart : (() => { throw new ApiError(400, '生效起期格式不正确') })())
    : old.period_start
  const periodEnd = body.periodEnd !== undefined
    ? (isValidYmd(body.periodEnd) ? body.periodEnd : (() => { throw new ApiError(400, '终止止期格式不正确') })())
    : old.period_end
  if (periodEnd < periodStart)
    throw new ApiError(400, '终止止期不能早于生效起期')
  const paidDate = body.paidDate !== undefined
    ? (isValidYmd(body.paidDate) ? body.paidDate : (() => { throw new ApiError(400, '付款日期格式不正确') })())
    : old.paid_date
  const currency = body.currency !== undefined ? parseCurrency(body.currency) : old.currency

  const mergedInput: Record<string, unknown> = {
    vendor: body.vendor !== undefined ? body.vendor : oldSecret.vendor,
    grossCents: body.grossCents !== undefined ? body.grossCents : oldSecret.grossCents,
    discountCents: body.discountCents !== undefined ? body.discountCents : oldSecret.discountCents,
    rebateCents: body.rebateCents !== undefined ? body.rebateCents : oldSecret.rebateCents,
    netCents: body.netCents !== undefined
      ? body.netCents
      : (body.grossCents !== undefined || body.discountCents !== undefined || body.rebateCents !== undefined ? undefined : oldSecret.netCents),
    fxRateToCny: body.fxRateToCny !== undefined ? body.fxRateToCny : oldSecret.fxRateToCny,
    breakdown: body.breakdown !== undefined ? body.breakdown : oldSecret.breakdown,
    perks: body.perks !== undefined ? body.perks : oldSecret.perks,
    meta: body.meta !== undefined ? body.meta : oldSecret.meta,
    note: body.note !== undefined ? body.note : oldSecret.note,
  }
  const newSecret = buildRecordSecret(mergedInput, oldSecret.vendor)

  let rebatePending = old.rebate_pending
  let rebateRemindAt = old.rebate_remind_at
  if (body.rebatePending !== undefined) {
    rebatePending = body.rebatePending === true && newSecret.rebateCents > 0 ? 1 : 0
    rebateRemindAt = rebatePending ? (old.rebate_remind_at || computeRebateRemindAt(paidDate, -480)) : 0
  }
  else if (newSecret.rebateCents === 0) {
    rebatePending = 0
    rebateRemindAt = 0
  }

  const updated = await env.DB.prepare(
    `UPDATE subscription_records
     SET period_start = ?, period_end = ?, paid_date = ?, currency = ?, rebate_pending = ?, rebate_remind_at = ?, data = ?, updated_at = ?
     WHERE id = ? AND user_id = ? RETURNING *`,
  ).bind(
    periodStart,
    periodEnd,
    paidDate,
    currency,
    rebatePending,
    rebateRemindAt,
    await encryptJson(env.VAULT_KEY, user.id, newSecret),
    now(),
    rid,
    user.id,
  ).first<SubRecordRow>()

  return toRecordDto(env, updated!)
}

export async function deleteRecord(req: Request, env: Env, params: Record<string, string>) {
  const user = await requireUser(req, env)
  const row = await getRecordRow(env, user.id, parseId(params.rid, '续费记录 ID'))
  await env.DB.prepare('DELETE FROM subscription_records WHERE id = ? AND user_id = ?').bind(row.id, user.id).run()
  return null
}

/** 删除用户时级联清理 */
export async function deleteUserSubscriptions(env: Env, userId: number) {
  await env.DB.batch([
    env.DB.prepare('DELETE FROM subscription_records WHERE user_id = ?').bind(userId),
    env.DB.prepare('DELETE FROM subscriptions WHERE user_id = ?').bind(userId),
  ])
}
