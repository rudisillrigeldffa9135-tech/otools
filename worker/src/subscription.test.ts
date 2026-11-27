// @vitest-environment node
import type { Env } from './lib'
import type { SubRecordRow, SubRow } from './subscription'
import { localDateTimeToUtcSec } from '../../src/pages-tools/sub/calc'
import { buildCalendar } from './calendar'
import { encryptJson, toBase64 } from './crypto'
import { computeRowNextRemind, toRecordDto, toSubDto } from './subscription'

const TEST_VAULT_KEY = toBase64(new Uint8Array(32).fill(7))
const mockEnv = { VAULT_KEY: TEST_VAULT_KEY } as Env

describe('worker subscription encryption, reminders & calendar', () => {
  it('encrypts and decrypts subscription & car insurance record payloads cleanly', async () => {
    const subData = await encryptJson(TEST_VAULT_KEY, 42, {
      title: 'Model Y 年度车险',
      emoji: '🚗',
      vendor: '平安车险',
      subjectTag: '🚗 京A·88888',
      expectedGrossCents: 415000,
      expectedNetCents: 355000,
      insurerPhone: '95511',
      quotes: [
        {
          id: 'q1',
          vendor: '太保直销',
          compulsoryCents: 76000,
          taxCents: 0,
          commercialCents: 290000,
          discountCents: 0,
          rebateCents: 35000,
          netCents: 331000,
          perksSummary: '送2次代驾',
          coverageNote: '车损+三者300万',
          updatedAt: 1700000000,
        },
      ],
      note: '测试保单',
    })

    const subRow: SubRow = {
      id: 1,
      user_id: 42,
      preset: 'car_ins',
      pricing_mode: 'variable',
      renew_mode: 'manual',
      cycle_unit: 'year',
      cycle_count: 1,
      anchor_day: 15,
      currency: 'CNY',
      status: 'active',
      start_date: '2025-12-15',
      current_start: '2026-12-15',
      next_due_date: '2027-12-15',
      remind_days: '[30,7,1]',
      remind_time: '09:00',
      next_remind_at: 0,
      tz_offset: -480,
      whereis_asset_id: null,
      color: 'orange',
      pinned: 1,
      sort: 1,
      data: subData,
      created_at: 1700000000,
      updated_at: 1700000000,
    }

    const dto = await toSubDto(mockEnv, subRow)
    expect(dto.title).toBe('Model Y 年度车险')
    expect(dto.expectedNetCents).toBe(355000)
    expect(dto.quotes).toHaveLength(1)
    expect(dto.quotes[0].netCents).toBe(331000)

    // 计算提前 30 天提醒时刻
    const nowSec = localDateTimeToUtcSec('2027-11-01', '08:00', -480)
    const nextRemind = computeRowNextRemind(subRow, nowSec * 1000)
    expect(nextRemind?.daysBefore).toBe(30)
    expect(nextRemind?.at).toBe(localDateTimeToUtcSec('2027-11-15', '09:00', -480))

    // 验证续保记录加解密（含分项、返现待到账与软权益打卡）
    const recData = await encryptJson(TEST_VAULT_KEY, 42, {
      vendor: '平安车险',
      grossCents: 415000,
      discountCents: 10000,
      rebateCents: 50000,
      netCents: 355000,
      breakdown: [
        { key: 'compulsory', label: '交强险', amountCents: 76000 },
        { key: 'commercial', label: '商业险', amountCents: 339000 },
      ],
      perks: [
        { id: 'p1', label: '免费洗车', deductNet: false, totalCount: 6, usedCount: 2 },
      ],
      meta: { claimCount: 0, ncdFactor: 0.7 },
      note: '无出险续保',
    })

    const recRow: SubRecordRow = {
      id: 9,
      subscription_id: 1,
      user_id: 42,
      period_start: '2026-12-15',
      period_end: '2027-12-14',
      paid_date: '2026-11-25',
      currency: 'CNY',
      rebate_pending: 1,
      rebate_remind_at: 1700500000,
      data: recData,
      created_at: 1700000000,
      updated_at: 1700000000,
    }

    const recDto = await toRecordDto(mockEnv, recRow)
    expect(recDto.rebatePending).toBe(true)
    expect(recDto.meta.ncdFactor).toBe(0.7)
    expect(recDto.perks[0].usedCount).toBe(2)
  })

  it('generates valid iCalendar events with advance inquiry VALARMs for subscriptions', () => {
    const ics = buildCalendar('OTools 待办、纪念日与续费', [
      {
        uid: 'sub-1-2026-12-15@otools',
        title: '🚗 Model Y 车险 · 车险续保 ¥3,550',
        description: '平安车险',
        date: '2026-12-15',
        // 09:00 (540m) - 30 days (43200m) = -42660m
        alarms: [540 - 30 * 1440, 540 - 7 * 1440],
      },
    ], Date.UTC(2026, 10, 27) / 1000)
    expect(ics).toContain('UID:sub-1-2026-12-15@otools')
    expect(ics).toContain('TRIGGER:-PT42660M')
    expect(ics).toContain('TRIGGER:-PT9540M')
  })
})
