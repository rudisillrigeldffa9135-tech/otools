import type {
  MemoAttachment,
  MemoFilter,
  MemoItem,
  MemoListResponse,
  MemoShareInfo,
  MemoStatus,
  MemoVisibility,
  SharedMemoPayload,
} from '@/pages-tools/memos/types'
import { http } from '@/http/http'

export interface MemoQuery {
  status?: MemoStatus
  filter?: MemoFilter
  day?: string
  tag?: string
  q?: string
  limit?: number
}

export interface MemoSavePayload {
  content?: string
  visibility?: MemoVisibility
  pinned?: boolean
  status?: MemoStatus
  day?: string
  attachments?: MemoAttachment[]
}

export function listMemos(query: MemoQuery = {}) {
  const params: string[] = []
  if (query.status)
    params.push(`status=${encodeURIComponent(query.status)}`)
  if (query.filter && query.filter !== 'all')
    params.push(`filter=${encodeURIComponent(query.filter)}`)
  if (query.day)
    params.push(`day=${encodeURIComponent(query.day)}`)
  if (query.tag)
    params.push(`tag=${encodeURIComponent(query.tag)}`)
  if (query.q)
    params.push(`q=${encodeURIComponent(query.q)}`)
  if (query.limit)
    params.push(`limit=${query.limit}`)
  const qs = params.length ? `?${params.join('&')}` : ''
  return http.get<MemoListResponse>(`/memos${qs}`)
}

export function exploreMemos(q = '') {
  const qs = q ? `?q=${encodeURIComponent(q)}` : ''
  return http.get<{ items: MemoItem[], total: number }>(`/memos/explore${qs}`)
}

export function createMemo(data: MemoSavePayload) {
  return http.post<MemoItem>('/memos', data)
}

export function updateMemo(id: number, data: MemoSavePayload) {
  return http.put<MemoItem>(`/memos/${id}`, data)
}

export function deleteMemo(id: number) {
  return http.delete<null>(`/memos/${id}`)
}

export function getMemoShare(id: number) {
  return http.get<MemoShareInfo>(`/memos/${id}/share`)
}

export function shareMemo(id: number, expiresIn: number, renew = false, password?: string) {
  return http.post<MemoShareInfo>(`/memos/${id}/share`, { expiresIn, renew, password })
}

export function unshareMemo(id: number) {
  return http.delete<MemoShareInfo>(`/memos/${id}/share`)
}

export function getSharedMemo(code: string, password?: string) {
  const qs = password ? `?password=${encodeURIComponent(password)}` : ''
  return http.get<SharedMemoPayload>(`/shared/memos/${encodeURIComponent(code)}${qs}`)
}

function uint8ToBase64(bytes: Uint8Array): string {
  let bin = ''
  for (let i = 0; i < bytes.length; i++)
    bin += String.fromCharCode(bytes[i])
  return btoa(bin)
}

export function uploadMemoImage(bytes: Uint8Array, mime: string) {
  return http.post<MemoAttachment>('/memos/images', {
    base64: uint8ToBase64(bytes),
    mime,
  })
}

export function deleteMemoImage(key: string) {
  return http.delete<null>(`/memos/image?key=${encodeURIComponent(key)}`)
}

export function fetchMemoImageObjectUrl(key: string, mime = 'image/jpeg'): Promise<string> {
  return new Promise((resolve, reject) => {
    uni.request({
      url: `/memos/image?key=${encodeURIComponent(key)}`,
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
