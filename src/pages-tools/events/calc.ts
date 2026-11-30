import type { EventCategory, EventRecord } from './types'

const DAY_MS = 86400000

export function parseDateYmd(ymd: string): number {
  const [y, m, d] = ymd.split('-').map(Number)
  if (!y || !m || !d)
    return Number.NaN
  return Date.UTC(y, m - 1, d)
}

export function formatYmd(ms: number): string {
  const d = new Date(ms)
  const y = d.getUTCFullYear()
  const m = String(d.getUTCMonth() + 1).padStart(2, '0')
  const day = String(d.getUTCDate()).padStart(2, '0')
  return `${y}-${m}-${day}`
}

export function todayYmd(): string {
  const d = new Date()
  const y = d.getFullYear()
  const m = String(d.getMonth() + 1).padStart(2, '0')
  const day = String(d.getDate()).padStart(2, '0')
  return `${y}-${m}-${day}`
}

export function addDaysYmd(ymd: string, deltaDays: number): string {
  const ms = parseDateYmd(ymd)
  if (!Number.isFinite(ms))
    return ymd
  return formatYmd(ms + deltaDays * DAY_MS)
}

export function calcDurationDays(startDate: string, endDate: string | null): number | null {
  if (!endDate)
    return null
  const s = parseDateYmd(startDate)
  const e = parseDateYmd(endDate)
  if (!Number.isFinite(s) || !Number.isFinite(e) || e < s)
    return null
  return Math.round((e - s) / DAY_MS) + 1
}

export function resolveDateBounds(preset: '30d' | '90d' | '1y' | 'all'): { from: string, to: string } {
  const today = todayYmd()
  const to = addDaysYmd(today, 30)
  if (preset === '30d')
    return { from: addDaysYmd(today, -30), to }
  if (preset === '90d')
    return { from: addDaysYmd(today, -90), to }
  if (preset === '1y')
    return { from: addDaysYmd(today, -365), to }
  return { from: '1970-01-01', to: '2099-12-31' }
}

export function filterEventRecords(
  records: EventRecord[],
  opts: {
    selectedCategoryIds: number[]
    from: string
    to: string
    keyword: string
    selectedTag: string | null
    categoryMap: Map<number, EventCategory>
  },
): EventRecord[] {
  const kw = opts.keyword.trim().toLowerCase()
  return records.filter((r) => {
    if (opts.selectedCategoryIds.length > 0 && !opts.selectedCategoryIds.includes(r.categoryId))
      return false

    const rEnd = r.endDate || r.startDate
    if (rEnd < opts.from || r.startDate > opts.to)
      return false

    if (opts.selectedTag && !r.tags.includes(opts.selectedTag))
      return false

    if (kw) {
      const catName = opts.categoryMap.get(r.categoryId)?.name.toLowerCase() || ''
      const hit
        = r.title.toLowerCase().includes(kw)
          || r.location.toLowerCase().includes(kw)
          || r.notes.toLowerCase().includes(kw)
          || catName.includes(kw)
          || r.tags.some(t => t.toLowerCase().includes(kw))
          || JSON.stringify(r.payload).toLowerCase().includes(kw)
      if (!hit)
        return false
    }
    return true
  })
}

export interface TimelineTick {
  label: string
  pct: number
}

export function buildTimelineWindow(anchorYear: number, anchorMonth: number, zoom: 'year' | 'quarter' | 'month') {
  let startMs: number
  let endMs: number
  let label: string
  const ticks: TimelineTick[] = []

  if (zoom === 'year') {
    startMs = Date.UTC(anchorYear, 0, 1)
    endMs = Date.UTC(anchorYear + 1, 0, 1)
    label = `${anchorYear} 年`
    for (let i = 0; i < 12; i++) {
      const ms = Date.UTC(anchorYear, i, 1)
      ticks.push({ label: `${i + 1}月`, pct: ((ms - startMs) / (endMs - startMs)) * 100 })
    }
  }
  else if (zoom === 'quarter') {
    const q = Math.floor(anchorMonth / 3)
    startMs = Date.UTC(anchorYear, q * 3, 1)
    endMs = Date.UTC(anchorYear, q * 3 + 3, 1)
    label = `${anchorYear} 年 Q${q + 1}`
    for (let i = 0; i < 3; i++) {
      const ms = Date.UTC(anchorYear, q * 3 + i, 1)
      ticks.push({ label: `${q * 3 + i + 1}月`, pct: ((ms - startMs) / (endMs - startMs)) * 100 })
    }
  }
  else {
    startMs = Date.UTC(anchorYear, anchorMonth, 1)
    endMs = Date.UTC(anchorYear, anchorMonth + 1, 1)
    label = `${anchorYear} 年 ${anchorMonth + 1} 月`
    const days = Math.round((endMs - startMs) / DAY_MS)
    for (let day = 1; day <= days; day += 5) {
      const ms = Date.UTC(anchorYear, anchorMonth, day)
      ticks.push({ label: `${anchorMonth + 1}/${day}`, pct: ((ms - startMs) / (endMs - startMs)) * 100 })
    }
  }

  return { startMs, endMs, label, ticks }
}

export function buildDayEventsMap(records: EventRecord[]): Map<string, EventRecord[]> {
  const map = new Map<string, EventRecord[]>()
  for (const rec of records) {
    const s = parseDateYmd(rec.startDate)
    const e = rec.endDate ? parseDateYmd(rec.endDate) : s
    if (!Number.isFinite(s) || !Number.isFinite(e))
      continue
    const steps = Math.min(Math.max(0, Math.round((e - s) / DAY_MS)), 365)
    for (let i = 0; i <= steps; i++) {
      const key = formatYmd(s + i * DAY_MS)
      const list = map.get(key) || []
      list.push(rec)
      map.set(key, list)
    }
  }
  return map
}
