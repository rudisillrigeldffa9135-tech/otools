import type {
  EventCategory,
  EventContext,
  EventFieldDefinition,
  EventMode,
  EventRecord,
  EventRelation,
  EventRelationType,
  EventSummary,
  EventTimeseries,
} from '@/pages-tools/events/types'
import { http } from '@/http/http'

export function getEventsOverview() {
  return http.get<{ categories: EventCategory[], records: EventRecord[] }>('/events/overview')
}

export function seedEventPresets(presetKeys?: string[]) {
  return http.post<{ created: EventCategory[] }>('/events/categories/seed-presets', { presetKeys })
}

export function createEventCategory(data: {
  name: string
  description?: string
  icon?: string
  color?: string
  eventMode?: EventMode
  fieldsSchema: EventFieldDefinition[]
}) {
  return http.post<EventCategory>('/events/categories', data)
}

export function updateEventCategory(id: number, data: Partial<EventCategory>) {
  return http.put<EventCategory>(`/events/categories/${id}`, data)
}

export function deleteEventCategory(id: number) {
  return http.delete<{ deleted: boolean }>(`/events/categories/${id}`)
}

export function createEventRecord(data: {
  categoryId: number
  title: string
  startDate: string
  endDate?: string | null
  startTime?: string
  endTime?: string
  rating?: number | null
  tags?: string[]
  location?: string
  payload: Record<string, unknown>
  notes?: string
}) {
  return http.post<EventRecord>('/events/records', data)
}

export function updateEventRecord(id: number, data: Partial<EventRecord>) {
  return http.put<EventRecord>(`/events/records/${id}`, data)
}

export function deleteEventRecord(id: number) {
  return http.delete<{ deleted: boolean }>(`/events/records/${id}`)
}

export function getEventRecordContext(id: number, windowDays = 7) {
  return http.get<EventContext>(`/events/records/${id}/context`, { windowDays })
}

export function createEventRelation(data: {
  sourceRecordId: number
  targetRecordId: number
  relationType: EventRelationType
  note?: string
}) {
  return http.post<EventRelation>('/events/relations', data)
}

export function deleteEventRelation(id: number) {
  return http.delete<{ deleted: boolean }>(`/events/relations/${id}`)
}

export function getEventsSummary(params: { from: string, to: string, categoryIds?: number[] }) {
  return http.get<EventSummary>('/events/analytics/summary', {
    from: params.from,
    to: params.to,
    ...(params.categoryIds?.length ? { categoryIds: params.categoryIds.join(',') } : {}),
  })
}

export function getEventsTimeseries(params: {
  categoryId: number
  fieldKey: string
  from: string
  to: string
}) {
  return http.get<EventTimeseries>('/events/analytics/timeseries', params)
}

export function exportEventsData() {
  return http.get<{
    version: number
    exportedAt: string
    categories: EventCategory[]
    records: EventRecord[]
  }>('/events/export')
}

export function importEventsData(data: {
  categories?: EventCategory[]
  records?: EventRecord[]
}) {
  return http.post<{ importedCats: number, importedRecs: number }>('/events/import', data)
}
