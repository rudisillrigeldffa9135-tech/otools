/**
 * 订阅与续费核心算法（前端与 Cloudflare Worker 共用的纯函数）：
 * - 周期推算与月底锚定防漂移（1月31日 -> 2月28日 -> 3月31日）
 * - 定额自动续费幂等顺延补账
 * - 多币种本位币（CNY）折算与分（cents）整数运算
 * - 双轨看板统计：权责摊销（日均/月均/年均） vs 收付现金流（未来 12 个月预计支出 + 促销恢复原价预警）
 * - 单项目历年/历期价格波动分析（YoY/PoP 涨跌幅、史低/史高锚点、累计净投入与累计优惠返现）
 * - 提醒时刻计算（到期/提前询价窗口提醒 + 返现待到账追讨提醒）
 */
import { addDays, daysInMonth, diffDays, formatYmd, parseYmd } from '../datecalc/date'

export type PresetType = 'sub' | 'car_ins' | 'insurance' | 'cloud' | 'utility'
export type PricingMode = 'fixed' | 'variable'
export type RenewMode = 'auto' | 'manual'
export type CycleUnit = 'day' | 'week' | 'month' | 'year'
export type SubStatus = 'trial' | 'active' | 'paused' | 'archived'

export const PRESET_TYPES: PresetType[] = ['sub', 'car_ins', 'insurance', 'cloud', 'utility']
export const PRICING_MODES: PricingMode[] = ['fixed', 'variable']
export const RENEW_MODES: RenewMode[] = ['auto', 'manual']
export const CYCLE_UNITS: CycleUnit[] = ['day', 'week', 'month', 'year']
export const SUB_STATUSES: SubStatus[] = ['trial', 'active', 'paused', 'archived']
export const ALLOWED_REMIND_DAYS = [0, 1, 2, 3, 5, 7, 10, 14, 15, 20, 30, 45, 60, 90]

export interface BreakdownItem {
  key: 'compulsory' | 'tax' | 'commercial' | 'other'
  label: string
  amountCents: number
  detail?: string
}

export interface PerkItem {
  id: string
  label: string
  /** true: 硬通货已折算进 rebateCents | false: 软权益仅做日常次数核销 */
  deductNet: boolean
  valueCents?: number
  totalCount: number
  usedCount: number
}

export interface RecordDomainMeta {
  /** 上年出险次数 (0 / 1 / 2 / 3+) */
  claimCount?: number
  /** 商业险 NCD 无赔款优待系数，如 0.6 / 0.7 / 0.85 / 1.0 */
  ncdFactor?: number
  /** 保单号 */
  policyNo?: string
  /** 被保人（人身险） */
  insuredPerson?: string
  /** 当前缴费期次（如第 5 期） */
  termCurrent?: number
  /** 总缴费期次（如共 20 期） */
  termTotal?: number
  /** 当期是否为首购特惠 */
  isPromo?: boolean
}

export interface QuoteDraft {
  id: string
  vendor: string
  compulsoryCents: number
  taxCents: number
  commercialCents: number
  discountCents: number
  rebateCents: number
  netCents: number
  perksSummary: string
  coverageNote: string
  updatedAt: number
}

export interface SubSecret {
  title: string
  emoji: string
  vendor: string
  subjectTag: string
  expectedGrossCents: number
  expectedNetCents: number
  regularPriceCents?: number
  isPromo?: boolean
  paymentMethod?: string
  cancelUrl?: string
  insurerPhone?: string
  quotes?: QuoteDraft[]
  note: string
}

export interface SubRecordSecret {
  vendor: string
  grossCents: number
  discountCents: number
  rebateCents: number
  netCents: number
  fxRateToCny?: number
  breakdown?: BreakdownItem[]
  perks?: PerkItem[]
  meta?: RecordDomainMeta
  note: string
}

export interface SubCalcItem {
  id: number
  preset: PresetType
  pricingMode: PricingMode
  renewMode: RenewMode
  cycleUnit: CycleUnit
  cycleCount: number
  anchorDay: number
  currency: string
  status: SubStatus
  startDate: string
  currentStart: string
  nextDueDate: string
  remindDays: number[]
  remindTime: string
  tzOffset?: number
  title: string
  emoji: string
  vendor: string
  subjectTag: string
  expectedGrossCents: number
  expectedNetCents: number
  regularPriceCents?: number
  isPromo?: boolean
}

