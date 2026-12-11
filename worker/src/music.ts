import type { DriveNodeRow } from './drive'
import type { Env } from './lib'
import { requireUser } from './auth'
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

  const res = await fetch(target.toString(), {
    method,
    headers,
    body: method === 'POST' && body.body !== undefined
      ? (typeof body.body === 'string' ? body.body : JSON.stringify(body.body))
      : undefined,
    signal: AbortSignal.timeout(10000),
  })

  const text = await res.text()
  let parsedBody: unknown = text
  try {
    parsedBody = JSON.parse(text)
  }
  catch {}

  return {
    statusCode: res.status,
    body: parsedBody,
    rawBody: text,
  }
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
