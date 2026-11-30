import type {
  AdmissionStatus,
  EntryType,
  HospitalAdmission,
  HospitalAttachment,
  HospitalEntry,
  HospitalEntryPayloadMap,
  HospitalMedication,
  HospitalMedLog,
  HospitalOverview,
  HospitalPreset,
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

export function createHospitalPreset(data: {
  entryType: EntryType
  name: string
  payload: Record<string, unknown>
}) {
  return http.post<HospitalPreset>('/hospital/presets', data)
}

export function deleteHospitalPreset(id: number) {
  return http.delete<{ deleted: boolean }>(`/hospital/presets/${id}`)
}

function uint8ToBase64(bytes: Uint8Array): string {
  let bin = ''
  for (let i = 0; i < bytes.length; i++)
    bin += String.fromCharCode(bytes[i])
  return btoa(bin)
}

export function uploadHospitalImage(admissionId: number, bytes: Uint8Array, mime: string) {
  return http.post<HospitalAttachment>(`/hospital/images?admissionId=${admissionId}`, {
    base64: uint8ToBase64(bytes),
    mime,
  })
}

export function deleteHospitalImage(key: string) {
  return http.delete<{ deleted: boolean }>(`/hospital/image?key=${encodeURIComponent(key)}`)
}

export function purgeAdmissionImages(admissionId: number) {
  return http.post<{ purged: number }>(`/hospital/admissions/${admissionId}/purge-images`)
}

/** 通过鉴权请求拉取受保护的 R2 图片并转为本地可渲染 URL */
export function fetchHospitalImageObjectUrl(key: string, mime = 'image/jpeg'): Promise<string> {
  return new Promise((resolve, reject) => {
    uni.request({
      url: `/hospital/image?key=${encodeURIComponent(key)}`,
      method: 'GET',
      responseType: 'arraybuffer',
      success: (res) => {
        if (res.statusCode >= 200 && res.statusCode < 300 && res.data instanceof ArrayBuffer) {
          // #ifdef H5
          const blob = new Blob([res.data], { type: mime })
          resolve(URL.createObjectURL(blob))
          // #endif
          // #ifndef H5
          const b64 = uni.arrayBufferToBase64(res.data)
          resolve(`data:${mime};base64,${b64}`)
          // #endif
        }
        else {
          reject(new Error('图片加载失败'))
        }
      },
      fail: err => reject(err),
    })
  })
}