export interface SubCalcRecord {
  id: number
  subscriptionId: number
  periodStart: string
  periodEnd: string
  paidDate: string
  currency: string
  rebatePending: boolean
  vendor: string
  grossCents: number
  discountCents: number
  rebateCents: number
  netCents: number
  fxRateToCny?: number
  breakdown?: BreakdownItem[]
  perks?: PerkItem[]
  meta?: RecordDomainMeta
  note: string
}

/* ---------------- 金额与汇率辅助 ---------------- */

export const CURRENCY_SYMBOL: Record<string, string> = {
  CNY: '¥',
  USD: '$',
  EUR: '€',
  JPY: '¥',
  HKD: 'HK$',
  GBP: '£',
  TWD: 'NT$',
  SGD: 'S$',
  CAD: 'CA$',
  AUD: 'A$',
  KRW: '₩',
  TRY: '₺',
}

export function currencySymbol(code: string) {
  return CURRENCY_SYMBOL[code] || `${code} `
}

/** 元字符串/数字 → 整数分（四舍五入，非负） */
export function yuanToCents(val: string | number | undefined | null): number {
  if (val === undefined || val === null || val === '')
    return 0
  const cleaned = typeof val === 'string' ? val.replace(/,/g, '').trim() : String(val)
  const num = Number(cleaned)
  if (!Number.isFinite(num) || num < 0)
    return 0
  return Math.round(num * 100)
}

/** 整数分 → 元数字 */
export function centsToYuan(cents: number): number {
  return Math.round(cents) / 100
}

/** 格式化分值为可读金额（默认自动省略整数末尾 .00，showDecimals=true 固定两位小数） */
export function formatCents(cents: number, currency = 'CNY', showDecimals = false): string {
  const sign = cents < 0 ? '-' : ''
  const abs = Math.abs(Math.round(cents)) / 100
  const hasFraction = Math.abs(Math.round(cents)) % 100 !== 0
  const formatted = abs.toLocaleString('en-US', {
    minimumFractionDigits: showDecimals || hasFraction ? 2 : 0,
    maximumFractionDigits: 2,
  })
  return `${sign}${currencySymbol(currency)}${formatted}`
}

/**
 * 将原币种分值折算为 CNY 分值：
 * 1. CNY 直接返回
 * 2. 若提供了历史锁定的 fxRateToCny（1 单位外币 = X CNY），优先使用
 * 3. 否则使用以 USD 为基准的实时 rates 表（rates.CNY / rates[currency]）
 * 4. 兜底静态近似汇率，确保离线时统计不崩盘
 */
const FALLBACK_TO_CNY: Record<string, number> = {
  CNY: 1,
  USD: 7.2,
  HKD: 0.92,
  EUR: 7.8,
  GBP: 9.1,
  JPY: 0.048,
  SGD: 5.35,
  CAD: 5.2,
  AUD: 4.7,
  TWD: 0.225,
  KRW: 0.0052,
  TRY: 0.21,
}

export function getRateToCny(currency: string, usdRates?: Record<string, number>): number {
  const code = (currency || 'CNY').toUpperCase()
  if (code === 'CNY')
    return 1
  if (usdRates && usdRates.CNY && usdRates[code]) {
    return usdRates.CNY / usdRates[code]
  }
  return FALLBACK_TO_CNY[code] ?? 1
}

export function toCnyCents(
  cents: number,
  currency: string,
  usdRates?: Record<string, number>,
  lockedRateToCny?: number,
): number {
  if (!cents)
    return 0
  const code = (currency || 'CNY').toUpperCase()
  if (code === 'CNY')
    return Math.round(cents)
  const rate = lockedRateToCny && lockedRateToCny > 0 ? lockedRateToCny : getRateToCny(code, usdRates)
  return Math.round(cents * rate)
}

/* ---------------- 日期与周期引擎 ---------------- */

export function isValidYmd(s: unknown): s is string {
  if (typeof s !== 'string')
    return false
  try {
    parseYmd(s)
    return true
  }
  catch {
    return false
  }
}

