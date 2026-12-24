import type { Plugin } from 'vite'
import fs from 'node:fs'
import path from 'node:path'
import process from 'node:process'
import { initWasm, Resvg } from '@resvg/resvg-wasm'

/**
 * H5 的 PWA 支持：
 * 1. 生成站点根目录的 manifest.webmanifest 与 Service Worker（sw.js）
 * 2. 自动为 src/pages-tools/<id>/meta.ts 下的每个工具生成独立 PWA 资源：
 *    - t/<id>/icon.svg（读取 @iconify-json/carbon 真实图标 + 分类主题色）
 *    - t/<id>/icon-192.png / icon-512.png / icon-maskable-512.png（构建期由 resvg-wasm 栅格化为真实 PNG，满足 Android WebAPK 与 iOS apple-touch-icon 硬性要求）
 *    - t/<id>/manifest.webmanifest（独立的 id / start_url / scope: /t/<id>/）
 *    - t/<id>/index.html（独立入口 HTML，首字节即指向该工具 manifest/icon/title）
 */
interface PwaOptions {
  /** 站点部署路径，对应 VITE_APP_PUBLIC_BASE */
  base: string
  name: string
  shortName?: string
  description?: string
  themeColor: string
  backgroundColor: string
}

interface ToolManifestMeta {
  id: string
  name: string
  desc: string
  icon: string
  category: string
  color: string
}

const CATEGORY_COLORS: Record<string, string> = {
  security: '#0ea5e9',
  dev: '#4f6ef7',
  crypto: '#10b981',
  text: '#f59e0b',
  image: '#ec4899',
  network: '#14b8a6',
  life: '#f97316',
  convert: '#8b5cf6',
  generate: '#ef4444',
}

let wasmReady: Promise<void> | null = null
function ensureResvgWasm() {
  if (!wasmReady) {
    const wasmPath = path.resolve(process.cwd(), 'node_modules/@resvg/resvg-wasm/index_bg.wasm')
    wasmReady = initWasm(fs.readFileSync(wasmPath))
  }
  return wasmReady
}

function renderSvgToPng(svg: string, width: number): Uint8Array {
  const resvg = new Resvg(svg, { fitTo: { mode: 'width', value: width } })
  const rendered = resvg.render()
  return rendered.asPng()
}

function escapeXml(s: string) {
  return s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;')
}

function loadCarbonIcons(): Record<string, { body: string, width?: number, height?: number }> {
  try {
    const file = path.resolve(process.cwd(), 'node_modules/@iconify-json/carbon/icons.json')
    if (!fs.existsSync(file))
      return {}
    const parsed = JSON.parse(fs.readFileSync(file, 'utf-8'))
    return parsed.icons || {}
  }
  catch {
    return {}
  }
}

function parseMetaField(source: string, key: string): string {
  const m = source.match(new RegExp(`${key}\\s*:\\s*(['"\`])([\\s\\S]*?)\\1`))
  return m ? m[2].trim() : ''
}

function collectToolMetas(): ToolManifestMeta[] {
  const root = path.resolve(process.cwd(), 'src/pages-tools')
  if (!fs.existsSync(root))
    return []
  const out: ToolManifestMeta[] = []
  for (const dir of fs.readdirSync(root)) {
    const metaPath = path.join(root, dir, 'meta.ts')
    if (!fs.existsSync(metaPath))
      continue
    const src = fs.readFileSync(metaPath, 'utf-8')
    const id = parseMetaField(src, 'id') || dir
    const name = parseMetaField(src, 'name') || id
    const desc = parseMetaField(src, 'desc') || `${name} - OTools`
    const icon = parseMetaField(src, 'icon') || 'i-carbon-tools'
    const category = parseMetaField(src, 'category') || 'dev'
    const color = CATEGORY_COLORS[category] || '#4f6ef7'
    out.push({ id, name, desc, icon, category, color })
  }
  return out
}

