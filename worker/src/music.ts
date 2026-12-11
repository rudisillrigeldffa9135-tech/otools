import type { DriveNodeRow } from './drive'
import type { Env } from './lib'
import { requireUser, requireUserOrQueryToken } from './auth'
import { createDirNode, driveObjectKey, sanitizeDriveName, sanitizeMime } from './drive'
import { ApiError, now, readJson, str } from './lib'
import { assertSafeHttpUrl } from './storage/net-guard'
import { resolveTargetProviderForUser, storageDelete, storagePut } from './storage/router'

const KEY_MUSIC_POOL_PROBE_AT = 'music_pool_last_probe'

export interface LxSourceMeta {
  name: string
  version: string
  author: string
  description: string
}

/** 解析洛雪音乐自定义音源脚本头部 @name / @version / @author / @description */
export function parseLxSourceHeader(script: string): LxSourceMeta {
  const getTag = (tag: string) => {
    const m = script.match(new RegExp(`@${tag}\\s+([^\\r\\n*]+)`, 'i'))
    return m ? m[1].trim().slice(0, 120) : ''
  }
  return {
    name: getTag('name') || '未命名音源',
    version: getTag('version') || '1.0.0',
    author: getTag('author') || '',
    description: getTag('description') || '',
  }
}

export function looksLikeLxScript(script: string): boolean {
  return /globalThis\.lx|EVENT_NAMES|musicUrl/i.test(script) && script.length >= 60
}

export async function listMusicSources(req: Request, env: Env) {
  const user = await requireUser(req, env)
  const { results } = await env.DB.prepare(
    'SELECT * FROM music_sources WHERE user_id = ? ORDER BY enabled DESC, id DESC',
  ).bind(user.id).all()
  return results
}

export async function importMusicSource(req: Request, env: Env) {
  const user = await requireUser(req, env)
  const body = await readJson(req)
  const raw = str(body.content, '音源脚本或 URL', { required: true, max: 500_000 }).trim()
  let script = raw
  let sourceUrl = ''

  if (/^https?:\/\//i.test(raw)) {
    const url = assertSafeHttpUrl(raw, '音源脚本地址')
    sourceUrl = url.toString()
    const res = await fetch(sourceUrl, { signal: AbortSignal.timeout(8000) })
    if (!res.ok)
      throw new ApiError(502, `拉取音源脚本失败（HTTP ${res.status}）`)
    script = await res.text()
  }

  if (!looksLikeLxScript(script))
    throw new ApiError(400, '脚本不符合洛雪音乐（LX Music）自定义音源格式')

  const meta = parseLxSourceHeader(script)
  const name = str(body.name, '音源名称', { max: 80 }) || meta.name
  const t = now()
  const row = await env.DB.prepare(
    `INSERT INTO music_sources (user_id, name, version, author, source_url, script, enabled, created_at)
     VALUES (?, ?, ?, ?, ?, ?, 1, ?) RETURNING *`,
  ).bind(user.id, name, meta.version, meta.author, sourceUrl, script, t).first()
  return row
}

export async function toggleMusicSource(req: Request, env: Env, params: Record<string, string>) {
  const user = await requireUser(req, env)
  const body = await readJson(req)
  await env.DB.prepare('UPDATE music_sources SET enabled = ? WHERE id = ? AND user_id = ?')
    .bind(body.enabled ? 1 : 0, Number(params.id), user.id)
    .run()
  return { ok: true }
}

export async function deleteMusicSource(req: Request, env: Env, params: Record<string, string>) {
  const user = await requireUser(req, env)
  await env.DB.prepare('DELETE FROM music_sources WHERE id = ? AND user_id = ?')
    .bind(Number(params.id), user.id)
    .run()
  return null
}