/** 按给定 tzOffset（Date.getTimezoneOffset()，东八区为 -480）获取当前 YYYY-MM-DD */
export function todayAtTz(tzOffset = -480, nowMs = Date.now()): string {
  const localMs = nowMs - tzOffset * 60_000
  const d = new Date(localMs)
  return formatYmd({ y: d.getUTCFullYear(), m: d.getUTCMonth() + 1, d: d.getUTCDate() })
}

/**
 * 按周期推进日期，支持 anchorDay 防月底漂移：
 * 例：start = 2026-01-31, anchorDay = 31:
 *   +1 month -> 2026-02-28
 *   从 2026-02-28 再 +1 month (anchorDay = 31) -> 2026-03-31
 */
export function advanceCycle(
  baseDate: string,
  unit: CycleUnit,
  count: number,
  anchorDay?: number,
): string {
  const step = Math.max(1, Math.floor(count))
  if (unit === 'day')
    return addDays(baseDate, step)
  if (unit === 'week')
    return addDays(baseDate, step * 7)

  const { y, m, d } = parseYmd(baseDate)
  const targetAnchor = anchorDay && anchorDay >= 1 && anchorDay <= 31 ? anchorDay : d
  const addM = unit === 'year' ? step * 12 : step
  const totalMonths = y * 12 + (m - 1) + addM
  const ny = Math.floor(totalMonths / 12)
  const nm = (totalMonths % 12 + 12) % 12 + 1
  return formatYmd({
    y: ny,
    m: nm,
    d: Math.min(targetAnchor, daysInMonth(ny, nm)),
  })
}

/** 给定本期起期与下一续费日，返回含尾日的本期止期（nextDueDate - 1 天） */
export function periodEndFromNextDue(currentStart: string, nextDueDate: string): string {
  const end = addDays(nextDueDate, -1)
  return end < currentStart ? currentStart : end
}

/** 区间覆盖天数（含首尾，最小为 1） */
export function coverageDays(periodStart: string, periodEnd: string): number {
  return Math.max(1, diffDays(periodStart, periodEnd) + 1)
}

/** 周期可读文案：如 "每月"、"每年"、"每 3 个月"、"每 2 年" */
export function formatCycleLabel(unit: CycleUnit, count = 1): string {
  const unitMap: Record<CycleUnit, [string, string]> = {
    day: ['每天', '天'],
    week: ['每周', '周'],
    month: ['每月', '个月'],
    year: ['每年', '年'],
  }
  const [single, plural] = unitMap[unit] || ['每月', '个月']
  return count === 1 ? single : `每 ${count} ${plural}`
}

export interface DueSummary {
  /** 距离 nextDueDate 的天数（负数表示已过期未确认，0 表示今天） */
  daysLeft: number
  /** active: 正常 | window: 进入询价/临期提醒窗 | today: 今日到期 | overdue: 已逾期需确认 | paused | archived */
  state: 'active' | 'window' | 'today' | 'overdue' | 'paused' | 'archived'
  /** 是否需要用户手动确认本期续费（浮动或手动项目已到/临近续费日） */
  needsConfirm: boolean
  label: string
}

export function summarizeDue(item: Pick<SubCalcItem, 'status' | 'pricingMode' | 'renewMode' | 'preset' | 'nextDueDate' | 'remindDays'>, todayYmd: string): DueSummary {
  if (item.status === 'archived') {
    return { daysLeft: 0, state: 'archived', needsConfirm: false, label: '已归档' }
  }
  if (item.status === 'paused') {
    return { daysLeft: 0, state: 'paused', needsConfirm: false, label: '已暂停' }
  }
  const daysLeft = diffDays(todayYmd, item.nextDueDate)
  const maxWindow = Math.max(
    item.preset === 'car_ins' ? 30 : 7,
    ...(item.remindDays?.length ? item.remindDays : [7]),
  )
  const manualOrVariable = item.pricingMode === 'variable' || item.renewMode === 'manual' || item.status === 'trial'

  if (daysLeft < 0) {
    return {
      daysLeft,
      state: 'overdue',
      needsConfirm: true,
      label: `逾期 ${Math.abs(daysLeft)} 天待确认`,
    }
  }
  if (daysLeft === 0) {
    return {
      daysLeft: 0,
      state: 'today',
      needsConfirm: manualOrVariable,
      label: item.status === 'trial' ? '今日试用截止' : (manualOrVariable ? '今日到期需续费' : '今日自动续费'),
    }
  }
  if (daysLeft <= maxWindow) {
    return {
      daysLeft,
      state: 'window',
      needsConfirm: manualOrVariable && daysLeft <= (item.preset === 'car_ins' ? 30 : 7),
      label: `${daysLeft} 天后${item.preset === 'car_ins' ? '到期' : (item.renewMode === 'auto' ? '扣费' : '到期')}`,
    }
  }
  return {
    daysLeft,
    state: 'active',
    needsConfirm: false,
    label: `${daysLeft} 天后`,
  }
}

