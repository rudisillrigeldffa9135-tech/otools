import type { SubCalcItem, SubCalcRecord } from './calc'
import {
  advanceCycle,
  analyzePriceHistory,
  computeNextSubRemind,
  computeRebateRemindAt,
  coverageDays,
  formatCents,
  localDateTimeToUtcSec,
  periodEndFromNextDue,
  planAutoRenewals,
  summarizeDashboard,
  summarizeDue,
  toCnyCents,
  yuanToCents,
} from './calc'
import { PRESET_NAME_MAP } from './presets'

function mockSub(overrides: Partial<SubCalcItem> = {}): SubCalcItem {
  return {
    id: 1,
    preset: 'sub',
    pricingMode: 'fixed',
    renewMode: 'auto',
    cycleUnit: 'month',
    cycleCount: 1,
    anchorDay: 15,
    currency: 'CNY',
    status: 'active',
    startDate: '2026-01-15',
    currentStart: '2026-11-15',
    nextDueDate: '2026-12-15',
    remindDays: [7, 1],
    remindTime: '09:00',
    tzOffset: -480,
    title: 'iCloud+ 200GB',
    emoji: '☁️',
    vendor: 'Apple',
    subjectTag: '📱 个人数字',
    expectedGrossCents: 2100,
    expectedNetCents: 2100,
    ...overrides,
  }
}