/** 代理 LX 沙箱发起的 lx.request(...) HTTP 请求，解决跨域与 Referer 限制 */
export async function musicProxy(req: Request, env: Env) {
  await requireUser(req, env)
  const body = await readJson(req)
  const rawUrl = str(body.url, 'url', { required: true, max: 2000 })
  const target = assertSafeHttpUrl(rawUrl, '请求地址')
  const method = String(body.method || 'GET').toUpperCase()
  if (!['GET', 'POST', 'HEAD'].includes(method))
    throw new ApiError(400, '不支持的请求方法')

  const headers = new Headers()
  if (body.headers && typeof body.headers === 'object') {
    for (const [k, v] of Object.entries(body.headers as Record<string, unknown>)) {
      const lower = k.toLowerCase()
      if (lower === 'host' || lower === 'cookie' || lower === 'authorization')
        continue
      if (typeof v === 'string')
        headers.set(k, v)
    }
  }
  if (!headers.has('User-Agent'))
    headers.set('User-Agent', 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36')

  let reqBody: string | undefined
  if (method === 'POST' && body.body !== undefined) {
    if (typeof body.body === 'string') {
      reqBody = body.body
    }
    else if (body.isForm && body.body && typeof body.body === 'object') {
      const params = new URLSearchParams()
      for (const [k, v] of Object.entries(body.body as Record<string, unknown>))
        params.append(k, String(v ?? ''))
      reqBody = params.toString()
      if (!headers.has('Content-Type'))
        headers.set('Content-Type', 'application/x-www-form-urlencoded')
    }
    else {
      reqBody = JSON.stringify(body.body)
      if (!headers.has('Content-Type'))
        headers.set('Content-Type', 'application/json')
    }
  }

  const res = await fetch(target.toString(), {
    method,
    headers,
    body: reqBody,
    signal: AbortSignal.timeout(12000),
  })

  const text = await res.text()
  let parsedBody: unknown = text
  try {
    parsedBody = JSON.parse(text)
  }
  catch {}

  return {
    statusCode: res.status,
    headers: Object.fromEntries(res.headers.entries()),
    body: parsedBody,
    rawBody: text,
  }
}

/** 代理音频流（解决 http:// 混合内容拦截、Range 拖动与 Referer 防盗链） */
export async function musicStream(req: Request, env: Env) {
  await requireUserOrQueryToken(req, env)
  const url = new URL(req.url)
  const rawUrl = url.searchParams.get('url') || ''
  const target = assertSafeHttpUrl(rawUrl, '音频流地址')

  const headers = new Headers()
  headers.set('User-Agent', 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36')
  if (target.hostname.includes('kuwo.cn'))
    headers.set('Referer', 'https://www.kuwo.cn/')
  else if (target.hostname.includes('163.com') || target.hostname.includes('126.net'))
    headers.set('Referer', 'https://music.163.com/')
  else if (target.hostname.includes('kugou.com'))
    headers.set('Referer', 'https://www.kugou.com/')
  const range = req.headers.get('Range')
  if (range)
    headers.set('Range', range)

  const upstream = await fetch(target.toString(), {
    headers,
    signal: AbortSignal.timeout(25000),
  })
  if (!upstream.ok && upstream.status !== 206)
    throw new ApiError(502, `拉取音频流失败（HTTP ${upstream.status}）`)

  const respHeaders = new Headers()
  for (const h of ['Content-Type', 'Content-Length', 'Content-Range', 'Accept-Ranges']) {
    const v = upstream.headers.get(h)
    if (v)
      respHeaders.set(h, v)
  }
  if (!respHeaders.has('Content-Type'))
    respHeaders.set('Content-Type', 'audio/mpeg')
  respHeaders.set('Cache-Control', 'public, max-age=3600')

  return new Response(upstream.body, {
    status: upstream.status,
    headers: respHeaders,
  })
}

export async function listMusicPool(req: Request, env: Env) {
  await requireUser(req, env)
  const { results } = await env.DB.prepare(
    `SELECT * FROM music_source_pool ORDER BY CASE status WHEN 'ok' THEN 0 WHEN 'pending' THEN 1 ELSE 2 END, latency_ms ASC, id DESC LIMIT 100`,
  ).all()
  return results
}

export async function syncAndProbeMusicPool(env: Env, force = false): Promise<{ synced: number, probed: number, okCount: number }> {
  const t = now()
  if (!force) {
    const last = await env.DB.prepare('SELECT value FROM site_settings WHERE key = ?')
      .bind(KEY_MUSIC_POOL_PROBE_AT)
      .first<{ value: string }>()
      .catch(() => null)
    if (last && t - Number(last.value) < 6 * 3600)
      return { synced: 0, probed: 0, okCount: 0 }
  }

  let synced = 0
  if (force) {
    try {
      const ghRes = await fetch('https://api.github.com/search/repositories?q=lx-music+source+in:name,description,topics&sort=stars&per_page=8', {
        headers: { 'User-Agent': 'otools-worker/1.0', 'Accept': 'application/vnd.github+json' },
        signal: AbortSignal.timeout(6000),
      })
      if (ghRes.ok) {
        const ghJson = await ghRes.json() as { items?: Array<{ full_name: string, default_branch: string, html_url: string }> }
        for (const repo of ghJson.items || []) {
          const treeRes = await fetch(`https://api.github.com/repos/${repo.full_name}/contents`, {
            headers: { 'User-Agent': 'otools-worker/1.0', 'Accept': 'application/vnd.github+json' },
            signal: AbortSignal.timeout(4000),
          }).catch(() => null)
          if (!treeRes?.ok)
            continue
          const files = await treeRes.json().catch(() => []) as Array<{ name: string, download_url?: string }>
          for (const f of Array.isArray(files) ? files : []) {
            if (!f.name.endsWith('.js') || !f.download_url)
              continue
            const scriptRes = await fetch(f.download_url, { signal: AbortSignal.timeout(4000) }).catch(() => null)
            if (!scriptRes?.ok)
              continue
            const script = await scriptRes.text()
            if (!looksLikeLxScript(script))
              continue
            const meta = parseLxSourceHeader(script)
            await env.DB.prepare(
              `INSERT OR IGNORE INTO music_source_pool (name, version, author, description, raw_url, repo_url, status, created_at)
               VALUES (?, ?, ?, ?, ?, ?, 'pending', ?)`,
            ).bind(meta.name, meta.version, meta.author, meta.description, f.download_url, repo.html_url, t).run()
            synced++
          }
        }
      }
    }
    catch {}
  }

  const { results: rows } = await env.DB.prepare(
    'SELECT id, raw_url, fail_count FROM music_source_pool ORDER BY last_checked_at ASC LIMIT 12',
  ).all<{ id: number, raw_url: string, fail_count: number }>()

  let okCount = 0
  for (const row of rows) {
    const start = Date.now()
    let ok = false
    try {
      assertSafeHttpUrl(row.raw_url)
      const res = await fetch(row.raw_url, { signal: AbortSignal.timeout(5000) })
      if (res.ok) {
        const txt = await res.text()
        ok = looksLikeLxScript(txt)
      }
    }
    catch {}
    const latency = Date.now() - start
    if (ok)
      okCount++
    await env.DB.prepare(
      'UPDATE music_source_pool SET status = ?, latency_ms = ?, last_checked_at = ?, fail_count = ? WHERE id = ?',
    ).bind(ok ? 'ok' : 'fail', latency, t, ok ? 0 : row.fail_count + 1, row.id).run()
  }

  await env.DB.prepare(
    `INSERT INTO site_settings (key, value, updated_at) VALUES (?, ?, ?)
     ON CONFLICT(key) DO UPDATE SET value = excluded.value, updated_at = excluded.updated_at`,
  ).bind(KEY_MUSIC_POOL_PROBE_AT, String(t), t).run()

  return { synced, probed: rows.length, okCount }
}

export async function syncMusicPoolEndpoint(req: Request, env: Env) {
  await requireUser(req, env)
  return syncAndProbeMusicPool(env, true)
}

export async function listMusicPlaylists(req: Request, env: Env) {
  const user = await requireUser(req, env)
  const { results } = await env.DB.prepare(
    'SELECT id, name, source, songs_json, song_count, updated_at, created_at FROM music_playlists WHERE user_id = ? ORDER BY updated_at DESC',
  ).bind(user.id).all()
  return results
}

export async function importMusicPlaylists(req: Request, env: Env) {
  const user = await requireUser(req, env)
  const body = await readJson(req)
  const lists = Array.isArray(body.lists) ? body.lists : []
  if (!lists.length)
    throw new ApiError(400, '没有可导入的歌单数据')

  const t = now()
  let importedLists = 0
  let importedSongs = 0

  for (const item of lists.slice(0, 30)) {
    const name = str(item?.name, '歌单名称', { max: 80 }) || '导入歌单'
    const songs = Array.isArray(item?.songs) ? item.songs.slice(0, 2000) : []
    if (!songs.length)
      continue
    await env.DB.prepare(
      `INSERT INTO music_playlists (user_id, name, source, songs_json, song_count, updated_at, created_at)
       VALUES (?, ?, 'lx', ?, ?, ?, ?)`,
    ).bind(user.id, name, JSON.stringify(songs), songs.length, t, t).run()
    importedLists++
    importedSongs += songs.length
  }

  return { importedLists, importedSongs }
}

export async function deleteMusicPlaylist(req: Request, env: Env, params: Record<string, string>) {
  const user = await requireUser(req, env)
  await env.DB.prepare('DELETE FROM music_playlists WHERE id = ? AND user_id = ?')
    .bind(Number(params.id), user.id)
    .run()
  return null
}

export async function saveMusicToDrive(req: Request, env: Env) {
  const user = await requireUser(req, env)
  const body = await readJson(req)
  const rawUrl = str(body.url, '音频直链', { required: true, max: 1000 })
  const name = sanitizeDriveName(str(body.name, '文件名', { required: true, max: 200 }))
  const target = assertSafeHttpUrl(rawUrl, '音频直链')

  const res = await fetch(target.toString(), { signal: AbortSignal.timeout(20000) })
  if (!res.ok || !res.body)
    throw new ApiError(502, `拉取音频失败（HTTP ${res.status}）`)
  const buf = new Uint8Array(await res.arrayBuffer())
  if (buf.byteLength > 50 * 1024 * 1024)
    throw new ApiError(413, '转存音频单文件上限 50 MB')

  const folderName = '音乐收藏'
  let folder = await env.DB.prepare(
    'SELECT id FROM drive_nodes WHERE user_id = ? AND parent_id = 0 AND name = ? AND is_dir = 1 AND trashed_at = 0',
  ).bind(user.id, folderName).first<{ id: number }>()
  if (!folder) {
    const dir = await createDirNode(env, user.id, 0, folderName)
    folder = { id: dir.id }
  }

  const mime = sanitizeMime(res.headers.get('Content-Type') || 'audio/mpeg')
  const { provider } = await resolveTargetProviderForUser(env, user, buf.byteLength)
  const key = driveObjectKey(user.id)
  const ref = await storagePut(env, provider, key, buf, { mime, fileName: name })
  const t = now()
  try {
    await env.DB.prepare(
      `INSERT INTO drive_nodes (user_id, parent_id, is_dir, name, size, mime, sha256, r2_key, storage_provider, storage_meta, trashed_at, created_at, updated_at)
       VALUES (?, ?, 0, ?, ?, ?, '', ?, ?, ?, 0, ?, ?)`,
    ).bind(user.id, folder.id, name, buf.byteLength, mime, ref.key, ref.provider, ref.meta || '', t, t).run<DriveNodeRow>()
    return { ok: true, folderName, fileName: name, provider: ref.provider }
  }
  catch (e) {
    await storageDelete(env, [ref]).catch(() => {})
    throw e
  }
}

export interface NormalizedMusicSong {
  id: string
  name: string
  singer: string
  source: 'kw' | 'kg' | 'wy'
  interval: string
  meta: Record<string, unknown>
}

function formatDurationSec(sec: number): string {
  if (!Number.isFinite(sec) || sec <= 0)
    return ''
  const s = Math.floor(sec)
  const m = Math.floor(s / 60)
  const r = s % 60
  return `${String(m).padStart(2, '0')}:${String(r).padStart(2, '0')}`
}

function stripHtmlTags(input: string): string {
  return input.replace(/<[^>]+>/g, '').trim()
}

export function normalizeKwSongs(rawList: unknown[]): NormalizedMusicSong[] {
  const out: NormalizedMusicSong[] = []
  for (const item of rawList) {
    if (!item || typeof item !== 'object')
      continue
    const r = item as Record<string, unknown>
    const rawId = String(r.MUSICRID || r.rid || r.id || '').replace(/^MUSIC_/, '').trim()
    const name = stripHtmlTags(String(r.SONGNAME || r.NAME || r.name || ''))
    if (!rawId || !name)
      continue
    const singer = stripHtmlTags(String(r.ARTIST || r.artist || '未知歌手')).replace(/&/g, '、')
    const albumName = stripHtmlTags(String(r.ALBUM || r.album || ''))
    const pic = String(r.hts_MVPIC || r.albumpic || r.pic || '')
    const duration = Number(r.DURATION || r.duration || 0)
    out.push({
      id: rawId,
      name,
      singer,
      source: 'kw',
      interval: formatDurationSec(duration),
      meta: { songId: rawId, albumName, picUrl: pic },
    })
  }
  return out
}

export function normalizeKgSongs(rawList: unknown[]): NormalizedMusicSong[] {
  const out: NormalizedMusicSong[] = []
  for (const item of rawList) {
    if (!item || typeof item !== 'object')
      continue
    const r = item as Record<string, unknown>
    const hash = String(r.FileHash || r.hash || '').trim()
    const name = stripHtmlTags(String(r.SongName || r.songname || ''))
    if (!hash || !name)
      continue
    const singer = stripHtmlTags(String(r.SingerName || r.singername || '未知歌手'))
    const albumName = stripHtmlTags(String(r.AlbumName || r.album_name || ''))
    const duration = Number(r.Duration || r.duration || 0)
    out.push({
      id: hash,
      name,
      singer,
      source: 'kg',
      interval: formatDurationSec(duration),
      meta: { songId: hash, hash, albumName },
    })
  }
  return out
}

export function normalizeWySongs(rawList: unknown[]): NormalizedMusicSong[] {
  const out: NormalizedMusicSong[] = []
  for (const item of rawList) {
    if (!item || typeof item !== 'object')
      continue
    const r = item as Record<string, unknown>
    const id = String(r.id || '').trim()
    const name = String(r.name || '').trim()
    if (!id || !name)
      continue
    const artists = Array.isArray(r.artists) ? r.artists : (Array.isArray(r.ar) ? r.ar : [])
    const singer = artists
      .map(a => (a && typeof a === 'object' ? String((a as Record<string, unknown>).name || '') : ''))
      .filter(Boolean)
      .join('、') || '未知歌手'
    const album = (r.album || r.al || {}) as Record<string, unknown>
    const albumName = String(album.name || '')
    const picUrl = String(album.picUrl || '')
    const durationMs = Number(r.duration || r.dt || 0)
    out.push({
      id,
      name,
      singer,
      source: 'wy',
      interval: formatDurationSec(Math.round(durationMs / 1000)),
      meta: { songId: id, albumName, picUrl },
    })
  }
  return out
}

export async function searchMusic(req: Request, env: Env) {
  await requireUser(req, env)
  const url = new URL(req.url)
  const kw = (url.searchParams.get('kw') || '').trim()
  const source = (url.searchParams.get('source') || 'kw') as 'kw' | 'kg' | 'wy'
  const page = Math.max(1, Math.min(20, Number(url.searchParams.get('page') || 1)))
  if (!kw)
    throw new ApiError(400, '请输入搜索关键词')

  if (source === 'kg') {
    const api = `https://songsearch.kugou.com/song_search_v2?keyword=${encodeURIComponent(kw)}&page=${page}&pagesize=20&userid=-1&clientver=&platform=WebFilter&tag=em&filter=2&iscorrection=1&privilege_filter=0`
    const res = await fetch(api, { headers: { 'User-Agent': 'Mozilla/5.0' }, signal: AbortSignal.timeout(8000) })
    const data = await res.json().catch(() => null) as { data?: { lists?: unknown[] } } | null
    return { source, list: normalizeKgSongs(data?.data?.lists || []) }
  }

  if (source === 'wy') {
    const offset = (page - 1) * 20
    const api = `https://music.163.com/api/search/get/web?s=${encodeURIComponent(kw)}&type=1&limit=20&offset=${offset}`
    const res = await fetch(api, {
      headers: { 'User-Agent': 'Mozilla/5.0', 'Referer': 'https://music.163.com/' },
      signal: AbortSignal.timeout(8000),
    })
    const data = await res.json().catch(() => null) as { result?: { songs?: unknown[] } } | null
    return { source, list: normalizeWySongs(data?.result?.songs || []) }
  }

  const api = `https://search.kuwo.cn/r.s?all=${encodeURIComponent(kw)}&ft=music&itemset=web_2013&client=kt&cluster=0&strategy=2012&encoding=utf8&rformat=json&mobi=1&vipver=1&pn=${page - 1}&rn=20`
  const res = await fetch(api, { headers: { 'User-Agent': 'Mozilla/5.0' }, signal: AbortSignal.timeout(8000) })
  const raw = await res.text()
  let parsed: { abslist?: unknown[] } | null = null
  try {
    parsed = JSON.parse(raw)
  }
  catch {
    try {
      parsed = JSON.parse(raw.replace(/'/g, '"'))
    }
    catch {
      parsed = null
    }
  }
  return { source: 'kw', list: normalizeKwSongs(parsed?.abslist || []) }
}

export async function getMusicRanks(req: Request, env: Env) {
  await requireUser(req, env)
  const url = new URL(req.url)
  const source = url.searchParams.get('source') === 'kw' ? 'kw' : 'wy'
  const cacheKey = `music_ranks_cache_${source}`
  const cached = await env.DB.prepare('SELECT value, updated_at FROM site_settings WHERE key = ?')
    .bind(cacheKey)
    .first<{ value: string, updated_at: number }>()
  const t = now()
  if (cached && t - cached.updated_at < 3600) {
    try {
      return { source, list: JSON.parse(cached.value) as NormalizedMusicSong[], cached: true }
    }
    catch {}
  }

  let list: NormalizedMusicSong[] = []
  if (source === 'wy') {
    const res = await fetch('https://music.163.com/api/playlist/detail?id=3778678', {
      headers: { 'User-Agent': 'Mozilla/5.0', 'Referer': 'https://music.163.com/' },
      signal: AbortSignal.timeout(9000),
    })
    const data = await res.json().catch(() => null) as { result?: { tracks?: unknown[] } } | null
    list = normalizeWySongs((data?.result?.tracks || []).slice(0, 30))
  }
  else {
    const res = await fetch('https://search.kuwo.cn/r.s?all=%E7%83%AD%E6%AD%8C&ft=music&itemset=web_2013&client=kt&cluster=0&strategy=2012&encoding=utf8&rformat=json&mobi=1&vipver=1&pn=0&rn=30', {
      headers: { 'User-Agent': 'Mozilla/5.0' },
      signal: AbortSignal.timeout(9000),
    })
    const raw = await res.text()
    try {
      const parsed = JSON.parse(raw) as { abslist?: unknown[] }
      list = normalizeKwSongs(parsed?.abslist || [])
    }
    catch {
      list = []
    }
  }

  if (list.length) {
    await env.DB.prepare(
      `INSERT INTO site_settings (key, value, updated_at) VALUES (?, ?, ?)
       ON CONFLICT(key) DO UPDATE SET value = excluded.value, updated_at = excluded.updated_at`,
    ).bind(cacheKey, JSON.stringify(list), t).run()
  }

  return { source, list, cached: false }
}

async function fetchKuwoLyricById(musicId: string): Promise<string> {
  const res = await fetch(`https://m.kuwo.cn/newh5/singles/songinfoandlrc?musicId=${encodeURIComponent(musicId)}&httpsStatus=1`, {
    headers: {
      'User-Agent': 'Mozilla/5.0 (iPhone; CPU iPhone OS 16_0 like Mac OS X)',
      'Referer': 'https://m.kuwo.cn/',
    },
    signal: AbortSignal.timeout(8000),
  })
  const data = await res.json().catch(() => null) as { data?: { lrclist?: Array<{ lineLyric?: string, time?: string }> } } | null
  const lines = data?.data?.lrclist || []
  return lines.map((line) => {
    const sec = Number(line.time || 0)
    const m = Math.floor(sec / 60)
    const s = (sec % 60).toFixed(2).padStart(5, '0')
    return `[${String(m).padStart(2, '0')}:${s}]${line.lineLyric || ''}`
  }).join('\n')
}

export async function getMusicLyric(req: Request, env: Env) {
  await requireUser(req, env)
  const url = new URL(req.url)
  const source = url.searchParams.get('source') || 'kw'
  const id = (url.searchParams.get('id') || '').trim().replace(/^MUSIC_/, '')
  const name = (url.searchParams.get('name') || '').trim()
  const singer = (url.searchParams.get('singer') || '').trim()
  if (!id && !name)
    throw new ApiError(400, '缺少歌曲 ID')

  if (source === 'wy' && id) {
    const res = await fetch(`https://music.163.com/api/song/lyric?id=${encodeURIComponent(id)}&lv=1&kv=1&tv=-1`, {
      headers: {
        'User-Agent': 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/124.0.0.0 Safari/537.36',
        'Referer': 'https://music.163.com/',
      },
      signal: AbortSignal.timeout(8000),
    })
    const data = await res.json().catch(() => null) as { lrc?: { lyric?: string } } | null
    if (data?.lrc?.lyric)
      return { lyric: data.lrc.lyric }
  }

  if (source === 'kg' && id) {
    const searchRes = await fetch(`https://krcs.kugou.com/search?ver=1&man=yes&client=mobi&keyword=&duration=&hash=${encodeURIComponent(id)}`, {
      headers: { 'User-Agent': 'Mozilla/5.0' },
      signal: AbortSignal.timeout(8000),
    })
    const searchData = await searchRes.json().catch(() => null) as { candidates?: Array<{ id?: string, accesskey?: string }> } | null
    const cand = searchData?.candidates?.[0]
    if (cand?.id && cand?.accesskey) {
      const dlRes = await fetch(`https://lyrics.kugou.com/download?ver=1&client=pc&id=${encodeURIComponent(cand.id)}&accesskey=${encodeURIComponent(cand.accesskey)}&fmt=lrc&charset=utf8`, {
        headers: { 'User-Agent': 'Mozilla/5.0' },
        signal: AbortSignal.timeout(8000),
      })
      const dlData = await dlRes.json().catch(() => null) as { content?: string } | null
      if (dlData?.content) {
        try {
          const bin = atob(dlData.content)
          const bytes = new Uint8Array(bin.length)
          for (let i = 0; i < bin.length; i++)
            bytes[i] = bin.charCodeAt(i)
          const decoded = new TextDecoder().decode(bytes)
          if (decoded)
            return { lyric: decoded }
        }
        catch {}
      }
    }
  }

  if (source === 'kw' && id) {
    const kwLrc = await fetchKuwoLyricById(id)
    if (kwLrc)
      return { lyric: kwLrc }
  }

  // 跨平台兜底：当网易云/酷狗/QQ/咪咕接口受限或无歌词时，按歌名+歌手从酷我匹配歌词
  if (name) {
    const q = `${name} ${singer}`.trim()
    const sRes = await fetch(`https://search.kuwo.cn/r.s?all=${encodeURIComponent(q)}&ft=music&itemset=web_2013&client=kt&cluster=0&strategy=2012&encoding=utf8&rformat=json&mobi=1&vipver=1&pn=0&rn=3`, {
      headers: { 'User-Agent': 'Mozilla/5.0' },
      signal: AbortSignal.timeout(7000),
    }).catch(() => null)
    if (sRes?.ok) {
      const raw = await sRes.text()
      try {
        const parsed = JSON.parse(raw) as { abslist?: Array<{ MUSICRID?: string }> }
        const firstId = String(parsed?.abslist?.[0]?.MUSICRID || '').replace(/^MUSIC_/, '').trim()
        if (firstId) {
          const fallbackLrc = await fetchKuwoLyricById(firstId)
          if (fallbackLrc)
            return { lyric: fallbackLrc }
        }
      }
      catch {}
    }
  }

  return { lyric: '' }
}

export async function addSongToPlaylist(req: Request, env: Env) {
  const user = await requireUser(req, env)
  const body = await readJson(req)
  const playlistId = body.playlistId ? Number(body.playlistId) : 0
  const nameInput = str(body.name, '歌单名称', { max: 80 }) || '我喜欢的音乐'
  const song = body.song as NormalizedMusicSong | undefined
  if (!song || !song.id || !song.name)
    throw new ApiError(400, '缺少歌曲信息')

  const t = now()
  let row: { id: number, name: string, songs_json: string } | null = null
  if (playlistId > 0) {
    row = await env.DB.prepare('SELECT id, name, songs_json FROM music_playlists WHERE id = ? AND user_id = ?')
      .bind(playlistId, user.id)
      .first()
  }
  else {
    row = await env.DB.prepare('SELECT id, name, songs_json FROM music_playlists WHERE user_id = ? AND name = ?')
      .bind(user.id, nameInput)
      .first()
  }

  if (!row) {
    const songs = [song]
    const res = await env.DB.prepare(
      `INSERT INTO music_playlists (user_id, name, source, songs_json, song_count, updated_at, created_at)
       VALUES (?, ?, 'lx', ?, 1, ?, ?)`,
    ).bind(user.id, nameInput, JSON.stringify(songs), t, t).run()
    return { ok: true, playlistId: res.meta.last_row_id, name: nameInput, songCount: 1 }
  }

  let songs: NormalizedMusicSong[] = []
  try {
    songs = JSON.parse(row.songs_json || '[]')
  }
  catch {
    songs = []
  }
  const exists = songs.some(s => s.id === song.id && s.source === song.source)
  if (!exists)
    songs.unshift(song)

  await env.DB.prepare('UPDATE music_playlists SET songs_json = ?, song_count = ?, updated_at = ? WHERE id = ? AND user_id = ?')
    .bind(JSON.stringify(songs.slice(0, 2000)), songs.length, t, row.id, user.id)
    .run()

  return { ok: true, playlistId: row.id, name: row.name, songCount: songs.length }
}
