import type { DriveNodeRow } from './drive'
import type { Env } from './lib'
import { requireUser } from './auth'
import { createDirNode, driveObjectKey, sanitizeDriveName, sanitizeMime } from './drive'
import { ApiError, now, readJson, str } from './lib'
import { assertSafeHttpUrl } from './storage/net-guard'
import { resolveTargetProviderForUser, storageDelete, storagePut } from './storage/router'

const KEY_MOVIE_POOL_PROBE_AT = 'movie_pool_last_probe'

export interface ParsedTvboxSite {
  name: string
  apiUrl: string
  siteKey: string
}

/** 解析 TVBox 单仓 JSON 或多仓文本中的标准苹果 CMS v10 站点 */
export function extractTvboxSites(rawText: string): ParsedTvboxSite[] {
  const cleaned = rawText
    .replace(/^\s*\/\/.*$/gm, '')
    .replace(/\/\*[\s\S]*?\*\//g, '')
    .trim()
  let parsed: any
  try {
    parsed = JSON.parse(cleaned)
  }
  catch {
    return []
  }

  const out: ParsedTvboxSite[] = []
  const seen = new Set<string>()
  const sites = Array.isArray(parsed?.sites) ? parsed.sites : (Array.isArray(parsed) ? parsed : [])

  for (const s of sites) {
    if (!s || typeof s !== 'object')
      continue
    const api = String(s.api || '').trim()
    if (!/^https?:\/\/.+/.test(api))
      continue
    // 重点收录标准苹果 CMS JSON/XML 接口（type 0/1/'cms' 或包含 provide/vod）
    const t = s.type
    const isCms = t === 0 || t === 1 || t === 'cms' || /\/provide\/vod/i.test(api)
    if (!isCms)
      continue
    if (seen.has(api))
      continue
    seen.add(api)
    out.push({
      name: String(s.name || s.key || '未命名影视源').slice(0, 60),
      apiUrl: api,
      siteKey: String(s.key || '').slice(0, 60),
    })
  }
  return out
}

export async function listMovieSources(req: Request, env: Env) {
  const user = await requireUser(req, env)
  const { results } = await env.DB.prepare(
    'SELECT * FROM movie_sources WHERE user_id = ? ORDER BY enabled DESC, sort_order ASC, id DESC',
  ).bind(user.id).all()
  return results
}

export async function importMovieSources(req: Request, env: Env) {
  const user = await requireUser(req, env)
  const body = await readJson(req)
  const mode = str(body.mode, 'mode', { max: 20 }) || 'auto'
  const raw = str(body.content, '源地址或配置内容', { required: true, max: 500_000 }).trim()

  let candidates: ParsedTvboxSite[] = []

  if (mode === 'cms' || (/^https?:\/\//i.test(raw) && /\/provide\/vod/i.test(raw))) {
    assertSafeHttpUrl(raw, '影视源接口')
    candidates = [{
      name: str(body.name, '名称', { max: 60 }) || new URL(raw).hostname,
      apiUrl: raw,
      siteKey: '',
    }]
  }
  else if (/^https?:\/\//i.test(raw)) {
    const url = assertSafeHttpUrl(raw, 'TVBox 订阅地址')
    const res = await fetch(url.toString(), {
      headers: { 'User-Agent': 'okhttp/4.12.0' },
    })
    if (!res.ok)
      throw new ApiError(502, `拉取 TVBox 订阅失败（HTTP ${res.status}）`)
    const text = await res.text()
    const json = (() => {
      try {
        return JSON.parse(text.replace(/^\s*\/\/.*$/gm, ''))
      }
      catch {
        return null
      }
    })()

    // 若为多仓订阅（urls 数组），拉取前 3 个子仓
    if (Array.isArray(json?.urls)) {
      for (const item of json.urls.slice(0, 3)) {
        const subUrl = String(item?.url || '').trim()
        if (!/^https?:\/\//i.test(subUrl))
          continue
        try {
          assertSafeHttpUrl(subUrl)
          const subRes = await fetch(subUrl, { headers: { 'User-Agent': 'okhttp/4.12.0' } })
          if (subRes.ok)
            candidates.push(...extractTvboxSites(await subRes.text()))
        }
        catch {}
      }
    }
    else {
      candidates = extractTvboxSites(text)
    }
  }
  else {
    candidates = extractTvboxSites(raw)
  }

  if (!candidates.length)
    throw new ApiError(400, '未解析到可用的 TVBox / 苹果 CMS 影视源（需包含 /provide/vod 接口）')

  const t = now()
  let added = 0
  for (const item of candidates.slice(0, 50)) {
    try {
      assertSafeHttpUrl(item.apiUrl)
    }
    catch {
      continue
    }
    const exists = await env.DB.prepare(
      'SELECT id FROM movie_sources WHERE user_id = ? AND api_url = ?',
    ).bind(user.id, item.apiUrl).first()
    if (exists)
      continue
    await env.DB.prepare(
      'INSERT INTO movie_sources (user_id, name, api_url, site_key, enabled, sort_order, created_at) VALUES (?, ?, ?, ?, 1, 0, ?)',
    ).bind(user.id, item.name, item.apiUrl, item.siteKey, t).run()
    added++
  }

  return { imported: added, totalParsed: candidates.length }
}

export async function toggleMovieSource(req: Request, env: Env, params: Record<string, string>) {
  const user = await requireUser(req, env)
  const id = Number(params.id)
  const body = await readJson(req)
  const enabled = body.enabled ? 1 : 0
  await env.DB.prepare('UPDATE movie_sources SET enabled = ? WHERE id = ? AND user_id = ?')
    .bind(enabled, id, user.id)
    .run()
  return { ok: true }
}

export async function deleteMovieSource(req: Request, env: Env, params: Record<string, string>) {
  const user = await requireUser(req, env)
  await env.DB.prepare('DELETE FROM movie_sources WHERE id = ? AND user_id = ?')
    .bind(Number(params.id), user.id)
    .run()
  return null
}

/** 代理请求苹果 CMS v10 接口，带 SSRF 防护与 5 分钟 D1 缓存 */
export async function movieProxy(req: Request, env: Env) {
  await requireUser(req, env)
  const url = new URL(req.url)
  const api = url.searchParams.get('api') || ''
  const target = assertSafeHttpUrl(api, '影视源接口')

  const passParams = ['ac', 't', 'pg', 'ids', 'wd']
  for (const k of passParams) {
    const v = url.searchParams.get(k)
    if (v !== null && v !== '')
      target.searchParams.set(k, v)
  }
  if (!target.searchParams.has('ac'))
    target.searchParams.set('ac', 'list')

  const cacheKey = `movie:${target.toString()}`
  const t = now()
  const cached = await env.DB.prepare('SELECT value, expires_at FROM cache WHERE key = ?')
    .bind(cacheKey)
    .first<{ value: string, expires_at: number }>()
    .catch(() => null)
  if (cached && cached.expires_at > t)
    return JSON.parse(cached.value)

  const res = await fetch(target.toString(), {
    headers: { 'User-Agent': 'Mozilla/5.0 (compatible; OTools/1.0)', 'Accept': 'application/json, text/plain, */*' },
    signal: AbortSignal.timeout(8000),
  })
  if (!res.ok)
    throw new ApiError(502, `影视源返回异常（HTTP ${res.status}）`)

  const text = await res.text()
  let data: unknown
  try {
    data = JSON.parse(text)
  }
  catch {
    throw new ApiError(502, '该影视源未返回标准 JSON 数据')
  }

  await env.DB.prepare(
    `INSERT INTO cache (key, value, expires_at) VALUES (?, ?, ?)
     ON CONFLICT(key) DO UPDATE SET value = excluded.value, expires_at = excluded.expires_at`,
  ).bind(cacheKey, JSON.stringify(data), t + 300).run().catch(() => {})

  return data
}

async function probeSingleCmsSite(apiUrl: string): Promise<{ ok: boolean, latencyMs: number }> {
  const start = Date.now()
  try {
    const target = assertSafeHttpUrl(apiUrl)
    target.searchParams.set('ac', 'list')
    const res = await fetch(target.toString(), {
      headers: { 'User-Agent': 'Mozilla/5.0' },
      signal: AbortSignal.timeout(5000),
    })
    if (!res.ok)
      return { ok: false, latencyMs: Date.now() - start }
    const json = await res.json().catch(() => null) as { list?: unknown[], class?: unknown[], code?: number } | null
    const valid = Boolean(json && (Array.isArray(json.list) || Array.isArray(json.class)))
    return { ok: valid, latencyMs: Date.now() - start }
  }
  catch {
    return { ok: false, latencyMs: Date.now() - start }
  }
}

export async function listMoviePool(req: Request, env: Env) {
  await requireUser(req, env)
  const { results } = await env.DB.prepare(
    `SELECT * FROM movie_source_pool ORDER BY CASE status WHEN 'ok' THEN 0 WHEN 'pending' THEN 1 ELSE 2 END, latency_ms ASC, id DESC LIMIT 100`,
  ).all()
  return results
}

export async function syncAndProbeMoviePool(env: Env, force = false): Promise<{ synced: number, probed: number, okCount: number }> {
  const t = now()
  if (!force) {
    const last = await env.DB.prepare('SELECT value FROM site_settings WHERE key = ?')
      .bind(KEY_MOVIE_POOL_PROBE_AT)
      .first<{ value: string }>()
      .catch(() => null)
    if (last && t - Number(last.value) < 6 * 3600)
      return { synced: 0, probed: 0, okCount: 0 }
  }

  let synced = 0
  if (force) {
    // 从 GitHub 搜索 TVBox 开源仓库并抓取常见订阅文件
    try {
      const ghRes = await fetch('https://api.github.com/search/repositories?q=tvbox+json&sort=stars&per_page=5', {
        headers: { 'User-Agent': 'otools-worker/1.0', 'Accept': 'application/vnd.github+json' },
        signal: AbortSignal.timeout(6000),
      })
      if (ghRes.ok) {
        const ghJson = await ghRes.json() as { items?: Array<{ full_name: string, default_branch: string, html_url: string }> }
        const candidates = ['tvbox.json', 'config.json', 'api.json', 'jsm.json']
        for (const repo of ghJson.items || []) {
          for (const file of candidates) {
            const rawUrl = `https://raw.githubusercontent.com/${repo.full_name}/${repo.default_branch || 'main'}/${file}`
            const r = await fetch(rawUrl, { signal: AbortSignal.timeout(4000) }).catch(() => null)
            if (!r?.ok)
              continue
            const sites = extractTvboxSites(await r.text())
            for (const s of sites.slice(0, 15)) {
              try {
                assertSafeHttpUrl(s.apiUrl)
                await env.DB.prepare(
                  `INSERT OR IGNORE INTO movie_source_pool (name, api_url, repo_url, status, created_at)
                   VALUES (?, ?, ?, 'pending', ?)`,
                ).bind(s.name, s.apiUrl, repo.html_url, t).run()
                synced++
              }
              catch {}
            }
            if (sites.length)
              break
          }
        }
      }
    }
    catch {}
  }

  const { results: rows } = await env.DB.prepare(
    'SELECT id, api_url, fail_count FROM movie_source_pool ORDER BY last_checked_at ASC LIMIT 12',
  ).all<{ id: number, api_url: string, fail_count: number }>()

  let okCount = 0
  for (const row of rows) {
    const res = await probeSingleCmsSite(row.api_url)
    if (res.ok)
      okCount++
    await env.DB.prepare(
      `UPDATE movie_source_pool SET status = ?, latency_ms = ?, last_checked_at = ?, fail_count = ? WHERE id = ?`,
    ).bind(res.ok ? 'ok' : 'fail', res.latencyMs, t, res.ok ? 0 : row.fail_count + 1, row.id).run()
  }

  await env.DB.prepare(
    `INSERT INTO site_settings (key, value, updated_at) VALUES (?, ?, ?)
     ON CONFLICT(key) DO UPDATE SET value = excluded.value, updated_at = excluded.updated_at`,
  ).bind(KEY_MOVIE_POOL_PROBE_AT, String(t), t).run()

  return { synced, probed: rows.length, okCount }
}

export async function syncMoviePoolEndpoint(req: Request, env: Env) {
  await requireUser(req, env)
  return syncAndProbeMoviePool(env, true)
}

export async function listMovieHistory(req: Request, env: Env) {
  const user = await requireUser(req, env)
  const { results } = await env.DB.prepare(
    'SELECT * FROM movie_history WHERE user_id = ? ORDER BY updated_at DESC LIMIT 30',
  ).bind(user.id).all()
  return results
}

export async function saveMovieHistory(req: Request, env: Env) {
  const user = await requireUser(req, env)
  const body = await readJson(req)
  const apiUrl = str(body.apiUrl, 'apiUrl', { required: true, max: 500 })
  const vodId = str(body.vodId, 'vodId', { required: true, max: 64 })
  const vodName = str(body.vodName, 'vodName', { required: true, max: 200 })
  const vodPic = str(body.vodPic, 'vodPic', { max: 500 })
  const episodeName = str(body.episodeName, 'episodeName', { max: 100 })
  const episodeUrl = str(body.episodeUrl, 'episodeUrl', { max: 1000 })
  const progressSec = Math.max(0, Math.floor(Number(body.progressSec || 0)))
  const t = now()

  await env.DB.prepare(
    `INSERT INTO movie_history (user_id, source_id, api_url, vod_id, vod_name, vod_pic, episode_name, episode_url, progress_sec, updated_at)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
     ON CONFLICT(user_id, api_url, vod_id) DO UPDATE SET
       episode_name = excluded.episode_name,
       episode_url = excluded.episode_url,
       progress_sec = excluded.progress_sec,
       updated_at = excluded.updated_at`,
  ).bind(user.id, Number(body.sourceId || 0), apiUrl, vodId, vodName, vodPic, episodeName, episodeUrl, progressSec, t).run()
  return { ok: true }
}

export async function saveMovieToDrive(req: Request, env: Env) {
  const user = await requireUser(req, env)
  const body = await readJson(req)
  const rawUrl = str(body.url, '视频直链', { required: true, max: 1000 })
  const name = sanitizeDriveName(str(body.name, '文件名', { required: true, max: 200 }))
  const target = assertSafeHttpUrl(rawUrl, '视频直链')

  const res = await fetch(target.toString(), { signal: AbortSignal.timeout(25000) })
  if (!res.ok || !res.body)
    throw new ApiError(502, `拉取视频失败（HTTP ${res.status}）`)
  const len = Number(res.headers.get('Content-Length') || 0)
  if (len > 50 * 1024 * 1024)
    throw new ApiError(413, '离线转存单文件上限 50 MB，请直接复制链接使用外部下载器')
  const buf = new Uint8Array(await res.arrayBuffer())
  if (buf.byteLength > 50 * 1024 * 1024)
    throw new ApiError(413, '离线转存单文件上限 50 MB')

  const folderName = '影视收藏'
  let folder = await env.DB.prepare(
    'SELECT id FROM drive_nodes WHERE user_id = ? AND parent_id = 0 AND name = ? AND is_dir = 1 AND trashed_at = 0',
  ).bind(user.id, folderName).first<{ id: number }>()
  if (!folder) {
    const dir = await createDirNode(env, user.id, 0, folderName)
    folder = { id: dir.id }
  }

  const mime = sanitizeMime(res.headers.get('Content-Type') || 'video/mp4')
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
