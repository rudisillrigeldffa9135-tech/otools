/**
 * H5 的 PWA 安装支持（仅 H5 使用）：注册 Service Worker，接管浏览器安装提示，
 * 并支持为每个工具切换独立的 /t/<id>/ manifest 与专属工具图标（SVG + iOS PNG）。
 */
import { computed, ref } from 'vue'

interface BeforeInstallPromptEvent extends Event {
  prompt: () => Promise<void>
  userChoice: Promise<{ outcome: 'accepted' | 'dismissed' }>
}

const installEvent = ref<BeforeInstallPromptEvent | null>(null)
const installed = ref(false)
const currentManifestToolId = ref<string | null>(null)

function detectStandalone() {
  return window.matchMedia?.('(display-mode: standalone)').matches || (navigator as any).standalone === true
}

function getToolIdFromPathname(): string | null {
  if (typeof window === 'undefined')
    return null
  const m = window.location.pathname.match(/^\/t\/([a-z0-9-]+)\/?$/i)
  return m ? m[1] : null
}

/** iOS / iPadOS 的 Safari 不支持安装提示，只能手动「添加到主屏幕」 */
const isIos = typeof navigator !== 'undefined'
  && (/iphone|ipad|ipod/i.test(navigator.userAgent) || (navigator.platform === 'MacIntel' && navigator.maxTouchPoints > 1))

export const pwaState = {
  /** 浏览器支持一键安装（Chrome / Edge / 安卓等） */
  canPrompt: computed(() => !!installEvent.value && !installed.value),
  /** 需要手动添加到主屏幕（iOS Safari） */
  needManual: computed(() => isIos && !installed.value),
  /** 已经以安装后的应用方式打开 */
  installed: computed(() => installed.value),
}

export function setupPwa() {
  if (typeof window === 'undefined')
    return
  installed.value = detectStandalone()
  currentManifestToolId.value = getToolIdFromPathname()

  // 在独立工具入口 /t/<id>/ 启动时，仅当 hash 为空/根路径时才补上该工具首页 hash
  // 若用户已显式导航到其它页面（如 #/pages/index/index），绝不劫持回工具页
  const pathToolId = getToolIdFromPathname()
  if (pathToolId) {
    const h = window.location.hash
    const isEmptyOrRoot = !h || h === '#' || h === '#/' || h === '#/index'
    const targetHash = `#/pages-tools/${pathToolId}/index`
    if (isEmptyOrRoot)
      window.history.replaceState(null, '', `/t/${pathToolId}/${window.location.search}${targetHash}`)
    else if (!h.startsWith(`#/pages-tools/${pathToolId}/`) && !installed.value)
      window.history.replaceState(null, '', `/${h}`)
  }
  else {
    // 兼容旧的 ?tool=<id> 兜底跳转
    try {
      const toolId = new URLSearchParams(window.location.search).get('tool')
      if (toolId && /^[a-z0-9-]+$/i.test(toolId)) {
        const targetHash = `#/pages-tools/${toolId}/index`
        if (!window.location.hash.startsWith(targetHash))
          window.location.replace(`${window.location.origin}/${targetHash}`)
      }
    }
    catch {}
  }

  window.addEventListener('beforeinstallprompt', (e) => {
    e.preventDefault()
    installEvent.value = e as BeforeInstallPromptEvent
  })
  window.addEventListener('appinstalled', () => {
    installed.value = true
    installEvent.value = null
  })
  // 开发环境不注册，避免缓存干扰热更新
  if (import.meta.env.PROD && 'serviceWorker' in navigator) {
    const register = () => navigator.serviceWorker.register(`${import.meta.env.BASE_URL}sw.js`).catch(e => console.warn('Service Worker 注册失败', e))
    if (document.readyState === 'complete')
      register()
    else
      window.addEventListener('load', register, { once: true })
  }
}

/** 若当前处于独立工具路径 /t/<id>/，退出到主站根路径（返回首页/tab页后刷新不再跳回工具页） */
export function exitToolPath(hashPath: string) {
  if (typeof window === 'undefined')
    return false
  if (getToolIdFromPathname() && !installed.value) {
    const normalized = hashPath.startsWith('#') ? hashPath : `#${hashPath}`
    window.location.assign(`${window.location.origin}/${normalized}`)
    return true
  }
  return false
}

