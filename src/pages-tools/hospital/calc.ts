import type {
  ExpenseEntryPayload,
  HospitalAdmission,
  HospitalEntry,
  HospitalMedication,
  IoEntryPayload,
  LabEntryPayload,
  LabFlag,
  VitalEntryPayload,
} from './types'
import { ENTRY_TYPE_META, MED_ROUTE_OPTIONS } from './presets'

export function isValidYmd(ymd: string): boolean {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(ymd))
    return false
  const [y, m, d] = ymd.split('-').map(Number)
  const dt = new Date(Date.UTC(y, m - 1, d))
  return dt.getUTCFullYear() === y && dt.getUTCMonth() === m - 1 && dt.getUTCDate() === d
}

export function diffYmdDays(fromYmd: string, toYmd: string): number {
  if (!isValidYmd(fromYmd) || !isValidYmd(toYmd))
    return 0
  const [y1, m1, d1] = fromYmd.split('-').map(Number)
  const [y2, m2, d2] = toYmd.split('-').map(Number)
  const t1 = Date.UTC(y1, m1 - 1, d1)
  const t2 = Date.UTC(y2, m2 - 1, d2)
  return Math.round((t2 - t1) / 86400000)
}

export function todayYmd(tsMs = Date.now()): string {
  const d = new Date(tsMs)
  const y = d.getFullYear()
  const m = String(d.getMonth() + 1).padStart(2, '0')
  const day = String(d.getDate()).padStart(2, '0')
  return `${y}-${m}-${day}`
}

export function formatDateTime(tsSec: number): string {
  const d = new Date(tsSec * 1000)
  const m = String(d.getMonth() + 1).padStart(2, '0')
  const day = String(d.getDate()).padStart(2, '0')
  const hh = String(d.getHours()).padStart(2, '0')
  const mm = String(d.getMinutes()).padStart(2, '0')
  return `${m}-${day} ${hh}:${mm}`
}

export function formatYmdHm(tsSec: number): string {
  const d = new Date(tsSec * 1000)
  const y = d.getFullYear()
  const m = String(d.getMonth() + 1).padStart(2, '0')
  const day = String(d.getDate()).padStart(2, '0')
  const hh = String(d.getHours()).padStart(2, '0')
  const mm = String(d.getMinutes()).padStart(2, '0')
  return `${y}-${m}-${day} ${hh}:${mm}`
}

/**
 * 计算住院天数：
 * - 住院中：按医院“住院第 N 天”惯例，入院当天为第 1 天（refDate - admitDate + 1）
 * - 已出院：按实际住院天数（dischargeDate - admitDate，当天出院记 1 天）
 */
export function calcHospitalDays(admitDate: string, dischargeDate = '', refDate = todayYmd()): number {
  if (!isValidYmd(admitDate))
    return 0
  if (dischargeDate && isValidYmd(dischargeDate)) {
    const diff = diffYmdDays(admitDate, dischargeDate)
    return Math.max(1, diff)
  }
  const diff = diffYmdDays(admitDate, refDate)
  return diff < 0 ? 0 : diff + 1
}

/** 计算术后天数（手术当天为 0，未到手术日或无手术日期返回 null） */
export function calcPostOpDays(surgeryDate: string, refDate = todayYmd()): number | null {
  if (!surgeryDate || !isValidYmd(surgeryDate) || !isValidYmd(refDate))
    return null
  const diff = diffYmdDays(surgeryDate, refDate)
  return diff < 0 ? null : diff
}

/**
 * 解析出入量统计窗口（UTC 秒）：
 * - calendar: anchorYmd 00:00:00 ~ 23:59:59
 * - clinical7: anchorYmd 07:00:00 ~ 次日 06:59:59（临床 24 小时交接班口径）
 */
export function resolveIoWindow(mode: 'calendar' | 'clinical7', anchorYmd: string): { startSec: number, endSec: number, label: string } {
  const [y, m, d] = anchorYmd.split('-').map(Number)
  if (mode === 'calendar') {
    const start = Math.floor(new Date(y, m - 1, d, 0, 0, 0).getTime() / 1000)
    const end = Math.floor(new Date(y, m - 1, d, 23, 59, 59).getTime() / 1000)
    return { startSec: start, endSec: end, label: `${anchorYmd} 00:00 ~ 24:00` }
  }
  const startDt = new Date(y, m - 1, d, 7, 0, 0)
  const endDt = new Date(y, m - 1, d + 1, 6, 59, 59)
  const nextM = String(endDt.getMonth() + 1).padStart(2, '0')
  const nextD = String(endDt.getDate()).padStart(2, '0')
  return {
    startSec: Math.floor(startDt.getTime() / 1000),
    endSec: Math.floor(endDt.getTime() / 1000),
    label: `${anchorYmd.slice(5)} 07:00 ~ ${nextM}-${nextD} 07:00`,
  }
}

