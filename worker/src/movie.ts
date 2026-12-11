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
  siteType: number
}

export interface ParsedTvboxParse {
  name: string
  type: number
  url: string
}

export interface ParsedTvboxLive {
  name: string
  url: string
}

export interface ParsedTvboxBundle {
  sites: ParsedTvboxSite[]
  parses: ParsedTvboxParse[]
  lives: ParsedTvboxLive[]
  urls: Array<{ name: string, url: string }>
}

function hexToBytes(hex: string): Uint8Array {
  const clean = hex.replace(/[^0-9a-f]/gi, '')
  const out = new Uint8Array(Math.floor(clean.length / 2))
  for (let i = 0; i < out.length; i++)
    out[i] = Number.parseInt(clean.slice(i * 2, i * 2 + 2), 16)
  return out
}

function pad16(bytes: Uint8Array): Uint8Array {
  const out = new Uint8Array(16)
  out.set(bytes.subarray(0, 16))
  return out
}

/** 解码 TVBox 常见加密/混淆配置（图床 Base64 隐写 **xxx、纯 Base64、2423 AES-128-CBC、JSON 注释） */
export async function decodeTvboxRaw(rawInput: string): Promise<string> {
  let text = rawInput.replace(/^\uFEFF/, '').trim()

  // 1. TVBox 经典 AES-128-CBC 十六进制密文：2423<hexKey>2324<hexCipher> 或带末尾 IV
  if (/^2423[0-9a-f]+2324/i.test(text)) {
    try {
      const idx = text.toLowerCase().indexOf('2324', 4)
      const keyHex = text.slice(4, idx)
      let cipherHex = text.slice(idx + 4)
      let ivBytes = pad16(new TextEncoder().encode('2423'))
      // 部分格式末尾 32 hex 字符为 IV 或 2324 结尾
      if (cipherHex.toLowerCase().endsWith('2324'))
        cipherHex = cipherHex.slice(0, -4)
      const keyStr = new TextDecoder().decode(hexToBytes(keyHex))
      const keyBytes = pad16(new TextEncoder().encode(keyStr))
      if (keyStr.length >= 16)
        ivBytes = pad16(new TextEncoder().encode(keyStr.slice(0, 16)))
      const cryptoKey = await crypto.subtle.importKey('raw', keyBytes as unknown as BufferSource, { name: 'AES-CBC' }, false, ['decrypt'])
      const plain = await crypto.subtle.decrypt({ name: 'AES-CBC', iv: ivBytes as unknown as BufferSource }, cryptoKey, hexToBytes(cipherHex) as unknown as BufferSource)
      text = new TextDecoder().decode(plain).trim()
    }
    catch {}
  }

  // 2. 图床 Base64 隐写（含 ** 分隔符）
  const starIdx = text.indexOf('**')
  if (starIdx > 0 && starIdx < 200 && !text.trimStart().startsWith('{')) {
    try {
      const b64 = text.slice(starIdx + 2).trim()
      text = new TextDecoder().decode(Uint8Array.from(atob(b64), c => c.charCodeAt(0))).trim()
    }
    catch {}
  }

  // 3. 纯 Base64 编码 JSON
  if (!text.startsWith('{') && !text.startsWith('[') && /^[a-z0-9+/=\r\n]+$/i.test(text.slice(0, 120))) {
    try {
      const decoded = new TextDecoder().decode(Uint8Array.from(atob(text.replace(/\s+/g, '')), c => c.charCodeAt(0))).trim()
      if (decoded.startsWith('{') || decoded.startsWith('['))
        text = decoded
    }
    catch {}
  }

  // 4. 安全移除 JSON 字符串外部的 // 与 /* */ 注释（不破坏字符串内的 https://）
  let out = ''
  let inStr = false
  let esc = false
  for (let i = 0; i < text.length; i++) {
    const ch = text[i]
    const next = text[i + 1]
    if (inStr) {
      out += ch
      if (esc)
        esc = false
      else if (ch === '\\')
        esc = true
      else if (ch === '"')
        inStr = false
      continue
    }
    if (ch === '"') {
      inStr = true
      out += ch
      continue
    }
    if (ch === '/' && next === '/') {
      while (i < text.length && text[i] !== '\n')
        i++
      out += '\n'
      continue
    }
    if (ch === '/' && next === '*') {
      i += 2
      while (i < text.length && !(text[i] === '*' && text[i + 1] === '/'))
        i++
      i++
      continue
    }
    out += ch
  }

  // 清理尾随逗号
  return out.replace(/,\s*([}\]])/g, '$1').trim()
}