/* ---------------- 定额自动续费补账推演 ---------------- */

export interface AutoRenewalStep {
  periodStart: string
  periodEnd: string
  paidDate: string
}

export interface AutoRenewalPlan {
  recordsToInsert: AutoRenewalStep[]
  newCurrentStart: string
  newNextDueDate: string
}

/**
 * 若项目处于 active + fixed + auto，且 nextDueDate <= todayYmd，
 * 推算需要自动生成的账期记录并推进 currentStart / nextDueDate（最多补齐 maxCycles 期）。
 */
export function planAutoRenewals(
  item: Pick<SubCalcItem, 'status' | 'pricingMode' | 'renewMode' | 'cycleUnit' | 'cycleCount' | 'anchorDay' | 'currentStart' | 'nextDueDate'>,
  existingPeriodStarts: Set<string>,
  todayYmd: string,
  maxCycles = 24,
): AutoRenewalPlan | null {
  if (item.status !== 'active' || item.pricingMode !== 'fixed' || item.renewMode !== 'auto')
    return null
  if (item.nextDueDate > todayYmd)
    return null

  const recordsToInsert: AutoRenewalStep[] = []
  let curStart = item.currentStart
  let curDue = item.nextDueDate
  let guard = 0

  while (curDue <= todayYmd && guard < maxCycles) {
    // 推进前先把已结束或刚开启的周期落账：以 curDue 作为新一期扣款起点，顺延一周期
    const nextDue = advanceCycle(curDue, item.cycleUnit, item.cycleCount, item.anchorDay)
    const pStart = curDue
    const pEnd = periodEndFromNextDue(pStart, nextDue)
    if (!existingPeriodStarts.has(pStart)) {
      recordsToInsert.push({
        periodStart: pStart,
        periodEnd: pEnd,
        paidDate: pStart,
      })
      existingPeriodStarts.add(pStart)
    }
    curStart = pStart
    curDue = nextDue
    guard++
  }

  return {
    recordsToInsert,
    newCurrentStart: curStart,
    newNextDueDate: curDue,
  }
}

/* ---------------- 提醒时刻计算（UTC 秒） ---------------- */

/** 将本地日期 YYYY-MM-DD + HH:mm + tzOffset 转为 UTC 秒 */
export function localDateTimeToUtcSec(ymdStr: string, timeStr = '09:00', tzOffset = -480): number {
  const { y, m, d } = parseYmd(ymdStr)
  const match = /^([01]\d|2[0-3]):([0-5]\d)$/.exec(timeStr || '09:00')
  const hh = match ? Number(match[1]) : 9
  const mm = match ? Number(match[2]) : 0
  return Math.floor(Date.UTC(y, m - 1, d, hh, mm) / 1000) + tzOffset * 60
}

export interface NextSubRemind {
  /** UTC 秒 */
  at: number
  /** 对应的续费日期 YYYY-MM-DD */
  dueDate: string
  /** 提前天数 */
  daysBefore: number
}

/**
 * 计算项目的下一次提醒时间（仅对 active / trial 项目生效）：
 * 在当前 nextDueDate（以及若为自动续费时的下一周期）对应的各个 remindDays 时刻中，
 * 取严格大于 nowMs 的最早时刻。
 */