function createToolIconSvg(
  tool: ToolManifestMeta,
  icons: Record<string, { body: string, width?: number, height?: number }>,
  maskable = false,
) {
  const iconName = tool.icon.replace(/^i-carbon-/, '')
  const entry = icons[iconName] || icons.tools || icons.apps
  const w = entry?.width || 32
  const h = entry?.height || 32
  const body = (entry?.body || `<circle cx="16" cy="16" r="10" fill="currentColor"/>`)
    .replace(/currentColor/g, '#ffffff')
  // maskable 图标必须全出血直角底色且内容留在中心 60% 安全区内
  const pad = maskable ? 132 : 108
  const rx = maskable ? 0 : 112
  const innerSize = 512 - pad * 2
  const scale = innerSize / Math.max(w, h)
  const tx = (512 - w * scale) / 2
  const ty = (512 - h * scale) / 2
  const title = escapeXml(tool.name)

  return `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 512 512" width="512" height="512" role="img" aria-label="${title}">
  <defs>
    <linearGradient id="bg" x1="0%" y1="0%" x2="100%" y2="100%">
      <stop offset="0%" stop-color="${tool.color}" />
      <stop offset="100%" stop-color="${tool.color}" stop-opacity="0.85" />
    </linearGradient>
  </defs>
  <rect width="512" height="512" rx="${rx}" fill="url(#bg)" />
  <g transform="translate(${tx.toFixed(2)}, ${ty.toFixed(2)}) scale(${scale.toFixed(4)})" color="#ffffff">
    ${body}
  </g>
</svg>`
}

function createToolManifest(base: string, tool: ToolManifestMeta) {
  const scope = `${base}t/${tool.id}/`
  return {
    id: scope,
    name: `${tool.name} - OTools`,
    short_name: tool.name,
    description: tool.desc,
    lang: 'zh-CN',
    start_url: scope,
    scope,
    display: 'standalone',
    orientation: 'any',
    theme_color: tool.color,
    background_color: '#f5f6f8',
    icons: [
      { src: `${scope}icon-192.png`, sizes: '192x192', type: 'image/png', purpose: 'any' },
      { src: `${scope}icon-512.png`, sizes: '512x512', type: 'image/png', purpose: 'any' },
      { src: `${scope}icon-maskable-512.png`, sizes: '512x512', type: 'image/png', purpose: 'maskable' },
    ],
  }
}

function createManifest(o: PwaOptions) {
  const icon = (file: string, size: number, purpose = 'any') => ({
    src: `static/pwa/${file}`,
    sizes: `${size}x${size}`,
    type: 'image/png',
    purpose,
  })
  return {
    id: o.base,
    name: o.name,
    short_name: o.shortName || o.name,
    description: o.description,
    lang: 'zh-CN',
    start_url: o.base,
    scope: o.base,
    display: 'standalone',
    orientation: 'any',
    theme_color: o.themeColor,
    background_color: o.backgroundColor,
    icons: [
      icon('icon-192.png', 192),
      icon('icon-512.png', 512),
      icon('icon-maskable-512.png', 512, 'maskable'),
    ],
  }
}

