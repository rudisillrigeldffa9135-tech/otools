export type EventFieldType
  = | 'text'
    | 'textarea'
    | 'number'
    | 'select'
    | 'multi_select'
    | 'boolean'
    | 'rating'
    | 'date'
    | 'checklist'

export type EventMode = 'point' | 'range' | 'both'

export interface EventFieldOption {
  label: string
  value: string
  color?: string
}

export interface EventFieldDefinition {
  key: string
  label: string
  type: EventFieldType
  required?: boolean
  unit?: string
  placeholder?: string
  options?: EventFieldOption[]
  max?: number
  showInTable?: boolean
}

export interface ChecklistItem {
  id: string
  text: string
  done: boolean
}

export interface EventCategory {
  id: number
  name: string
  description: string
  icon: string
  color: string
  eventMode: EventMode
  fieldsSchema: EventFieldDefinition[]
  sort: number
  createdAt: number
  updatedAt: number
}

export interface EventRecordSecret {
  title: string
  tags: string[]
  location: string
  payload: Record<string, unknown>
  notes: string
}

export interface EventRecord {
  id: number
  categoryId: number
  startDate: string // 'YYYY-MM-DD'
  endDate: string | null // 'YYYY-MM-DD' | null
  startTime: string // 'HH:mm' | ''
  endTime: string // 'HH:mm' | ''
  rating: number | null
  title: string
  tags: string[]
  location: string
  payload: Record<string, unknown>
  notes: string
  createdAt: number
  updatedAt: number
}

export type EventRelationType = 'caused_by' | 'related' | 'follow_up'

export interface EventRelation {
  id: number
  sourceRecordId: number
  targetRecordId: number
  relationType: EventRelationType
  note: string
  createdAt: number
}

export interface EventMetricSummary {
  fieldKey: string
  unit: string
  count: number
  sum: number
  avg: number
  min: number
  max: number
}

export interface EventSummary {
  totalCount: number
  totalDays: number
  avgDays: number
  prevTotalCount: number
  prevTotalDays: number
  byCategory: Array<{
    categoryId: number
    count: number
    totalDays: number
  }>
  byTag: Array<{
    tag: string
    count: number
  }>
  metrics: EventMetricSummary[]
}

export interface EventTimeseries {
  fieldKey: string
  unit: string
  points: Array<{
    recordId: number
    title: string
    date: string
    value: number
  }>
  overlays: Array<{
    id: number
    categoryId: number
    title: string
    startDate: string
    endDate: string | null
  }>
}

export interface EventContext {
  record: EventRecord
  beforeEvents: EventRecord[]
  afterEvents: EventRecord[]
  relations: Array<{
    relation: EventRelation
    relatedRecord: EventRecord
    direction: 'outgoing' | 'incoming'
  }>
}
