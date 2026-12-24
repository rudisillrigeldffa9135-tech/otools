import type {
  MedColor,
  MedIconType,
  MedItem,
  MedLog,
  MedMealTiming,
  MedOverview,
  MedScheduleType,
  MedSlot,
} from '@/pages-tools/meds/types'
import { http } from '@/http/http'

export interface MedItemPayload {
  name: string
  dosage?: string
  scheduleType: MedScheduleType
  mealTiming: MedMealTiming
  slots: MedSlot[]
  intervalDays?: number
  startDay?: string
  weekdays?: number[]
  color: MedColor
  icon: MedIconType
  note?: string
  stock?: number | null
  active?: boolean
}

export interface MedCheckinPayload {
  medId: number
  day: string
  slotKey?: string
  takenAt?: number
  doseText?: string
  note?: string
}

export function getMedOverview(days = 35) {
  return http.get<MedOverview>(`/meds/overview?days=${days}`)
}

export function createMedItem(data: MedItemPayload) {
  return http.post<MedItem>('/meds/items', data)
}

export function updateMedItem(id: number, data: Partial<MedItemPayload>) {
  return http.put<MedItem>(`/meds/items/${id}`, data)
}

export function deleteMedItem(id: number) {
  return http.delete<null>(`/meds/items/${id}`)
}

export function checkinMed(data: MedCheckinPayload) {
  return http.post<{ log: MedLog, item: MedItem }>('/meds/checkin', data)
}

export function deleteMedLog(id: number) {
  return http.delete<{ item: MedItem | null }>(`/meds/logs/${id}`)
}