function createServiceWorker(o: PwaOptions, version: string) {
  return `/* OTools Service Worker，由 vite-plugins/pwa.ts 生成 */
const CACHE = 'otools-${version}'
const BASE = ${JSON.stringify(o.base)}
const SHELL = [BASE, BASE + 'manifest.webmanifest', BASE + 'static/pwa/icon-192.png']
/** 不经过缓存的路径：接口、短链跳转、快传纯文本、动态工具 PWA 入口与 manifest */
const BYPASS = ['api/', 's/', 'r/', 'pwa/', 't/'].map(p => BASE + p)

self.addEventListener('install', (event) => {
  event.waitUntil(caches.open(CACHE).then(cache => cache.addAll(SHELL)).then(() => self.skipWaiting()))
})

self.addEventListener('activate', (event) => {
  event.waitUntil(
    caches.keys()
      .then(keys => Promise.all(keys.filter(k => k.startsWith('otools-') && k !== CACHE).map(k => caches.delete(k))))
      .then(() => self.clients.claim()),
  )
})

// 浏览器推送：显示系统通知；点击后打开（或切换到）对应页面
self.addEventListener('push', (event) => {
  let data = {}
  try {
    data = event.data ? event.data.json() : {}
  }
  catch {}
  const title = data.title || 'OTools 提醒'
  event.waitUntil(self.registration.showNotification(title, {
    body: data.body || '',
    tag: data.tag,
    renotify: !!data.tag,
    icon: BASE + 'static/pwa/icon-192.png',
    badge: BASE + 'static/pwa/icon-192.png',
    data: { url: data.url || BASE },
  }))
})

self.addEventListener('notificationclick', (event) => {
  event.notification.close()
  const url = (event.notification.data && event.notification.data.url) || BASE
  event.waitUntil(
    self.clients.matchAll({ type: 'window', includeUncontrolled: true }).then((list) => {
      const win = list.find(c => new URL(c.url).origin === self.location.origin)
      if (win)
        return win.focus().then(() => win.navigate ? win.navigate(url) : undefined)
      return self.clients.openWindow(url)
    }),
  )
})

self.addEventListener('fetch', (event) => {
  const req = event.request
  if (req.method !== 'GET')
    return
  const url = new URL(req.url)
  if (url.origin !== self.location.origin || BYPASS.some(p => url.pathname.startsWith(p)))
    return

  // 页面导航：网络优先，离线时回退到缓存的首页（hash 路由，所有页面共用同一个 HTML）
  if (req.mode === 'navigate') {
    event.respondWith(
      fetch(req)
        .then((res) => {
          if (res.ok) {
            const copy = res.clone()
            caches.open(CACHE).then(cache => cache.put(BASE, copy))
          }
          return res
        })
        .catch(() => caches.match(BASE).then(res => res || Response.error())),
    )
    return
  }

  // 带 hash 的构建产物内容不变：缓存优先；其他静态文件：先用缓存，同时后台更新
  const immutable = url.pathname.startsWith(BASE + 'assets/')
  event.respondWith(
    caches.open(CACHE).then(async (cache) => {
      const cached = await cache.match(req)
      const network = fetch(req).then((res) => {
        if (res.ok && res.type === 'basic')
          cache.put(req, res.clone())
        return res
      })
      if (cached) {
        if (!immutable)
          event.waitUntil(network.catch(() => {}))
        return cached
      }
      return network
    }),
  )
})
`
}