export interface IoSummary {
  inTotalMl: number
  outTotalMl: number
  netMl: number
  inByCategory: Array<{ category: string, ml: number }>
  outByCategory: Array<{ category: string, ml: number }>
  items: HospitalEntry<'io'>[]
}

export function summarizeIoEntries(entries: HospitalEntry[], startSec: number, endSec: number): IoSummary {
  const items = entries
    .filter((e): e is HospitalEntry<'io'> => e.entryType === 'io' && e.recordedAt >= startSec && e.recordedAt <= endSec)
    .sort((a, b) => b.recordedAt - a.recordedAt || b.id - a.id)

  let inTotalMl = 0
  let outTotalMl = 0
  const inMap = new Map<string, number>()
  const outMap = new Map<string, number>()

  for (const item of items) {
    const p = item.payload as IoEntryPayload
    const ml = Math.max(0, Number(p.volumeMl) || 0)
    const cat = p.category || '其他'
    if (p.direction === 'in') {
      inTotalMl += ml
      inMap.set(cat, (inMap.get(cat) || 0) + ml)
    }
    else {
      outTotalMl += ml
      outMap.set(cat, (outMap.get(cat) || 0) + ml)
    }
  }

  return {
    inTotalMl,
    outTotalMl,
    netMl: inTotalMl - outTotalMl,
    inByCategory: Array.from(inMap.entries()).map(([category, ml]) => ({ category, ml })).sort((a, b) => b.ml - a.ml),
    outByCategory: Array.from(outMap.entries()).map(([category, ml]) => ({ category, ml })).sort((a, b) => b.ml - a.ml),
    items,
  }
}

export interface ExpenseSummary {
  depositCents: number
  chargeCents: number
  refundCents: number
  balanceCents: number
}

export function summarizeExpenses(entries: HospitalEntry[]): ExpenseSummary {
  let depositCents = 0
  let chargeCents = 0
  let refundCents = 0
  for (const e of entries) {
    if (e.entryType !== 'expense')
      continue
    const p = e.payload as ExpenseEntryPayload
    const amt = Math.max(0, Math.round(Number(p.amountCents) || 0))
    if (p.kind === 'deposit')
      depositCents += amt
    else if (p.kind === 'refund')
      refundCents += amt
    else
      chargeCents += amt
  }
  return {
    depositCents,
    chargeCents,
    refundCents,
    balanceCents: depositCents - chargeCents + refundCents,
  }
}

export function formatYuan(cents: number): string {
  return (cents / 100).toFixed(2)
}

/** 根据参考范围（支持 `a~b`、`<b`、`>a`）自动判断异常箭头 */
export function inferLabFlag(valueStr: string, refRange: string): LabFlag {
  const num = Number(String(valueStr).trim())
  if (!Number.isFinite(num) || !refRange)
    return 'normal'
  const rangeMatch = refRange.match(/(-?\d+(?:\.\d+)?)\s*[~\-–]\s*(-?\d+(?:\.\d+)?)/)
  if (rangeMatch) {
    const low = Number(rangeMatch[1])
    const high = Number(rangeMatch[2])
    if (num < low)
      return 'low'
    if (num > high)
      return 'high'
    return 'normal'
  }
  const ltMatch = refRange.match(/<\s*(-?\d+(?:\.\d+)?)/)
  if (ltMatch && num >= Number(ltMatch[1]))
    return 'high'
  const gtMatch = refRange.match(/>\s*(-?\d+(?:\.\d+)?)/)
  if (gtMatch && num <= Number(gtMatch[1]))
    return 'low'
  return 'normal'
}

export interface LabTrendMetric {
  key: string
  name: string
  unit: string
  points: Array<{ entryId: number, recordedAt: number, value: number, raw: string, flag: LabFlag }>
}

/** 提取结构化血象/检验指标跨日期趋势 */
export function extractLabTrends(entries: HospitalEntry[]): LabTrendMetric[] {
  const map = new Map<string, LabTrendMetric>()
  const labs = entries
    .filter((e): e is HospitalEntry<'lab'> => e.entryType === 'lab')
    .sort((a, b) => a.recordedAt - b.recordedAt || a.id - b.id)

  for (const e of labs) {
    const p = e.payload as LabEntryPayload
    for (const item of p.items || []) {
      const num = Number(String(item.value).trim())
      if (!item.value || !Number.isFinite(num))
        continue
      let bucket = map.get(item.key)
      if (!bucket) {
        bucket = { key: item.key, name: item.name, unit: item.unit, points: [] }
        map.set(item.key, bucket)
      }
      bucket.points.push({
        entryId: e.id,
        recordedAt: e.recordedAt,
        value: num,
        raw: item.value,
        flag: item.flag || 'normal',
      })
    }
  }
  return Array.from(map.values())
}