export function computeNextSubRemind(
  item: Pick<SubCalcItem, 'status' | 'renewMode' | 'cycleUnit' | 'cycleCount' | 'anchorDay' | 'nextDueDate' | 'remindDays' | 'remindTime' | 'tzOffset'>,
  nowMs = Date.now(),
): NextSubRemind | null {
  if (item.status !== 'active' && item.status !== 'trial')
    return null
  const days = [...new Set((item.remindDays || []).filter(d => Number.isInteger(d) && d >= 0 && d <= 90))].sort((a, b) => b - a)
  if (!days.length)
    return null

  const nowSec = Math.floor(nowMs / 1000)
  const candidates: NextSubRemind[] = []
  const dueDates = [item.nextDueDate]
  if (item.status === 'active' && item.renewMode === 'auto') {
    dueDates.push(advanceCycle(item.nextDueDate, item.cycleUnit, item.cycleCount, item.anchorDay))
  }

  for (const due of dueDates) {
    for (const db of days) {
      const triggerYmd = addDays(due, -db)
      const at = localDateTimeToUtcSec(triggerYmd, item.remindTime || '09:00', item.tzOffset)
      if (at > nowSec) {
        candidates.push({ at, dueDate: due, daysBefore: db })
      }
    }
  }
  if (!candidates.length)
    return null
  candidates.sort((a, b) => a.at - b.at)
  return candidates[0]
}

/** 计算返现待到账的提醒时间：默认付款日 +7 天上午 09:00；若已过则取当前时间 +24 小时 */
export function computeRebateRemindAt(paidDate: string, tzOffset = -480, nowMs = Date.now(), delayDays = 7): number {
  const targetYmd = addDays(paidDate, delayDays)
  const targetSec = localDateTimeToUtcSec(targetYmd, '09:00', tzOffset)
  const nowSec = Math.floor(nowMs / 1000)
  return targetSec > nowSec ? targetSec : nowSec + 86400
}

/* ---------------- 双轨看板统计（摊销负担 vs 未来 12 月现金流） ---------------- */

export interface ShareBucket {
  key: string
  label: string
  dailyCnyCents: number
  yearlyCnyCents: number
  ratio: number
  count: number
}

export interface MonthlyCashflowBar {
  /** 'YYYY-MM' */
  month: string
  /** 显示标签，如 '12月' 或 '27/01' */
  shortLabel: string
  totalCnyCents: number
  items: { id: number, title: string, date: string, cnyCents: number, isSpikePromoReset: boolean }[]
}

export interface DashboardSummary {
  activeCount: number
  trialCount: number
  dueSoonCount: number
  pendingConfirmCount: number
  /** 权责摊销：日均总成本（CNY 分） */
  dailyAmortizedCents: number
  /** 权责摊销：月等效总成本（CNY 分，× 30.4375） */
  monthlyAmortizedCents: number
  /** 权责摊销：年等效总成本（CNY 分，× 365） */
  yearlyAmortizedCents: number
  /** 近 30 天内预计实付现金流总额（CNY 分） */
  next30DaysCashCents: number
  /** 待到账返现总额（CNY 分）及笔数 */
  pendingRebateCents: number
  pendingRebateCount: number
  /** 按场景预设分类占比 */
  byPreset: ShareBucket[]
  /** 按归属标的标签占比 */
  bySubject: ShareBucket[]
  /** 未来 12 个自然月预计现金流排期 */
  cashflow12m: MonthlyCashflowBar[]
}

/** 单项在当前周期内的日均净成本（CNY 分，保留浮点供汇总后再取整） */
export function itemDailyCnyCents(item: SubCalcItem, usdRates?: Record<string, number>): number {
  if (item.status !== 'active')
    return 0
  const netCny = toCnyCents(item.expectedNetCents, item.currency, usdRates)
  const end = periodEndFromNextDue(item.currentStart, item.nextDueDate)
  const days = coverageDays(item.currentStart, end)
  return netCny / days
}

