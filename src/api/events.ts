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
  return http.get<{ categories: EventCategory[], records: EventRecord[] }>('/api/events/overview')
}

export function seedEventPresets(presetKeys?: string[]) {
  return http.post<{ created: EventCategory[] }>('/api/events/categories/seed-presets', { presetKeys })
}

export function createEventCategory(data: {
  name: string
  description?: string
  icon?: string
  color?: string
  eventMode?: EventMode
  fieldsSchema: EventFieldDefinition[]
}) {
  return http.post<EventCategory>('/api/events/categories', data)
}

export function updateEventCategory(id: number, data: Partial<EventCategory>) {
  return http.put<EventCategory>(`/api/events/categories/${id}`, data)
}

export function deleteEventCategory(id: number) {
  return http.delete<{ deleted: boolean }>(`/api/events/categories/${id}`)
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
  return http.post<EventRecord>('/api/events/records', data)
}

export function updateEventRecord(id: number, data: Partial<EventRecord>) {
  return http.put<EventRecord>(`/api/events/records/${id}`, data)
}

export function deleteEventRecord(id: number) {
  return http.delete<{ deleted: boolean }>(`/api/events/records/${id}`)
}

export function getEventRecordContext(id: number, windowDays = 7) {
  return http.get<EventContext>(`/api/events/records/${id}/context`, { windowDays })
}

export function createEventRelation(data: {
  sourceRecordId: number
  targetRecordId: number
  relationType: EventRelationType
  note?: string
}) {
  return http.post<EventRelation>('/api/events/relations', data)
}

export function deleteEventRelation(id: number) {
  return http.delete<{ deleted: boolean }>(`/api/events/relations/${id}`)
}

export function getEventsSummary(params: { from: string, to: string, categoryIds?: number[] }) {
  return http.get<EventSummary>('/api/events/analytics/summary', {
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
  return http.get<EventTimeseries>('/api/events/analytics/timeseries', params)
}

export function exportEventsData() {
  return http.get<{
    version: number
    exportedAt: string
    categories: EventCategory[]
    records: EventRecord[]
  }>('/api/events/export')
}

export function importEventsData(data: {
  categories?: EventCategory[]
  records?: EventRecord[]
}) {
  return http.post<{ importedCats: number, importedRecs: number }>('/api/events/import', data)
}
