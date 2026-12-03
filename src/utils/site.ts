import { useAppStore } from '@/store/app'
import { getEnvBaseUrl } from '@/utils'

/**
 * 站点地址（不含末尾斜杠），用于生成分享链接、短链前缀等。
 * H5 直接取当前域名；小程序 / App 由接口地址推算（去掉末尾的 /api），推算不出时返回 ''。
 */
export function getSiteOrigin() {
  // #ifdef H5
  return window.location.origin
  // #endif
  // #ifndef H5

  const base = getEnvBaseUrl() || ''
  return /^https?:\/\//.test(base) ? base.replace(/\/api\/?$/, '').replace(/\/$/, '') : ''
  // #endif
}

/** 对外分享使用的外链域名：若管理员配置了独立外链域名则优先使用，否则回退到当前站点域名 */
export function getShareOrigin() {
  try {
    const origin = useAppStore().shareOrigin
    if (origin)
      return origin
  }
  catch {}
  return getSiteOrigin()
}

/** 站内页面的 H5 访问地址（hash 路由），如 https://xxx/#/pages-tools/paste/index?code=ABC */
export function getPageUrl(path: string) {
  const origin = getSiteOrigin()
  return origin ? `${origin}/#${path}` : ''
}

/** 对外分享页面的 H5 访问地址（优先使用外链域名） */
export function getSharePageUrl(path: string) {
  const origin = getShareOrigin()
  return origin ? `${origin}/#${path}` : ''
}

/** 判断当前是否运行在“独立外链域名”上（此域名下仅允许公开分享页，禁止登录与后台管理） */
export function isShareOnlyHost() {
  // #ifdef H5
  if (typeof document !== 'undefined' && document.querySelector('meta[name="ot-share-host"]')?.getAttribute('content') === '1')
    return true
  try {
    const { shareOrigin, adminOrigin } = useAppStore()
    if (shareOrigin && shareOrigin !== adminOrigin && typeof window !== 'undefined' && window.location.origin === shareOrigin)
      return true
  }
  catch {}
  // #endif
  return false
}
