import { http } from '@/http/http'

export interface IMusicSource {
  id: number
  name: string
  version: string
  author: string
  source_url: string
  script: string
  enabled: number
  created_at: number
}

export interface IMusicPoolItem {
  id: number
  name: string
  version: string
  author: string
  description: string
  raw_url: string
  repo_url: string
  status: 'ok' | 'fail' | 'pending'
  latency_ms: number
  last_checked_at: number
}

export interface ILxSong {
  id: string
  name: string
  singer: string
  source: string
  interval?: string
  meta?: Record<string, unknown>
}

export interface IMusicPlaylist {
  id: number
  name: string
  source: string
  songs_json: string
  song_count: number
  updated_at: number
}

export function listMusicSources() {
  return http.get<IMusicSource[]>('/music/sources')
}

export function importMusicSource(content: string, name = '') {
  return http.post<IMusicSource>('/music/sources/import', { content, name })
}

export function toggleMusicSource(id: number, enabled: boolean) {
  return http.put<{ ok: boolean }>(`/music/sources/${id}`, { enabled })
}

export function deleteMusicSource(id: number) {
  return http.delete<null>(`/music/sources/${id}`)
}

export function proxyMusicRequest(payload: { url: string, method?: string, headers?: Record<string, string>, body?: unknown, isForm?: boolean }) {
  return http.post<{ statusCode: number, headers?: Record<string, string>, body: unknown, rawBody: string }>('/music/proxy', payload)
}

export function listMusicPool() {
  return http.get<IMusicPoolItem[]>('/music/pool')
}

export function syncMusicPool() {
  return http.post<{ synced: number, probed: number, okCount: number }>('/music/pool/sync')
}

export function listMusicPlaylists() {
  return http.get<IMusicPlaylist[]>('/music/playlists')
}

export function importMusicPlaylists(lists: Array<{ name: string, songs: ILxSong[] }>) {
  return http.post<{ importedLists: number, importedSongs: number }>('/music/playlists/import', { lists })
}

export function deleteMusicPlaylist(id: number) {
  return http.delete<null>(`/music/playlists/${id}`)
}

export function saveMusicToDrive(url: string, name: string) {
  return http.post<{ ok: boolean, folderName: string, fileName: string, provider: string }>('/music/save-to-drive', { url, name })
}

export function searchMusic(kw: string, source: 'kw' | 'kg' | 'wy' = 'kw', page = 1) {
  return http.get<{ source: 'kw' | 'kg' | 'wy', list: ILxSong[] }>(
    `/music/search?kw=${encodeURIComponent(kw)}&source=${source}&page=${page}`,
  )
}

export function getMusicRanks(source: 'kw' | 'wy' = 'wy') {
  return http.get<{ source: 'kw' | 'wy', list: ILxSong[], cached?: boolean }>(
    `/music/ranks?source=${source}`,
  )
}

export function getMusicLyric(source: string, id: string, name = '', singer = '') {
  return http.get<{ lyric: string }>(
    `/music/lyric?source=${encodeURIComponent(source)}&id=${encodeURIComponent(id)}&name=${encodeURIComponent(name)}&singer=${encodeURIComponent(singer)}`,
  )
}

export function addSongToPlaylist(payload: { playlistId?: number, name?: string, song: ILxSong }) {
  return http.post<{ ok: boolean, playlistId: number, name: string, songCount: number }>('/music/playlists/add-song', payload)
}