export function buildHospitalMarkdown(
  adm: HospitalAdmission,
  entries: HospitalEntry[],
  meds: HospitalMedication[],
  refDate = todayYmd(),
): string {
  const days = calcHospitalDays(adm.admitDate, adm.dischargeDate, refDate)
  const postOp = calcPostOpDays(adm.surgeryDate, refDate)
  const exp = summarizeExpenses(entries)
  const totalPhotos = entries.reduce((acc, e) => acc + ((e.payload as any)?.attachments?.length || 0), 0)

  const lines: string[] = [
    `# 住院记录摘要：${adm.patientName || '就诊人'}`,
    '',
    `- **医院/科室**：${adm.hospital || '-'}${adm.department ? ` · ${adm.department}` : ''}${adm.bedNo ? `（${adm.bedNo}床）` : ''}`,
    `- **状态**：${adm.status === 'discharged' ? '已出院' : '住院中'}（共 ${days} 天${postOp !== null ? `，术后第 ${postOp} 天` : ''}）`,
    `- **入院日期**：${adm.admitDate}${adm.dischargeDate ? ` ｜ **出院日期**：${adm.dischargeDate}` : ''}`,
    ...(adm.diagnosis ? [`- **入院诊断**：${adm.diagnosis}`] : []),
    ...(adm.doctor ? [`- **主治医生**：${adm.doctor}`] : []),
    `- **费用概览**：预交押金 ¥${formatYuan(exp.depositCents)} ｜ 累计费用 ¥${formatYuan(exp.chargeCents)} ｜ 押金结余 ¥${formatYuan(exp.balanceCents)}`,
    ...(totalPhotos > 0 ? [`- **拍照附件**：共归档 ${totalPhotos} 张`] : []),
    '',
  ]

  if (meds.length > 0) {
    lines.push('## 用药医嘱')
    for (const m of meds) {
      const routeLabel = MED_ROUTE_OPTIONS.find(r => r.value === m.route)?.label || m.route
      const statusTag = m.active ? '在用' : '已停'
      lines.push(`- [${statusTag}] **${m.name}** ${m.dose}（${routeLabel} · ${m.frequency}）${m.purpose ? ` — ${m.purpose}` : ''}`)
    }
    lines.push('')
  }

  const keyLogs = entries
    .filter(e => e.entryType === 'round' || e.entryType === 'talk' || e.entryType === 'lab' || e.entryType === 'nursing')
    .sort((a, b) => b.recordedAt - a.recordedAt)

  if (keyLogs.length > 0) {
    lines.push('## 查房 / 谈话 / 护理 / 检验纪要')
    for (const item of keyLogs) {
      const meta = ENTRY_TYPE_META[item.entryType]
      const ts = formatYmdHm(item.recordedAt)
      if (item.entryType === 'round') {
        const p = item.payload as any
        lines.push(`- **${ts} [${meta.label}]** ${p.doctor ? `${p.doctor}：` : ''}${p.summary}${p.plan ? `（计划：${p.plan}）` : ''}`)
      }
      else if (item.entryType === 'talk') {
        const p = item.payload as any
        lines.push(`- **${ts} [${meta.label}]** ${p.topic}（${p.speaker || '医生'}）：${p.keyPoints}`)
      }
      else if (item.entryType === 'lab') {
        const p = item.payload as LabEntryPayload
        const itemsText = (p.items || [])
          .filter(it => it.value)
          .map((it) => {
            const arrow = it.flag === 'high' ? '↑' : it.flag === 'low' ? '↓' : ''
            return `${it.name} ${it.value}${it.unit}${arrow}`
          })
          .join('；')
        lines.push(`- **${ts} [${meta.label}]** ${p.itemName}：${p.summary}${itemsText ? `（${itemsText}）` : ''}`)
      }
      else if (item.entryType === 'nursing') {
        const p = item.payload as any
        lines.push(`- **${ts} [${meta.label}]** ${p.category}：${p.detail}`)
      }
    }
    lines.push('')
  }

  const latestVital = entries
    .filter((e): e is HospitalEntry<'vital'> => e.entryType === 'vital')
    .sort((a, b) => b.recordedAt - a.recordedAt)[0]

  if (latestVital) {
    const v = latestVital.payload as VitalEntryPayload
    const parts: string[] = []
    if (v.tempC != null)
      parts.push(`体温 ${v.tempC}℃`)
    if (v.sbp != null && v.dbp != null)
      parts.push(`血压 ${v.sbp}/${v.dbp} mmHg`)
    if (v.hr != null)
      parts.push(`心率 ${v.hr} 次/分`)
    if (v.spo2 != null)
      parts.push(`血氧 ${v.spo2}%`)
    if (parts.length > 0) {
      lines.push(`## 最近生命体征（${formatYmdHm(latestVital.recordedAt)}）`)
      lines.push(`- ${parts.join(' ｜ ')}`)
      lines.push('')
    }
  }

  return lines.join('\n')
}
