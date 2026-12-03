import { http } from '@/http/http'
import { useTokenStore } from '@/store/token'
import { getEnvBaseUrl } from '@/utils'
import { getShareOrigin } from '@/utils/site'

export interface IImageSummary {
  code: string
  name: string
  ext: string
  mime: string
  size: number
  width: number
  height: number
  views: number
  /** 如 /i/x9K2mP.webp */
  urlPath: string
  /** 秒级时间戳；null 表示永久有效 */
  expiresAt: number | null
  createdAt: number
  deduplicated?: boolean
}

export interface IImageListResult {
  items: IImageSummary[]
  total: number
  usedCount: number
  usedBytes: number
  maxCount: number
  maxBytes: number
}

export type LinkFormat = 'url' | 'markdown' | 'html' | 'bbcode'

/** 常用有效期（秒）：0 表示永久 */
export const IMAGE_TTLS = [0, 86400, 7 * 86400, 30 * 86400] as const
export const MAX_IMAGE_SIZE = 20 * 1024 * 1024
export const MAX_MP_IMAGE_SIZE = 10 * 1024 * 1024

export function listImages(params?: { q?: string, limit?: number, offset?: number }) {
  return http.get<IImageListResult>('/images', params)
}

export function updateImage(code: string, data: { name?: string, expiresIn?: number }) {
  return http.put<IImageSummary>(`/images/${encodeURIComponent(code)}`, data)
}

export function deleteImage(code: string) {
  return http.delete<null>(`/images/${encodeURIComponent(code)}`)
}

/** 把 /i/<code>.<ext> 转成可直接外链访问的完整 URL（优先使用外链域名） */
export function imageUrl(urlPath: string) {
  const origin = getShareOrigin()
  if (origin)
    return `${origin}${urlPath}`
  const base = getEnvBaseUrl() || ''
  if (/^https?:\/\//.test(base))
    return new URL(urlPath, base).href
  return urlPath
}

/** 上传接口地址（含 query），H5 XHR 直传使用 */
export function imageUploadUrl(query: Record<string, string | number>) {
  const qs = Object.entries(query)
    .filter(([, v]) => v !== '' && v !== undefined)
    .map(([k, v]) => `${k}=${encodeURIComponent(String(v))}`)
    .join('&')
  return `${getEnvBaseUrl()}/images${qs ? `?${qs}` : ''}`
}

export function authHeader(): Record<string, string> {
  const token = useTokenStore().updateNowTime().validToken
  return token ? { Authorization: `Bearer ${token}` } : {}
}

/** 按指定格式生成外链文本 */
export function formatImageLink(url: string, name: string, format: LinkFormat) {
  const safeName = name.replace(/[[\]()"<>]/g, '') || 'image'
  switch (format) {
    case 'markdown':
      return `![${safeName}](${url})`
    case 'html':
      return `<img src="${url}" alt="${safeName}" />`
    case 'bbcode':
      return `[img]${url}[/img]`
    default:
      return url
  }
}