function resolveRelativeHttpUrl(raw: string, baseUrl?: string): string {
  const s = raw.trim()
  if (!s)
    return ''
  if (/^https?:\/\//i.test(s))
    return s
  if (baseUrl && (s.startsWith('./') || s.startsWith('../') || s.startsWith('/'))) {
    try {
      return new URL(s, baseUrl).toString()
    }
    catch {}
  }
  return s
}

/** 完整解析 TVBox 单仓 / 多仓 JSON（含 sites、parses、lives、urls） */
export async function extractTvboxBundle(rawText: string, baseUrl?: string): Promise<ParsedTvboxBundle & { skippedSpiderCount: number }> {
  const cleaned = await decodeTvboxRaw(rawText)
  let parsed: any
  try {
    parsed = JSON.parse(cleaned)
  }
  catch {
    return { sites: [], parses: [], lives: [], urls: [], skippedSpiderCount: 0 }
  }

  const sites: ParsedTvboxSite[] = []
  const seenSites = new Set<string>()
  const rawSites = Array.isArray(parsed?.sites) ? parsed.sites : (Array.isArray(parsed) ? parsed : [])
  let skippedSpiderCount = 0

  for (const s of rawSites) {
    if (!s || typeof s !== 'object')
      continue
    const api = resolveRelativeHttpUrl(String(s.api || ''), baseUrl)
    if (!/^https?:\/\/.+/.test(api)) {
      if (String(s.api || '').startsWith('csp_'))
        skippedSpiderCount++
      continue
    }
    const t = s.type
    const numType = t === 'cms' ? 1 : Number(t)
    const isSupported = numType === 0 || numType === 1 || numType === 4 || (numType === 3 && /^https?:\/\/.+/.test(api)) || /\/provide\/vod/i.test(api)
    if (!isSupported || seenSites.has(api))
      continue
    seenSites.add(api)
    sites.push({
      name: String(s.name || s.key || '未命名影视源').slice(0, 60),
      apiUrl: api,
      siteKey: String(s.key || '').slice(0, 60),
      siteType: Number.isFinite(numType) ? numType : 1,
    })
  }

  const parses: ParsedTvboxParse[] = []
  if (Array.isArray(parsed?.parses)) {
    for (const p of parsed.parses) {
      const pUrl = resolveRelativeHttpUrl(String(p?.url || ''), baseUrl)
      if (p && typeof p === 'object' && /^https?:\/\/.+/.test(pUrl)) {
        parses.push({
          name: String(p.name || '解析').slice(0, 40),
          type: Number(p.type || 0),
          url: pUrl,
        })
      }
    }
  }

  const lives: ParsedTvboxLive[] = []
  if (Array.isArray(parsed?.lives)) {
    for (const l of parsed.lives) {
      const lUrl = resolveRelativeHttpUrl(String(l?.url || ''), baseUrl)
      if (l && typeof l === 'object' && /^https?:\/\/.+/.test(lUrl)) {
        lives.push({
          name: String(l.name || '电视直播').slice(0, 40),
          url: lUrl,
        })
      }
    }
  }

  const urls: Array<{ name: string, url: string }> = []
  if (Array.isArray(parsed?.urls)) {
    for (const u of parsed.urls) {
      const subUrl = resolveRelativeHttpUrl(String(u?.url || ''), baseUrl)
      if (u && typeof u === 'object' && /^https?:\/\/.+/.test(subUrl))
        urls.push({ name: String(u.name || '子仓').slice(0, 40), url: subUrl })
    }
  }

  return { sites, parses, lives, urls, skippedSpiderCount }
}

/** 兼容同步调用：提取明文 TVBox 站点 */
export function extractTvboxSites(rawText: string): ParsedTvboxSite[] {
  const cleaned = rawText
    .replace(/^\s*\/\/.*$/gm, '')
    .replace(/\/\*[\s\S]*?\*\//g, '')
    .replace(/,\s*([}\]])/g, '$1')
    .trim()
  try {
    const parsed = JSON.parse(cleaned)
    const out: ParsedTvboxSite[] = []
    const seen = new Set<string>()
    const sites = Array.isArray(parsed?.sites) ? parsed.sites : (Array.isArray(parsed) ? parsed : [])
    for (const s of sites) {
      const api = String(s?.api || '').trim()
      if (!/^https?:\/\/.+/.test(api) || seen.has(api))
        continue
      const t = s.type
      const numType = t === 'cms' ? 1 : Number(t)
      if (numType === 0 || numType === 1 || numType === 4 || /\/provide\/vod/i.test(api)) {
        seen.add(api)
        out.push({ name: String(s.name || s.key || '未命名').slice(0, 60), apiUrl: api, siteKey: String(s.key || '').slice(0, 60), siteType: Number.isFinite(numType) ? numType : 1 })
      }
    }
    return out
  }
  catch {
    return []
  }
}