export function summarizeDashboard(
  items: SubCalcItem[],
  records: SubCalcRecord[],
  todayYmd: string,
  presetNames: Record<PresetType, string>,
  usdRates?: Record<string, number>,
): DashboardSummary {
  let activeCount = 0
  let trialCount = 0
  let dueSoonCount = 0
  let pendingConfirmCount = 0
  let dailySum = 0

  const presetMap = new Map<PresetType, { daily: number, count: number }>()
  const subjectMap = new Map<string, { daily: number, count: number }>()

  for (const item of items) {
    if (item.status === 'active')
      activeCount++
    if (item.status === 'trial')
      trialCount++

    const due = summarizeDue(item, todayYmd)
    if (due.state === 'window' || due.state === 'today' || due.state === 'overdue')
      dueSoonCount++
    if (due.needsConfirm)
      pendingConfirmCount++

    if (item.status === 'active') {
      const d = itemDailyCnyCents(item, usdRates)
      dailySum += d

      const p = presetMap.get(item.preset) ?? { daily: 0, count: 0 }
      p.daily += d
      p.count += 1
      presetMap.set(item.preset, p)

      const tag = item.subjectTag?.trim() || '未分组'
      const s = subjectMap.get(tag) ?? { daily: 0, count: 0 }
      s.daily += d
      s.count += 1
      subjectMap.set(tag, s)
    }
  }

  const byPreset: ShareBucket[] = [...presetMap.entries()]
    .map(([key, v]) => ({
      key,
      label: presetNames[key] || key,
      dailyCnyCents: Math.round(v.daily),
      yearlyCnyCents: Math.round(v.daily * 365),
      ratio: dailySum > 0 ? v.daily / dailySum : 0,
      count: v.count,
    }))
    .sort((a, b) => b.dailyCnyCents - a.dailyCnyCents)

  const bySubject: ShareBucket[] = [...subjectMap.entries()]
    .map(([key, v]) => ({
      key,
      label: key,
      dailyCnyCents: Math.round(v.daily),
      yearlyCnyCents: Math.round(v.daily * 365),
      ratio: dailySum > 0 ? v.daily / dailySum : 0,
      count: v.count,
    }))
    .sort((a, b) => b.dailyCnyCents - a.dailyCnyCents)

  // 待到账返现统计
  let pendingRebateCents = 0
  let pendingRebateCount = 0
  for (const r of records) {
    if (r.rebatePending && r.rebateCents > 0) {
      pendingRebateCount++
      pendingRebateCents += toCnyCents(r.rebateCents, r.currency, usdRates, r.fxRateToCny)
    }
  }

  // 未来 12 个自然月现金流排期 & 近 30 天待付总额
  const { y: curY, m: curM } = parseYmd(todayYmd)
  const months: MonthlyCashflowBar[] = []
  const monthIndex = new Map<string, MonthlyCashflowBar>()
  for (let i = 0; i < 12; i++) {
    const totalM = curY * 12 + (curM - 1) + i
    const my = Math.floor(totalM / 12)
    const mm = (totalM % 12) + 1
    const key = `${String(my).padStart(4, '0')}-${String(mm).padStart(2, '0')}`
    const shortLabel = my === curY ? `${mm}月` : `${String(my).slice(2)}/${String(mm).padStart(2, '0')}`
    const bar: MonthlyCashflowBar = { month: key, shortLabel, totalCnyCents: 0, items: [] }
    months.push(bar)
    monthIndex.set(key, bar)
  }
  const lastMonthEnd = `${months[11].month}-${String(daysInMonth(Number(months[11].month.slice(0, 4)), Number(months[11].month.slice(5, 7)))).padStart(2, '0')}`
  const day30End = addDays(todayYmd, 30)
  let next30DaysCashCents = 0

  for (const item of items) {
    if (item.status !== 'active' && item.status !== 'trial')
      continue
    let occDate = item.nextDueDate
    // 已逾期未确认的项目归入当月待付
    if (occDate < todayYmd)
      occDate = todayYmd

    let occIdx = 0
    let safety = 0
    while (occDate <= lastMonthEnd && safety < 400) {
      const isSpikePromoReset = !!(item.isPromo && item.regularPriceCents && item.regularPriceCents > item.expectedNetCents)
      const rawCents = isSpikePromoReset ? item.regularPriceCents! : item.expectedNetCents
      const cnyCents = toCnyCents(rawCents, item.currency, usdRates)

      if (occDate >= todayYmd && occDate <= day30End) {
        next30DaysCashCents += cnyCents
      }

      const mKey = occDate.slice(0, 7)
      const bar = monthIndex.get(mKey)
      if (bar) {
        bar.totalCnyCents += cnyCents
        bar.items.push({
          id: item.id,
          title: item.title,
          date: occDate,
          cnyCents,
          isSpikePromoReset,
        })
      }

      occDate = advanceCycle(
        occIdx === 0 && item.nextDueDate < todayYmd ? todayYmd : occDate,
        item.cycleUnit,
        item.cycleCount,
        item.anchorDay,
      )
      occIdx++
      safety++
    }
  }

  return {
    activeCount,
    trialCount,
    dueSoonCount,
    pendingConfirmCount,
    dailyAmortizedCents: Math.round(dailySum),
    monthlyAmortizedCents: Math.round(dailySum * 30.4375),
    yearlyAmortizedCents: Math.round(dailySum * 365),
    next30DaysCashCents,
    pendingRebateCents,
    pendingRebateCount,
    byPreset,
    bySubject,
    cashflow12m: months,
  }
}

