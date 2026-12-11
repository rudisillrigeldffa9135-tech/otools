import type { Env } from './lib'
import { requireAdmin } from './auth'
import { ApiError, now, readJson, str } from './lib'

/**
 * 站点域名与双域名隔离配置：
 * - admin_origin：管理域名（挂载 Cloudflare Access，用于登录、管理与上传）
 * - share_origin：外链域名（不挂 Cloudflare Access，仅放行公开分享与直出外链）
 */

export interface SiteConfig {
  adminOrigin: string
  shareOrigin: string
}

const KEY_ADMIN = 'admin_origin'
const KEY_SHARE = 'share_origin'

let cachedConfig: { value: SiteConfig, expiresAt: number } | null = null

export function invalidateSiteConfigCache() {
  cachedConfig = null
}

/** 校验并规范化 Origin（如 https://s.example.com），空串表示清除 */
export function normalizeOrigin(raw: unknown, label: string): string {
  const value = str(raw, label, { max: 200 }).trim()
  if (!value)
    return ''
  let parsed: URL
  try {
    parsed = new URL(value)
  }
  catch {
    throw new ApiError(400, `${label}格式不正确，请填写完整的 http(s):// 域名`)
  }
  if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:')
    throw new ApiError(400, `${label}必须以 http:// 或 https:// 开头`)
  if (parsed.pathname !== '/' || parsed.search || parsed.hash)
    throw new ApiError(400, `${label}只需填写协议与域名（如 https://share.example.com），不要包含路径或参数`)
  return parsed.origin
}

export async function getSiteConfig(env: Env): Promise<SiteConfig> {
  const t = Date.now()
  if (cachedConfig && cachedConfig.expiresAt > t)
    return cachedConfig.value

  let adminOrigin = ''
  let shareOrigin = ''
  try {
    const { results } = await env.DB.prepare(
      'SELECT key, value FROM site_settings WHERE key IN (?, ?)',
    ).bind(KEY_ADMIN, KEY_SHARE).all<{ key: string, value: string }>()
    for (const row of results) {
      if (row.key === KEY_ADMIN)
        adminOrigin = row.value
      else if (row.key === KEY_SHARE)
        shareOrigin = row.value
    }
  }
  catch {
    // 迁移尚未执行时降级为空配置，不阻断服务
  }

  const value = { adminOrigin, shareOrigin }
  cachedConfig = { value, expiresAt: t + 5000 }
  return value
}

/** 公开接口：获取管理/外链域名配置，供前端生成分享链接 */
export async function publicSiteConfig(_req: Request, env: Env) {
  return getSiteConfig(env)
}

/** 管理员接口：读取站点域名配置及当前访问 Origin */
export async function getAdminSiteSettings(req: Request, env: Env) {
  await requireAdmin(req, env)
  const cfg = await getSiteConfig(env)
  return {
    ...cfg,
    currentOrigin: new URL(req.url).origin,
  }
}

/** 管理员接口：保存管理域名与外链域名 */
export async function updateAdminSiteSettings(req: Request, env: Env) {
  await requireAdmin(req, env)
  const body = await readJson(req)
  const adminOrigin = normalizeOrigin(body.adminOrigin, '管理域名')
  const shareOrigin = normalizeOrigin(body.shareOrigin, '外链域名')
  const t = now()

  await env.DB.batch([
    env.DB.prepare(
      `INSERT INTO site_settings (key, value, updated_at) VALUES (?, ?, ?)
       ON CONFLICT(key) DO UPDATE SET value = excluded.value, updated_at = excluded.updated_at`,
    ).bind(KEY_ADMIN, adminOrigin, t),
    env.DB.prepare(
      `INSERT INTO site_settings (key, value, updated_at) VALUES (?, ?, ?)
       ON CONFLICT(key) DO UPDATE SET value = excluded.value, updated_at = excluded.updated_at`,
    ).bind(KEY_SHARE, shareOrigin, t),
  ])

  invalidateSiteConfigCache()
  return {
    adminOrigin,
    shareOrigin,
    currentOrigin: new URL(req.url).origin,
  }
}

