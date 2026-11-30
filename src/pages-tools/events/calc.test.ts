import { describe, expect, it } from 'vitest'
import type { EventCategory, EventRecord } from './types'
import {
  addDaysYmd,
  buildDayEventsMap,
  buildTimelineWindow,
  calcDurationDays,
  filterEventRecords,
} from './calc'

describe('events calc', () => {
  it('computes inclusive duration days for range events', () => {
    expect(calcDurationDays('2026-05-01', null)).toBeNull()
    expect(calcDurationDays('2026-05-01', '2026-05-01')).toBe(1)
    expect(calcDurationDays('2026-05-01', '2026-05-05')).toBe(5)
    expect(calcDurationDays('2026-05-05', '2026-05-01')).toBeNull()
  })

  it('adds days accurately across month boundaries', () => {
    expect(addDaysYmd('2026-01-30', 3)).toBe('2026-02-02')
    expect(addDaysYmd('2026-03-01', -1)).toBe('2026-02-28')
  })

  it('builds timeline windows for year, quarter, and month', () => {
    const yearWin = buildTimelineWindow(2026, 0, 'year')
    expect(yearWin.label).toBe('2026 年')
    expect(yearWin.ticks).toHaveLength(12)

    const qWin = buildTimelineWindow(2026, 4, 'quarter')
    expect(qWin.label).toBe('2026 年 Q2')
    expect(qWin.ticks).toHaveLength(3)
  })

  it('expands range events across day map and filters by category/keyword/tag', () => {
    const cats = new Map<number, EventCategory>([
      [1, {
        id: 1,
        name: '旅游记录',
        description: '',
        icon: 'i-carbon-plane',
        color: '#06b6d4',
        eventMode: 'range',
        fieldsSchema: [],
        sort: 0,
        createdAt: 0,
        updatedAt: 0,
      }],
    ])
    const records: EventRecord[] = [
      {
        id: 10,
        categoryId: 1,
        startDate: '2026-05-01',
        endDate: '2026-05-03',
        startTime: '',
        endTime: '',
        rating: 5,
        title: '大理三日游',
        tags: ['自驾', '云南'],
        location: '大理',
        payload: { total_cost: 3200 },
        notes: '风景很好',
        createdAt: 0,
        updatedAt: 0,
      },
    ]

    const dayMap = buildDayEventsMap(records)
    expect(dayMap.get('2026-05-01')).toHaveLength(1)
    expect(dayMap.get('2026-05-02')).toHaveLength(1)
    expect(dayMap.get('2026-05-03')).toHaveLength(1)
    expect(dayMap.get('2026-05-04')).toBeUndefined()

    expect(
      filterEventRecords(records, {
        selectedCategoryIds: [1],
        from: '2026-05-02',
        to: '2026-05-10',
        keyword: '大理',
        selectedTag: '云南',
        categoryMap: cats,
      }),
    ).toHaveLength(1)

    expect(
      filterEventRecords(records, {
        selectedCategoryIds: [2],
        from: '2026-05-01',
        to: '2026-05-10',
        keyword: '',
        selectedTag: null,
        categoryMap: cats,
      }),
    ).toHaveLength(0)
  })
})
