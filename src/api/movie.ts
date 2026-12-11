import { http } from '@/http/http'

export interface IMovieSource {
  id: number
  name: string
  api_url: string
  site_key: string
  enabled: number
  created_at: number
}

export interface IMoviePoolItem {
  id: number
  name: string
  api_url: string
  repo_url: string
  status: 'ok' | 'fail' | 'pending'
  latency_ms: number
  last_checked_at: number
}

export interface IMovieHistoryItem {
  id: number
  source_id: number
  api_url: string
  vod_id: string
  vod_name: string
  vod_pic: string
  episode_name: string
  episode_url: string
  progress_sec: number
  updated_at: number
}

export interface ICmsVodItem {
  vod_id: number | string
  vod_name: string
  vod_pic?: string
  vod_remarks?: string
  type_name?: string
  vod_year?: string
  vod_area?: string
  vod_actor?: string
  vod_content?: string
  vod_play_from?: string
  vod_play_url?: string
}

export function listMovieSources() {
  return http.get<IMovieSource[]>('/movie/sources')
}

export function importMovieSources(content: string, mode: 'auto' | 'cms' = 'auto', name = '') {
  return http.post<{
    imported: number
    totalParsed: number
    lives?: Array<{ name: string, url: string }>
    parses?: Array<{ name: string, type: number, url: string }>
  }>('/movie/sources/import', { content, mode, name })
}

export function fetchLiveChannels(url: string) {
  return http.get<Array<{ group: string, name: string, url: string }>>('/movie/live', { url })
}

export function toggleMovieSource(id: number, enabled: boolean) {
  return http.put<{ ok: boolean }>(`/movie/sources/${id}`, { enabled })
}

export function deleteMovieSource(id: number) {
  return http.delete<null>(`/movie/sources/${id}`)
}

export function queryCmsProxy(params: { api: string, ac?: string, t?: string | number, pg?: number, ids?: string | number, wd?: string }) {
  return http.get<{
    code?: number
    page?: number
    pagecount?: number
    class?: Array<{ type_id: number | string, type_name: string }>
    list?: ICmsVodItem[]
  }>('/movie/proxy', params as Record<string, string | number>)
}

export function listMoviePool() {
  return http.get<IMoviePoolItem[]>('/movie/pool')
}

export function syncMoviePool() {
  return http.post<{ synced: number, probed: number, okCount: number }>('/movie/pool/sync')
}

export function listMovieHistory() {
  return http.get<IMovieHistoryItem[]>('/movie/history')
}

export function saveMovieHistory(payload: {
  sourceId?: number
  apiUrl: string
  vodId: string
  vodName: string
  vodPic?: string
  episodeName?: string
  episodeUrl?: string
  progressSec?: number
}) {
  return http.post<{ ok: boolean }>('/movie/history', payload)
}

export function saveMovieToDrive(url: string, name: string) {
  return http.post<{ ok: boolean, folderName: string, fileName: string, provider: string }>('/movie/save-to-drive', { url, name })
}
