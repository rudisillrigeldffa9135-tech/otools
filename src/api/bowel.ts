import type {
  BowelAttachment,
  BowelKind,
  BowelLog,
  BowelOverview,
  BristolType,
  StoolColor,
  StoolFeeling,
  UrineColor,
  UrineVolume,
} from '@/pages-tools/bowel/types'
import { http } from '@/http/http'

export interface BowelCreatePayload {
  kind: BowelKind
  day: string
  loggedAt?: number
  bristol?: BristolType
  stoolColor?: StoolColor
  feeling?: StoolFeeling
  urineColor?: UrineColor
  urineVolume?: UrineVolume
  symptoms?: string[]
  durationSec?: number
  note?: string
  attachments?: BowelAttachment[]
}

export function getBowelOverview(days = 45) {
  return http.get<BowelOverview>(`/bowel/overview?days=${days}`)
}

export function createBowelLog(data: BowelCreatePayload) {
  return http.post<BowelLog>('/bowel/logs', data)
}

export function updateBowelLog(id: number, data: Partial<BowelCreatePayload>) {
  return http.put<BowelLog>(`/bowel/logs/${id}`, data)
}

export function deleteBowelLog(id: number) {
  return http.delete<null>(`/bowel/logs/${id}`)
}

function uint8ToBase64(bytes: Uint8Array): string {
  let bin = ''
  for (let i = 0; i < bytes.length; i++)
    bin += String.fromCharCode(bytes[i])
  return btoa(bin)
}

export function uploadBowelImage(bytes: Uint8Array, mime: string) {
  return http.post<BowelAttachment>('/bowel/images', {
    base64: uint8ToBase64(bytes),
    mime,
  })
}

export function deleteBowelImage(key: string) {
  return http.delete<null>(`/bowel/image?key=${encodeURIComponent(key)}`)
}

export function fetchBowelImageObjectUrl(key: string, mime = 'image/jpeg'): Promise<string> {
  return new Promise((resolve, reject) => {
    uni.request({
      url: `/bowel/image?key=${encodeURIComponent(key)}`,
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
