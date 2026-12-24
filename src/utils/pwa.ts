/**
 * H5 的 PWA 安装支持（仅 H5 使用）：注册 Service Worker，并接管浏览器的安装提示，
 * 让「我的」页面可以放一个「安装到桌面」按钮。manifest 与 sw.js 由 vite-plugins/pwa.ts 生成。
 */
import { computed, ref } from 'vue'

interface BeforeInstallPromptEvent extends Event {
  prompt: () => Promise<void>
  userChoice: Promise<{ outcome: 'accepted' | 'dismissed' }>
}

const installEvent = ref<BeforeInstallPromptEvent | null>(null)
const installed = ref(false)

function detectStandalone() {
  return window.matchMedia?.('(display-mode: standalone)').matches || (navigator as any).standalone === true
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

  // 独立安装的 PWA 启动兜底：若系统丢弃了 hash，仅保留 ?tool=<id>，自动跳到对应工具首页
  try {
    const toolId = new URLSearchParams(window.location.search).get('tool')
    if (toolId && /^[a-z0-9-]+$/i.test(toolId)) {
      const targetHash = `#/pages-tools/${toolId}/index`
      if (!window.location.hash.startsWith(targetHash))
        window.location.replace(`${window.location.origin}/${targetHash}`)
    }
  }
  catch {}

  window.addEventListener('beforeinstallprompt', (e) => {
    // 不弹浏览器自带的安装横幅，改为在页面内手动触发安装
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
    // 页面加载完再注册，不和首屏抢带宽
    if (document.readyState === 'complete')
      register()
    else
      window.addEventListener('load', register, { once: true })
  }
}

/** 动态切换为当前工具的独立 PWA manifest（使桌面图标直达该工具首页） */
export function setToolManifest(tool: { id: string, name: string, desc: string }, color = '#4f6ef7') {
  if (typeof document === 'undefined')
    return
  const params = new URLSearchParams({
    id: tool.id,
    name: tool.name,
    desc: tool.desc || '',
    color,
  })
  const href = `${import.meta.env.BASE_URL}pwa/manifest.webmanifest?${params.toString()}`
  let link = document.querySelector('link[rel="manifest"]') as HTMLLinkElement | null
  if (!link) {
    link = document.createElement('link')
    link.rel = 'manifest'
    document.head.appendChild(link)
  }
  link.href = href

  let appleTitle = document.querySelector('meta[name="apple-mobile-web-app-title"]') as HTMLMetaElement | null
  if (!appleTitle) {
    appleTitle = document.createElement('meta')
    appleTitle.name = 'apple-mobile-web-app-title'
    document.head.appendChild(appleTitle)
  }
  appleTitle.content = tool.name

  const themeMeta = document.querySelector('meta[name="theme-color"]') as HTMLMetaElement | null
  if (themeMeta)
    themeMeta.content = color
}

/** 恢复站点默认的 PWA manifest */
export function resetToolManifest() {
  if (typeof document === 'undefined')
    return
  const link = document.querySelector('link[rel="manifest"]') as HTMLLinkElement | null
  if (link)
    link.href = `${import.meta.env.BASE_URL}manifest.webmanifest`
  const appleTitle = document.querySelector('meta[name="apple-mobile-web-app-title"]') as HTMLMetaElement | null
  if (appleTitle)
    appleTitle.content = 'OTools'
}

/** 弹出浏览器的安装确认框，返回是否安装 */
export async function promptInstall() {
  const e = installEvent.value
  if (!e)
    return false
  await e.prompt()
  const { outcome } = await e.userChoice
  // 安装提示只能使用一次
  installEvent.value = null
  return outcome === 'accepted'
}

/** 引导用户将当前工具独立安装为 PWA 应用 */
export async function installCurrentTool(tool: { id: string, name: string, desc: string }, color = '#4f6ef7') {
  setToolManifest(tool, color)
  if (installEvent.value) {
    const ok = await promptInstall()
    if (ok)
      uni.showToast({ title: `已安装「${tool.name}」`, icon: 'success' })
    return
  }
  const content = isIos
    ? `请点击 Safari 底部「分享」按钮，选择「添加到主屏幕」，即可将「${tool.name}」独立安装到桌面，点开直达此工具首页。`
    : `请点击浏览器右上角菜单（⋮），选择「安装应用」或「添加到主屏幕」，即可将「${tool.name}」独立安装到桌面，点开直达此工具首页。`
  uni.showModal({
    title: `安装「${tool.name}」为桌面应用`,
    content,
    showCancel: false,
    confirmText: '知道了',
  })
}
