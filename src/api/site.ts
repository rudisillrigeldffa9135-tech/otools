import { http } from '@/http/http'

export interface ISiteConfig {
  adminOrigin: string
  shareOrigin: string
}

export interface IAdminSiteSettings extends ISiteConfig {
  currentOrigin: string
}

export interface ISiteProbeResult {
  ok: boolean
  status: number
  reason: string
}

export function getPublicSiteConfig() {
  return http.get<ISiteConfig>('/site/config', undefined, undefined, { hideErrorToast: true })
}

export function getAdminSiteSettings() {
  return http.get<IAdminSiteSettings>('/admin/site')
}

export function updateAdminSiteSettings(data: ISiteConfig) {
  return http.put<IAdminSiteSettings>('/admin/site', data)
}

export function probeShareOrigin(origin: string) {
  return http.post<ISiteProbeResult>('/admin/site/probe', { origin }, undefined, { hideErrorToast: true })
}
