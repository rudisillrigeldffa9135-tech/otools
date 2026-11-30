import { describe, expect, it } from 'vitest'
import type { HospitalAdmission, HospitalEntry, HospitalMedication } from './types'
import {
  buildHospitalMarkdown,
  calcHospitalDays,
  calcPostOpDays,
  extractLabTrends,
  inferLabFlag,
  resolveIoWindow,
  summarizeExpenses,
  summarizeIoEntries,
} from './calc'

describe('hospital calc', () => {
  it('computes hospital days and post-op days accurately', () => {
    // 住院中：入院当天算第 1 天
    expect(calcHospitalDays('2026-11-25', '', '2026-11-25')).toBe(1)
    expect(calcHospitalDays('2026-11-25', '', '2026-11-30')).toBe(6)
    // 已出院：按出院日 - 入院日（当天出院记 1 天）
    expect(calcHospitalDays('2026-11-25', '2026-11-30', '2026-12-05')).toBe(5)
    expect(calcHospitalDays('2026-11-25', '2026-11-25', '2026-12-05')).toBe(1)

    // 术后天数
    expect(calcPostOpDays('', '2026-11-30')).toBeNull()
    expect(calcPostOpDays('2026-11-28', '2026-11-27')).toBeNull()
    expect(calcPostOpDays('2026-11-28', '2026-11-28')).toBe(0)
    expect(calcPostOpDays('2026-11-28', '2026-11-30')).toBe(2)
  })

  it('summarizes 24h IO entries under clinical 07:00-07:00 window', () => {
    const win = resolveIoWindow('clinical7', '2026-11-29')
    const tsBefore = Math.floor(new Date(2026, 10, 29, 6, 30, 0).getTime() / 1000)
    const tsIn1 = Math.floor(new Date(2026, 10, 29, 9, 0, 0).getTime() / 1000)
    const tsIn2 = Math.floor(new Date(2026, 10, 30, 6, 0, 0).getTime() / 1000)
    const tsOut1 = Math.floor(new Date(2026, 10, 29, 20, 0, 0).getTime() / 1000)

    const entries: HospitalEntry[] = [
      { id: 1, admissionId: 1, entryType: 'io', recordedAt: tsBefore, payload: { direction: 'in', category: '饮水', volumeMl: 500 }, createdAt: 0, updatedAt: 0 },
      { id: 2, admissionId: 1, entryType: 'io', recordedAt: tsIn1, payload: { direction: 'in', category: '静脉输液', volumeMl: 500 }, createdAt: 0, updatedAt: 0 },
      { id: 3, admissionId: 1, entryType: 'io', recordedAt: tsIn2, payload: { direction: 'in', category: '饮水', volumeMl: 250 }, createdAt: 0, updatedAt: 0 },
      { id: 4, admissionId: 1, entryType: 'io', recordedAt: tsOut1, payload: { direction: 'out', category: '尿量', volumeMl: 600 }, createdAt: 0, updatedAt: 0 },
    ]

    const summary = summarizeIoEntries(entries, win.startSec, win.endSec)
    expect(summary.inTotalMl).toBe(750)
    expect(summary.outTotalMl).toBe(600)
    expect(summary.netMl).toBe(150)
    expect(summary.items.length).toBe(3)
  })

  it('summarizes expenses and exports readable markdown summary', () => {
    const adm: HospitalAdmission = {
      id: 1,
      status: 'admitted',
      admitDate: '2026-11-25',
      dischargeDate: '',
      surgeryDate: '2026-11-27',
      sort: 0,
      patientName: '张某',
      hospital: '协和医院',
      department: '普外科',
      bedNo: '12',
      doctor: '李主任',
      diagnosis: '急性阑尾炎术后',
      notes: '',
      createdAt: 0,
      updatedAt: 0,
    }
    const entries: HospitalEntry[] = [
      { id: 1, admissionId: 1, entryType: 'expense', recordedAt: 1700000000, payload: { kind: 'deposit', amountCents: 500000, category: '住院押金' }, createdAt: 0, updatedAt: 0 },
      { id: 2, admissionId: 1, entryType: 'expense', recordedAt: 1700001000, payload: { kind: 'charge', amountCents: 185050, category: '每日清单' }, createdAt: 0, updatedAt: 0 },
      { id: 3, admissionId: 1, entryType: 'round', recordedAt: 1700002000, payload: { doctor: '李主任', summary: '切口干燥，可逐步流食' }, createdAt: 0, updatedAt: 0 },
    ]
    const meds: HospitalMedication[] = [
      { id: 1, admissionId: 1, orderType: 'long', active: true, startDate: '2026-11-27', endDate: '', name: '头孢呋辛钠', dose: '1.5g', route: 'iv', frequency: 'bid', purpose: '抗感染', sideEffects: '', notes: '', createdAt: 0, updatedAt: 0 },
    ]

    const exp = summarizeExpenses(entries)
    expect(exp.depositCents).toBe(500000)
    expect(exp.chargeCents).toBe(185050)
    expect(exp.balanceCents).toBe(314950)

    const md = buildHospitalMarkdown(adm, entries, meds, '2026-11-30')
    expect(md).toContain('张某')
    expect(md).toContain('共 6 天，术后第 3 天')
    expect(md).toContain('头孢呋辛钠')
    expect(md).toContain('切口干燥，可逐步流食')
  })

  it('infers lab flags and extracts cross-date lab trends', () => {
    expect(inferLabFlag('12.5', '3.5~9.5')).toBe('high')
    expect(inferLabFlag('95', '115~175')).toBe('low')
    expect(inferLabFlag('6.2', '3.5~9.5')).toBe('normal')
    expect(inferLabFlag('0.2', '<0.05')).toBe('high')

    const entries: HospitalEntry[] = [
      {
        id: 1,
        admissionId: 1,
        entryType: 'lab',
        recordedAt: 1700000000,
        payload: {
          itemName: '血常规+CRP',
          summary: '白细胞偏高',
          items: [
            { key: 'wbc', name: '白细胞 WBC', value: '14.2', unit: '×10⁹/L', refRange: '3.5~9.5', flag: 'high' },
            { key: 'crp', name: 'CRP', value: '45', unit: 'mg/L', refRange: '0~10', flag: 'high' },
          ],
        },
        createdAt: 0,
        updatedAt: 0,
      },
      {
        id: 2,
        admissionId: 1,
        entryType: 'lab',
        recordedAt: 1700100000,
        payload: {
          itemName: '复查血常规',
          summary: '明显下降',
          items: [
            { key: 'wbc', name: '白细胞 WBC', value: '8.1', unit: '×10⁹/L', refRange: '3.5~9.5', flag: 'normal' },
          ],
        },
        createdAt: 0,
        updatedAt: 0,
      },
    ]

    const trends = extractLabTrends(entries)
    const wbc = trends.find(t => t.key === 'wbc')
    expect(wbc?.points.length).toBe(2)
    expect(wbc?.points[0].value).toBe(14.2)
    expect(wbc?.points[1].value).toBe(8.1)
  })
})