export default function pwaPlugin(options: PwaOptions): Plugin {
  const manifest = JSON.stringify(createManifest(options), null, 2)
  const toolMetas = collectToolMetas()
  const carbonIcons = loadCarbonIcons()
  const toolAssetMap = new Map<string, { manifest: string, iconSvg: string, maskableSvg: string }>()
  for (const t of toolMetas) {
    toolAssetMap.set(t.id, {
      manifest: JSON.stringify(createToolManifest(options.base, t), null, 2),
      iconSvg: createToolIconSvg(t, carbonIcons, false),
      maskableSvg: createToolIconSvg(t, carbonIcons, true),
    })
  }

  return {
    name: 'otools-pwa',
    configureServer(server) {
      server.middlewares.use(async (req, res, next) => {
        const reqPath = req.url?.split('?')[0] || ''
        if (reqPath === `${options.base}manifest.webmanifest`) {
          res.setHeader('Content-Type', 'application/manifest+json; charset=utf-8')
          res.end(manifest)
          return
        }
        const tm = reqPath.match(new RegExp(`^${options.base}t/([a-z0-9-]+)/(manifest\\.webmanifest|icon\\.svg|icon-192\\.png|icon-512\\.png|icon-maskable-512\\.png)$`, 'i'))
        if (tm) {
          const asset = toolAssetMap.get(tm[1])
          if (asset) {
            const file = tm[2]
            if (file === 'icon.svg') {
              res.setHeader('Content-Type', 'image/svg+xml; charset=utf-8')
              res.end(asset.iconSvg)
            }
            else if (file === 'manifest.webmanifest') {
              res.setHeader('Content-Type', 'application/manifest+json; charset=utf-8')
              res.end(asset.manifest)
            }
            else {
              await ensureResvgWasm()
              const svg = file === 'icon-maskable-512.png' ? asset.maskableSvg : asset.iconSvg
              const width = file === 'icon-192.png' ? 192 : 512
              res.setHeader('Content-Type', 'image/png')
              res.end(renderSvgToPng(svg, width))
            }
            return
          }
        }
        next()
      })
    },
    async generateBundle() {
      this.emitFile({ type: 'asset', fileName: 'manifest.webmanifest', source: manifest })
      this.emitFile({ type: 'asset', fileName: 'sw.js', source: createServiceWorker(options, Date.now().toString(36)) })
      await ensureResvgWasm()
      for (const [id, asset] of toolAssetMap.entries()) {
        this.emitFile({ type: 'asset', fileName: `t/${id}/manifest.webmanifest`, source: asset.manifest })
        this.emitFile({ type: 'asset', fileName: `t/${id}/icon.svg`, source: asset.iconSvg })
        this.emitFile({ type: 'asset', fileName: `t/${id}/icon-192.png`, source: renderSvgToPng(asset.iconSvg, 192) })
        this.emitFile({ type: 'asset', fileName: `t/${id}/icon-512.png`, source: renderSvgToPng(asset.iconSvg, 512) })
        this.emitFile({ type: 'asset', fileName: `t/${id}/icon-maskable-512.png`, source: renderSvgToPng(asset.maskableSvg, 512) })
      }
    },
    writeBundle(outputOptions) {
      const outDir = outputOptions.dir || path.resolve(process.cwd(), 'dist/build/h5')
      const rootHtmlPath = path.join(outDir, 'index.html')
      if (!fs.existsSync(rootHtmlPath))
        return
      const rootHtml = fs.readFileSync(rootHtmlPath, 'utf-8')
      for (const t of toolMetas) {
        const safeName = escapeXml(t.name)
        const base = options.base
        let html = rootHtml
        html = html.replace(/<link[^>]+rel=["']icon["'][^>]*>/i, `<link rel="icon" href="${base}t/${t.id}/icon.svg" type="image/svg+xml" />`)
        html = html.replace(/<link[^>]+rel=["']manifest["'][^>]*>/i, `<link rel="manifest" href="${base}t/${t.id}/manifest.webmanifest" crossorigin="use-credentials">`)
        html = html.replace(/<link[^>]+rel=["']apple-touch-icon["'][^>]*>/i, `<link rel="apple-touch-icon" href="${base}t/${t.id}/icon-192.png">`)
        html = html.replace(/<title>[^<]*<\/title>/i, `<title>${safeName}</title>`)
        if (/<meta[^>]+name=["']apple-mobile-web-app-title["'][^>]*>/i.test(html))
          html = html.replace(/<meta[^>]+name=["']apple-mobile-web-app-title["'][^>]*>/i, `<meta name="apple-mobile-web-app-title" content="${safeName}">`)
        else
          html = html.replace('</head>', `<meta name="apple-mobile-web-app-title" content="${safeName}"></head>`)
        if (/<meta[^>]+name=["']theme-color["'][^>]*>/i.test(html))
          html = html.replace(/<meta[^>]+name=["']theme-color["'][^>]*>/i, `<meta name="theme-color" content="${t.color}">`)
        else
          html = html.replace('</head>', `<meta name="theme-color" content="${t.color}"></head>`)
        const dir = path.join(outDir, 't', t.id)
        fs.mkdirSync(dir, { recursive: true })
        fs.writeFileSync(path.join(dir, 'index.html'), html, 'utf-8')
      }
    },
  }
}