/** 动态切换为当前工具的独立 PWA manifest（使用 /t/<id>/ 独立路径与专属 PNG 图标） */
export function setToolManifest(tool: { id: string, name: string, desc: string }, color = '#4f6ef7') {
  if (typeof document === 'undefined')
    return
  const base = import.meta.env.BASE_URL
  const href = `${base}t/${tool.id}/manifest.webmanifest`
  const pngIconUrl = `${base}t/${tool.id}/icon-192.png`
  let link = document.querySelector('link[rel="manifest"]') as HTMLLinkElement | null
  if (!link) {
    link = document.createElement('link')
    link.rel = 'manifest'
    document.head.appendChild(link)
  }
  link.crossOrigin = 'use-credentials'
  link.href = href

  let appleTitle = document.querySelector('meta[name="apple-mobile-web-app-title"]') as HTMLMetaElement | null
  if (!appleTitle) {
    appleTitle = document.createElement('meta')
    appleTitle.name = 'apple-mobile-web-app-title'
    document.head.appendChild(appleTitle)
  }
  appleTitle.content = tool.name

  let appleIcon = document.querySelector('link[rel="apple-touch-icon"]') as HTMLLinkElement | null
  if (!appleIcon) {
    appleIcon = document.createElement('link')
    appleIcon.rel = 'apple-touch-icon'
    document.head.appendChild(appleIcon)
  }
  appleIcon.href = pngIconUrl

  const themeMeta = document.querySelector('meta[name="theme-color"]') as HTMLMetaElement | null
  if (themeMeta)
    themeMeta.content = color
}

/** 恢复站点默认的 PWA manifest */
export function resetToolManifest() {
  if (typeof document === 'undefined')
    return
  if (getToolIdFromPathname())
    return
  const link = document.querySelector('link[rel="manifest"]') as HTMLLinkElement | null
  if (link)
    link.href = `${import.meta.env.BASE_URL}manifest.webmanifest`
  const appleTitle = document.querySelector('meta[name="apple-mobile-web-app-title"]') as HTMLMetaElement | null
  if (appleTitle)
    appleTitle.content = 'OTools'
  const appleIcon = document.querySelector('link[rel="apple-touch-icon"]') as HTMLLinkElement | null
  if (appleIcon)
    appleIcon.href = `${import.meta.env.BASE_URL}static/pwa/apple-touch-icon.png`
}

/** 弹出浏览器的安装确认框，返回是否安装 */
export async function promptInstall() {
  const e = installEvent.value
  if (!e)
    return false
  await e.prompt()
  const { outcome } = await e.userChoice
  installEvent.value = null
  return outcome === 'accepted'
}

/**
 * 引导用户将当前工具独立安装为 PWA 应用：
 * 关键根因修复：如果当前页面仍处于主站 OTools（scope='/'），之前捕获的 beforeinstallprompt
 * 属于 OTools 本体，直接 prompt() 只会打开已安装的 OTools！
 * 因此必须先跳转到独立路径 /t/<id>/ 让浏览器加载专属 manifest 并生成专属安装事件。
 */
export async function installCurrentTool(tool: { id: string, name: string, desc: string }, color = '#4f6ef7') {
  const onOwnEntry = getToolIdFromPathname() === tool.id
  if (!onOwnEntry) {
    const dedicatedUrl = `${window.location.origin}/t/${tool.id}/#/pages-tools/${tool.id}/index`
    uni.showModal({
      title: `独立安装「${tool.name}」`,
      content: isIos
        ? `即将切换到「${tool.name}」专属安装页（图标与名称独立）。跳转后点击 Safari 底部「分享」→「添加到主屏幕」即可在桌面生成专属图标。`
        : `为避免跳转到已安装的 OTools 主应用，即将打开「${tool.name}」专属安装页（/t/${tool.id}/）。打开后点击右上角菜单「安装应用 / 添加到主屏幕」即可生成独立图标。`,
      confirmText: '前往安装页',
      cancelText: '取消',
      success: (res) => {
        if (res.confirm)
          window.location.assign(dedicatedUrl)
      },
    })
    return
  }

  setToolManifest(tool, color)
  if (installEvent.value && currentManifestToolId.value === tool.id) {
    const ok = await promptInstall()
    if (ok)
      uni.showToast({ title: `已安装「${tool.name}」`, icon: 'success' })
    return
  }
  const content = isIos
    ? `当前已在「${tool.name}」专属页。请点击 Safari 底部「分享」按钮 →「添加到主屏幕」，即可在桌面生成「${tool.name}」专属图标。`
    : `当前已在「${tool.name}」专属页（/t/${tool.id}/）。请点击浏览器菜单（⋮）→「安装应用」或「添加到主屏幕」即可在桌面生成专属图标。`
  uni.showModal({
    title: `安装「${tool.name}」为桌面应用`,
    content,
    showCancel: false,
    confirmText: '知道了',
  })
}