/** 管理员接口：探测外链域名是否可公开直连（检测是否被 CF Access 拦截或未绑定到本 Worker） */
export async function probeShareOrigin(req: Request, env: Env) {
  await requireAdmin(req, env)
  const body = await readJson(req)
  const origin = normalizeOrigin(body.origin, '外链域名')
  if (!origin)
    throw new ApiError(400, '请先填写外链域名')

  try {
    const res = await fetch(`${origin}/api/site/config`, {
      method: 'GET',
      redirect: 'manual',
      headers: { Accept: 'application/json' },
    })

    const location = res.headers.get('Location') || ''
    if (res.status >= 300 && res.status < 400 && /cloudflareaccess\.com|\/cdn-cgi\/access/i.test(location)) {
      return { ok: false, status: res.status, reason: '该域名仍受 Cloudflare Access 拦截，请在 Zero Trust 中移除该域名的 Access 策略' }
    }

    const ct = res.headers.get('Content-Type') || ''
    if (res.status === 200 && ct.includes('application/json')) {
      const json = await res.json().catch(() => null) as { code?: number } | null
      if (json && json.code === 200)
        return { ok: true, status: 200, reason: '外链域名可公开访问，已正确指向当前 Worker' }
    }

    if (res.status === 522) {
      return {
        ok: false,
        status: 522,
        reason: '连接超时（HTTP 522）：若刚绑定自定义域，请稍候等待生效，并确认 Cloudflare 中未同时配置冲突的 Workers Route（*域名/*）与 Custom Domain',
      }
    }

    return {
      ok: false,
      status: res.status,
      reason: `返回异常（HTTP ${res.status}），请确认已在 Cloudflare Workers 绑定该域名且未启用 Access 拦截`,
    }
  }
  catch {
    return {
      ok: false,
      status: 0,
      reason: '无法连接到该域名，请检查 DNS 解析或 HTTPS 证书是否生效',
    }
  }
}

/** 判断当前请求是否命中“独立外链域名”（仅当外链域名与管理域名不同时才启用隔离） */
export function isShareHostRequest(url: URL, config: SiteConfig) {
  if (!config.shareOrigin)
    return false
  if (config.adminOrigin && config.adminOrigin === config.shareOrigin)
    return false
  return url.origin === config.shareOrigin
}

const SHARE_API_PATTERNS = [
  /^\/api\/site\/config$/,
  /^\/api\/auth\/status$/,
  /^\/api\/files\/[^/]+$/,
  /^\/api\/files\/[^/]+\/download$/,
  /^\/api\/pastes\/[^/]+$/,
  /^\/api\/shared\/notes\/[^/]+$/,
  /^\/api\/shared\/anniversaries\/[^/]+$/,
  /^\/api\/shared\/drive\/[^/]+$/,
  /^\/api\/shared\/drive\/[^/]+\/download$/,
  /^\/api\/anniv-bg\/[^/]+$/,
  /^\/api\/cal\/[^/]+$/,
]

/** 外链域名白名单：仅允许只读公开外链、公开提取接口、静态资源及带密钥校验的外部 Webhook 回调 */
export function isAllowedOnShareHost(method: string, pathname: string) {
  if (method === 'POST' && (pathname === '/api/tg/webhook' || pathname === '/api/storage/space-callback'))
    return true
  if (method !== 'GET' && method !== 'HEAD')
    return false
  if (pathname === '/api' || pathname.startsWith('/api/'))
    return SHARE_API_PATTERNS.some(re => re.test(pathname))
  return true
}

/** 为外链域名的 SPA 入口 HTML 注入同步标记，防止渲染登录或管理界面 */
export async function serveShareHtml(req: Request, env: Env) {
  const res = await env.ASSETS.fetch(req)
  const ct = res.headers.get('Content-Type') || ''
  if (!ct.includes('text/html'))
    return res
  const html = await res.text()
  const injected = html.replace(/<head([^>]*)>/i, '<head$1><meta name="ot-share-host" content="1">')
  const headers = new Headers(res.headers)
  headers.set('Cache-Control', 'no-store')
  headers.delete('Content-Length')
  return new Response(injected, { status: res.status, headers })
}