describe('订阅与续费核心算法 calc.ts', () => {
  it('元与分转换及格式化无浮点误差', () => {
    expect(yuanToCents('19.9')).toBe(1990)
    expect(yuanToCents('3,420.55')).toBe(342055)
    expect(yuanToCents(0.1 + 0.2)).toBe(30)
    expect(formatCents(2100, 'CNY')).toBe('¥21')
    expect(formatCents(342050, 'CNY')).toBe('¥3,420.50')
    expect(formatCents(2000, 'USD', true)).toBe('$20.00')
  })

  it('月底锚定防漂移：1月31日按月续费在2月取月末，3月回归31日', () => {
    const d1 = advanceCycle('2026-01-31', 'month', 1, 31)
    expect(d1).toBe('2026-02-28')
    const d2 = advanceCycle(d1, 'month', 1, 31)
    expect(d2).toBe('2026-03-31')
    const d3 = advanceCycle(d2, 'month', 1, 31)
    expect(d3).toBe('2026-04-30')

    // 闰年 2 月 29 日按年续费到平年取 2 月 28 日，再到闰年回归 2 月 29 日
    const y1 = advanceCycle('2024-02-29', 'year', 1, 29)
    expect(y1).toBe('2025-02-28')
    const y4 = advanceCycle('2027-02-28', 'year', 1, 29)
    expect(y4).toBe('2028-02-29')
  })

  it('起止期计算首尾无缝衔接且不重复计算边界日', () => {
    const end = periodEndFromNextDue('2026-12-15', '2027-12-15')
    expect(end).toBe('2027-12-14')
    expect(coverageDays('2026-12-15', end)).toBe(365)
  })

  it('定额自动续费幂等补账推进，浮动项目绝不静默补账', () => {
    const fixedItem = mockSub({
      anchorDay: 31,
      currentStart: '2026-01-31',
      nextDueDate: '2026-02-28',
    })
    const existing = new Set<string>(['2026-01-31'])
    const plan = planAutoRenewals(fixedItem, existing, '2026-04-05')
    expect(plan).not.toBeNull()
    expect(plan!.recordsToInsert).toEqual([
      { periodStart: '2026-02-28', periodEnd: '2026-03-30', paidDate: '2026-02-28' },
      { periodStart: '2026-03-31', periodEnd: '2026-04-29', paidDate: '2026-03-31' },
    ])
    expect(plan!.newCurrentStart).toBe('2026-03-31')
    expect(plan!.newNextDueDate).toBe('2026-04-30')

    // 车险（variable / manual）即使逾期也不自动生成账单
    const carIns = mockSub({
      preset: 'car_ins',
      pricingMode: 'variable',
      renewMode: 'manual',
      nextDueDate: '2026-03-01',
    })
    expect(planAutoRenewals(carIns, new Set(), '2026-04-05')).toBeNull()
    const due = summarizeDue(carIns, '2026-04-05')
    expect(due.state).toBe('overdue')
    expect(due.needsConfirm).toBe(true)
  })

  it('多币种折算：实时汇率与历史锁定汇率互不干扰', () => {
    const usdRates = { USD: 1, CNY: 7.25, HKD: 7.8 }
    // $20 按实时 7.25 = ¥145.00
    expect(toCnyCents(2000, 'USD', usdRates)).toBe(14500)
    // 历史账单锁定汇率为 7.00 时，不受今日 7.25 影响
    expect(toCnyCents(2000, 'USD', usdRates, 7.0)).toBe(14000)
  })

  it('双轨看板统计：摊销负担 vs 首年特惠恢复原价现金流预警 + 待返现统计', () => {
    const usdRates = { USD: 1, CNY: 7.2 }
    const items: SubCalcItem[] = [
      // 车险：净保费 ¥3,650 / 365 天 = 日均 ¥10.00 (1000 分)
      mockSub({
        id: 1,
        preset: 'car_ins',
        pricingMode: 'variable',
        renewMode: 'manual',
        cycleUnit: 'year',
        currentStart: '2026-01-01',
        nextDueDate: '2027-01-01',
        expectedGrossCents: 420000,
        expectedNetCents: 365000,
        subjectTag: '🚗 Model Y',
      }),
      // 云服务器：首年 ¥68，次年恢复原价 ¥680（12月10日续费）
      mockSub({
        id: 2,
        preset: 'cloud',
        pricingMode: 'variable',
        renewMode: 'manual',
        cycleUnit: 'year',
        currentStart: '2025-12-10',
        nextDueDate: '2026-12-10',
        expectedGrossCents: 6800,
        expectedNetCents: 6800,
        regularPriceCents: 68000,
        isPromo: true,
        subjectTag: '💻 个人基建',
      }),
    ]
    const records: SubCalcRecord[] = [
      {
        id: 10,
        subscriptionId: 1,
        periodStart: '2026-01-01',
        periodEnd: '2026-12-31',
        paidDate: '2025-12-20',
        currency: 'CNY',
        rebatePending: true,
        vendor: '平安车险',
        grossCents: 420000,
        discountCents: 10000,
        rebateCents: 45000,
        netCents: 365000,
        note: '',
      },
    ]

    const dash = summarizeDashboard(items, records, '2026-11-27', PRESET_NAME_MAP, usdRates)
    expect(dash.activeCount).toBe(2)
    // 日均 = 1000 + (6800 / 365 ≈ 18.63) ≈ 1019 分
    expect(dash.dailyAmortizedCents).toBe(1019)
    // 待到账返现 ¥450
    expect(dash.pendingRebateCount).toBe(1)
    expect(dash.pendingRebateCents).toBe(45000)
    // 12月现金流应按恢复原价 ¥680 计算云服务器！且在近 30 天内（11-27 ~ 12-27）
    expect(dash.next30DaysCashCents).toBe(68000)
    const decBar = dash.cashflow12m.find(m => m.month === '2026-12')
    expect(decBar?.totalCnyCents).toBe(68000)
    expect(decBar?.items[0].isSpikePromoReset).toBe(true)
  })

  it('车险历年价格波动分析：YoY 涨跌幅、史低底牌与累计优惠省钱统计', () => {
    const records: SubCalcRecord[] = [
      {
        id: 1,
        subscriptionId: 9,
        periodStart: '2024-06-01',
        periodEnd: '2025-05-31',
        paidDate: '2024-05-15',
        currency: 'CNY',
        rebatePending: false,
        vendor: '人保车险',
        grossCents: 480000,
        discountCents: 20000,
        rebateCents: 60000,
        netCents: 400000,
        note: '首年',
      },
      {
        id: 2,
        subscriptionId: 9,
        periodStart: '2025-06-01',
        periodEnd: '2026-05-31',
        paidDate: '2025-05-18',
        currency: 'CNY',
        rebatePending: false,
        vendor: '平安车险',
        grossCents: 380000,
        discountCents: 10000,
        rebateCents: 50000,
        netCents: 320000,
        note: '未出险 NCD 0.85',
      },
      {
        id: 3,
        subscriptionId: 9,
        periodStart: '2026-06-01',
        periodEnd: '2027-05-31',
        paidDate: '2026-05-20',
        currency: 'CNY',
        rebatePending: false,
        vendor: '太平洋车险',
        grossCents: 410000,
        discountCents: 0,
        rebateCents: 58000,
        netCents: 352000,
        note: '出险1次 NCD 1.0',
      },
    ]

    const res = analyzePriceHistory(records, 'year')
    expect(res.count).toBe(3)
    expect(res.points[1].deltaNetCents).toBe(-80000)
    expect(res.points[1].deltaNetPct).toBe(-20)
    // 2026 相比 2025：3520 vs 3200 -> +320 (+10%)
    expect(res.latestDeltaNetCents).toBe(32000)
    expect(res.latestDeltaNetPct).toBe(10)
    // 史低为 2025 年平安 ¥3,200
    expect(res.lowestPoint?.periodLabel).toBe('2025')
    expect(res.lowestPoint?.vendorShort).toBe('平安')
    expect(res.lowestPoint?.netCents).toBe(320000)
    // 累计净投入 = 4000 + 3200 + 3520 = ¥10,720；累计省下 = 800 + 600 + 580 = ¥1,980
    expect(res.lifetimeNetCents).toBe(1072000)
    expect(res.lifetimeSavedCents).toBe(198000)
  })

  it('提醒时刻计算：按用户时区精确生成提前 30 天与 7 天提醒时间戳', () => {
    const car = mockSub({
      preset: 'car_ins',
      renewMode: 'manual',
      nextDueDate: '2026-12-30',
      remindDays: [30, 7, 1],
      remindTime: '09:30',
      tzOffset: -480,
    })
    // 当前时间：2026-11-27 10:00 (东八区)
    const nowSec = localDateTimeToUtcSec('2026-11-27', '10:00', -480)
    const next = computeNextSubRemind(car, nowSec * 1000)
    expect(next).not.toBeNull()
    expect(next!.daysBefore).toBe(30)
    expect(next!.dueDate).toBe('2026-12-30')
    expect(next!.at).toBe(localDateTimeToUtcSec('2026-11-30', '09:30', -480))

    // 返现追讨提醒默认付款后 7 天 09:00
    const rebateAt = computeRebateRemindAt('2026-11-27', -480, nowSec * 1000, 7)
    expect(rebateAt).toBe(localDateTimeToUtcSec('2026-12-04', '09:00', -480))
  })
})