/* ---------------- 单项目历年/历期价格波动分析 ---------------- */

export interface PriceTrendPoint {
  record: SubCalcRecord
  /** 图表横轴简写，如 '2024' 或 '26/05' */
  periodLabel: string
  /** 服务商简称 */
  vendorShort: string
  grossCents: number
  netCents: number
  savedCents: number
  /** 相比上一期净支出的差额（分），首期为 null */
  deltaNetCents: number | null
  /** 相比上一期净支出的涨跌幅百分比（如 -12.5 表示降 12.5%），首期或上期为0时为 null */
  deltaNetPct: number | null
}

export interface PriceHistoryAnalysis {
  points: PriceTrendPoint[]
  count: number
  maxGrossOrNetCents: number
  /** 最新一期相比上一期的涨跌 */
  latestDeltaNetCents: number | null
  latestDeltaNetPct: number | null
  /** 历史最低净价记录（排除 0 元报停/免费试用记录，若全为 0 则取首条） */
  lowestPoint: PriceTrendPoint | null
  highestPoint: PriceTrendPoint | null
  /** 历史累计净支出（按记录原币种汇总） */
  lifetimeNetCents: number
  /** 历史累计通过优惠+返点省下的金额 */
  lifetimeSavedCents: number
  /** 历史累计覆盖总天数 */
  lifetimeDays: number
}

export function analyzePriceHistory(records: SubCalcRecord[], cycleUnit: CycleUnit = 'year'): PriceHistoryAnalysis {
  const sorted = [...records].sort((a, b) => a.periodStart.localeCompare(b.periodStart) || a.id - b.id)
  let maxVal = 1
  let lifetimeNetCents = 0
  let lifetimeSavedCents = 0
  let lifetimeDays = 0

  const points: PriceTrendPoint[] = sorted.map((rec, idx) => {
    const prev = idx > 0 ? sorted[idx - 1] : null
    const savedCents = Math.max(0, rec.discountCents + rec.rebateCents)
    const deltaNetCents = prev ? rec.netCents - prev.netCents : null
    const deltaNetPct = prev && prev.netCents > 0
      ? Number((((rec.netCents - prev.netCents) / prev.netCents) * 100).toFixed(1))
      : null

    maxVal = Math.max(maxVal, rec.grossCents, rec.netCents)
    lifetimeNetCents += rec.netCents
    lifetimeSavedCents += savedCents
    lifetimeDays += coverageDays(rec.periodStart, rec.periodEnd)

    const periodLabel = cycleUnit === 'year'
      ? rec.periodStart.slice(0, 4)
      : `${rec.periodStart.slice(2, 4)}/${rec.periodStart.slice(5, 7)}`
    const vendorShort = (rec.vendor || '').replace(/(财险|车险|财产保险|保险|股份有限公司|有限公司)$/g, '').slice(0, 4)

    return {
      record: rec,
      periodLabel,
      vendorShort,
      grossCents: rec.grossCents,
      netCents: rec.netCents,
      savedCents,
      deltaNetCents,
      deltaNetPct,
    }
  })

  const nonZeroPoints = points.filter(p => p.netCents > 0)
  const pool = nonZeroPoints.length ? nonZeroPoints : points
  let lowestPoint: PriceTrendPoint | null = null
  let highestPoint: PriceTrendPoint | null = null
  for (const p of pool) {
    if (!lowestPoint || p.netCents < lowestPoint.netCents)
      lowestPoint = p
    if (!highestPoint || p.netCents > highestPoint.netCents)
      highestPoint = p
  }

  const latest = points.length ? points[points.length - 1] : null
  return {
    points,
    count: points.length,
    maxGrossOrNetCents: maxVal,
    latestDeltaNetCents: latest?.deltaNetCents ?? null,
    latestDeltaNetPct: latest?.deltaNetPct ?? null,
    lowestPoint,
    highestPoint,
    lifetimeNetCents,
    lifetimeSavedCents,
    lifetimeDays,
  }
}
