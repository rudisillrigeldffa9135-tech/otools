import type {
  AdmissionStatus,
  EntryType,
  HospitalAdmission,
  HospitalEntry,
  HospitalEntryPayloadMap,
  HospitalMedication,
  HospitalMedLog,
  HospitalOverview,
  MedOrderType,
  MedRoute,
} from '@/pages-tools/hospital/types'
import { http } from '@/http/http'

export function getHospitalOverview(admissionId?: number | null) {
  return http.get<HospitalOverview>('/hospital/overview', admissionId ? { admissionId } : undefined)
}

export function createAdmission(data: {
  patientName: string
  hospital?: string
  department?: string
  bedNo?: string
  doctor?: string
  diagnosis?: string
  notes?: string
  status?: AdmissionStatus
  admitDate: string
  dischargeDate?: string
  surgeryDate?: string
}) {
  return http.post<HospitalAdmission>('/hospital/admissions', data)
}

export function updateAdmission(id: number, data: Partial<HospitalAdmission>) {
  return http.put<HospitalAdmission>(`/hospital/admissions/${id}`, data)
}

export function deleteAdmission(id: number) {
  return http.delete<{ deleted: boolean }>(`/hospital/admissions/${id}`)
}

export function createHospitalEntry<T extends EntryType>(data: {
  admissionId: number
  entryType: T
  recordedAt?: number
  payload: HospitalEntryPayloadMap[T]
}) {
  return http.post<HospitalEntry<T>>('/hospital/entries', data)
}

export function updateHospitalEntry<T extends EntryType>(id: number, data: {
  recordedAt?: number
  payload?: HospitalEntryPayloadMap[T]
}) {
  return http.put<HospitalEntry<T>>(`/hospital/entries/${id}`, data)
}

export function deleteHospitalEntry(id: number) {
  return http.delete<{ deleted: boolean }>(`/hospital/entries/${id}`)
}

export function createMedication(data: {
  admissionId: number
  orderType?: MedOrderType
  active?: boolean
  startDate?: string
  endDate?: string
  name: string
  dose?: string
  route?: MedRoute
  frequency?: string
  purpose?: string
  sideEffects?: string
  notes?: string
}) {
  return http.post<HospitalMedication>('/hospital/medications', data)
}

export function updateMedication(id: number, data: Partial<HospitalMedication>) {
  return http.put<HospitalMedication>(`/hospital/medications/${id}`, data)
}

export function deleteMedication(id: number) {
  return http.delete<{ deleted: boolean }>(`/hospital/medications/${id}`)
}

export function createMedLog(data: {
  medicationId: number
  takenAt?: number
  note?: string
  reaction?: string
}) {
  return http.post<HospitalMedLog>('/hospital/med-logs', data)
}

export function deleteMedLog(id: number) {
  return http.delete<{ deleted: boolean }>(`/hospital/med-logs/${id}`)
}