/** 将早期 type:0 苹果 CMS 返回的 XML (<rss>) 转为标准 JSON */
export function parseCmsXmlToJson(xml: string) {
  const stripCdata = (s: string) => s.replace(/<!\[CDATA\[([\s\S]*?)\]\]>/g, '$1').trim()
  const getTag = (block: string, tag: string) => {
    const m = block.match(new RegExp(`<${tag}[^>]*>([\\s\\S]*?)</${tag}>`, 'i'))
    return m ? stripCdata(m[1]) : ''
  }

  const listAttrs = xml.match(/<list([^>]*)>/i)?.[1] || ''
  const page = Number(listAttrs.match(/page=["']?(\d+)/i)?.[1] || 1)
  const pagecount = Number(listAttrs.match(/pagecount=["']?(\d+)/i)?.[1] || 1)

  const classes: Array<{ type_id: string, type_name: string }> = []
  const classBlock = xml.match(/<class>([\s\S]*?)<\/class>/i)?.[1] || ''
  for (const m of classBlock.matchAll(/<ty\s+id=["']([^"']+)["'][^>]*>([\s\S]*?)<\/ty>/gi))
    classes.push({ type_id: m[1], type_name: stripCdata(m[2]) })

  const list: Array<Record<string, unknown>> = []
  for (const m of xml.matchAll(/<video>([\s\S]*?)<\/video>/gi)) {
    const b = m[1]
    const playFroms: string[] = []
    const playUrls: string[] = []
    for (const dd of b.matchAll(/<dd\s+flag=["']([^"']+)["'][^>]*>([\s\S]*?)<\/dd>/gi)) {
      playFroms.push(dd[1])
      playUrls.push(stripCdata(dd[2]))
    }
    list.push({
      vod_id: getTag(b, 'id'),
      vod_name: getTag(b, 'name'),
      vod_pic: getTag(b, 'pic'),
      vod_remarks: getTag(b, 'note'),
      type_name: getTag(b, 'type'),
      vod_year: getTag(b, 'year'),
      vod_area: getTag(b, 'area'),
      vod_actor: getTag(b, 'actor'),
      vod_content: getTag(b, 'des'),
      vod_play_from: playFroms.join('$$$'),
      vod_play_url: playUrls.join('$$$'),
    })
  }

  return { code: 1, page, pagecount, class: classes, list }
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
  let lives: ParsedTvboxLive[] = []
  let parses: ParsedTvboxParse[] = []
  let skippedSpiderCount = 0

  if (mode === 'cms' || (/^https?:\/\//i.test(raw) && /\/provide\/vod/i.test(raw))) {
    assertSafeHttpUrl(raw, '影视源接口')
    candidates = [{
      name: str(body.name, '名称', { max: 60 }) || new URL(raw).hostname,
      apiUrl: raw,
      siteKey: '',
      siteType: 1,
    }]
  }
  else if (/^https?:\/\//i.test(raw)) {
    const url = assertSafeHttpUrl(raw, 'TVBox 订阅地址')
    const res = await fetch(url.toString(), {
      headers: { 'User-Agent': 'okhttp/4.12.0' },
      signal: AbortSignal.timeout(10000),
    })
    if (!res.ok)
      throw new ApiError(502, `拉取 TVBox 订阅失败（HTTP ${res.status}）`)
    const text = await res.text()
    const bundle = await extractTvboxBundle(text, url.toString())
    lives = bundle.lives
    parses = bundle.parses
    skippedSpiderCount = bundle.skippedSpiderCount

    if (bundle.urls.length) {
      for (const item of bundle.urls.slice(0, 5)) {
        try {
          assertSafeHttpUrl(item.url)
          const subRes = await fetch(item.url, { headers: { 'User-Agent': 'okhttp/4.12.0' }, signal: AbortSignal.timeout(6000) })
          if (subRes.ok) {
            const subBundle = await extractTvboxBundle(await subRes.text(), item.url)
            candidates.push(...subBundle.sites)
            lives.push(...subBundle.lives)
            parses.push(...subBundle.parses)
            skippedSpiderCount += subBundle.skippedSpiderCount
          }
        }
        catch {}
      }
    }
    else {
      candidates = bundle.sites
    }
  }
  else {
    const bundle = await extractTvboxBundle(raw)
    candidates = bundle.sites
    lives = bundle.lives
    parses = bundle.parses
    skippedSpiderCount = bundle.skippedSpiderCount
  }

  if (!candidates.length && !lives.length) {
    if (skippedSpiderCount > 0)
      throw new ApiError(400, `该配置仅包含 ${skippedSpiderCount} 个安卓端专用的 csp_ JAR 爬虫源，网页/Worker 端暂不支持运行 JAR 字节码，请导入 CMS / T4 / 直播源`)
    throw new ApiError(400, '未解析到可用的 TVBox / 苹果 CMS / T4 影视源或直播源')
  }

  const t = now()
  let added = 0
  for (const item of candidates.slice(0, 80)) {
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

  return { imported: added, totalParsed: candidates.length, lives: lives.slice(0, 20), parses: parses.slice(0, 20) }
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

/** 代理请求苹果 CMS v10 / T4 接口（自动兼容 JSON 与 XML），带 SSRF 防护与 5 分钟缓存 */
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
    headers: { 'User-Agent': 'okhttp/4.12.0', 'Accept': 'application/json, text/xml, text/plain, */*' },
    signal: AbortSignal.timeout(8000),
  })
  if (!res.ok)
    throw new ApiError(502, `影视源返回异常（HTTP ${res.status}）`)

  const text = (await res.text()).trim()
  let data: unknown
  if (text.startsWith('<')) {
    data = parseCmsXmlToJson(text)
  }
  else {
    try {
      data = JSON.parse(text)
    }
    catch {
      throw new ApiError(502, '该影视源未返回标准 JSON/XML 数据')
    }
  }

  await env.DB.prepare(
    `INSERT INTO cache (key, value, expires_at) VALUES (?, ?, ?)
     ON CONFLICT(key) DO UPDATE SET value = excluded.value, expires_at = excluded.expires_at`,
  ).bind(cacheKey, JSON.stringify(data), t + 300).run().catch(() => {})

  return data
}

/** 解析 TVBox M3U / TXT 直播源 */
export async function parseLiveChannels(req: Request, env: Env) {
  await requireUser(req, env)
  const url = new URL(req.url)
  const rawUrl = url.searchParams.get('url') || ''
  const target = assertSafeHttpUrl(rawUrl, '直播源地址')
  const res = await fetch(target.toString(), { headers: { 'User-Agent': 'okhttp/4.12.0' }, signal: AbortSignal.timeout(8000) })
  if (!res.ok)
    throw new ApiError(502, `拉取直播源失败（HTTP ${res.status}）`)

  const text = await res.text()
  const channels: Array<{ group: string, name: string, url: string }> = []
  let group = '默认频道'

  if (text.includes('#EXTM3U')) {
    let pendingName = ''
    let pendingGroup = '默认频道'
    for (const rawLine of text.split(/\r?\n/)) {
      const line = rawLine.trim()
      if (!line)
        continue
      if (line.startsWith('#EXTINF')) {
        const g = line.match(/group-title="([^"]+)"/i)?.[1]
        if (g)
          pendingGroup = g
        pendingName = line.split(',').pop()?.trim() || '频道'
      }
      else if (/^https?:\/\/.+/.test(line)) {
        channels.push({ group: pendingGroup, name: pendingName || '频道', url: line })
        pendingName = ''
      }
    }
  }
  else {
    for (const rawLine of text.split(/\r?\n/)) {
      const line = rawLine.trim()
      if (!line)
        continue
      if (line.includes('#genre#')) {
        group = line.split(',')[0].trim() || '频道'
        continue
      }
      const comma = line.indexOf(',')
      if (comma > 0) {
        const name = line.slice(0, comma).trim()
        const chUrl = line.slice(comma + 1).trim()
        if (/^https?:\/\/.+/.test(chUrl))
          channels.push({ group, name, url: chUrl })
      }
    }
  }

  return channels.slice(0, 500)
}

async function probeSingleCmsSite(apiUrl: string): Promise<{ ok: boolean, latencyMs: number }> {
  const start = Date.now()
  try {
    const target = assertSafeHttpUrl(apiUrl)
    target.searchParams.set('ac', 'list')
    const res = await fetch(target.toString(), {
      headers: { 'User-Agent': 'okhttp/4.12.0' },
      signal: AbortSignal.timeout(5000),
    })
    if (!res.ok)
      return { ok: false, latencyMs: Date.now() - start }
    const text = (await res.text()).trim()
    if (text.startsWith('<')) {
      const parsed = parseCmsXmlToJson(text)
      return { ok: parsed.list.length > 0 || parsed.class.length > 0, latencyMs: Date.now() - start }
    }
    const json = JSON.parse(text) as { list?: unknown[], class?: unknown[] }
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
    `SELECT * FROM movie_source_pool ORDER BY CASE status WHEN 'ok' THEN 0 WHEN 'pending' THEN 1 ELSE 2 END, latency_ms ASC, id DESC LIMIT 120`,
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
    // 通过 GitHub Search + 仓库文件树精确扫描 .json/.txt TVBox 配置文件
    try {
      const ghRes = await fetch('https://api.github.com/search/repositories?q=tvbox+in:name,description&sort=updated&per_page=8', {
        headers: { 'User-Agent': 'otools-worker/1.0', 'Accept': 'application/vnd.github+json' },
        signal: AbortSignal.timeout(6000),
      })
      if (ghRes.ok) {
        const ghJson = await ghRes.json() as { items?: Array<{ full_name: string, default_branch: string, html_url: string }> }
        for (const repo of (ghJson.items || []).slice(0, 6)) {
          const branch = repo.default_branch || 'main'
          const treeRes = await fetch(`https://api.github.com/repos/${repo.full_name}/git/trees/${branch}?recursive=1`, {
            headers: { 'User-Agent': 'otools-worker/1.0', 'Accept': 'application/vnd.github+json' },
            signal: AbortSignal.timeout(4000),
          }).catch(() => null)
          if (!treeRes?.ok)
            continue
          const treeJson = await treeRes.json().catch(() => null) as { tree?: Array<{ path: string, type: string }> } | null
          const configPaths = (treeJson?.tree || [])
            .filter(item => item.type === 'blob' && /\.(?:json|txt)$/i.test(item.path) && !/package|tsconfig|readme/i.test(item.path))
            .slice(0, 5)
          for (const item of configPaths) {
            const rawUrl = `https://raw.githubusercontent.com/${repo.full_name}/${branch}/${item.path}`
            const r = await fetch(rawUrl, { signal: AbortSignal.timeout(4000) }).catch(() => null)
            if (!r?.ok)
              continue
            const bundle = await extractTvboxBundle(await r.text())
            for (const s of bundle.sites.slice(0, 20)) {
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
            if (bundle.sites.length)
              break
          }
        }
      }
    }
    catch {}
  }

  const { results: rows } = await env.DB.prepare(
    'SELECT id, api_url, fail_count FROM movie_source_pool ORDER BY last_checked_at ASC LIMIT 16',
  ).all<{ id: number, api_url: string, fail_count: number }>()

  let okCount = 0
  const results = await Promise.allSettled(rows.map(async row => ({ row, probe: await probeSingleCmsSite(row.api_url) })))
  for (const r of results) {
    if (r.status !== 'fulfilled')
      continue
    const { row, probe } = r.value
    if (probe.ok)
      okCount++
    await env.DB.prepare(
      `UPDATE movie_source_pool SET status = ?, latency_ms = ?, last_checked_at = ?, fail_count = ? WHERE id = ?`,
    ).bind(probe.ok ? 'ok' : 'fail', probe.latencyMs, t, probe.ok ? 0 : row.fail_count + 1, row.id).run()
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
