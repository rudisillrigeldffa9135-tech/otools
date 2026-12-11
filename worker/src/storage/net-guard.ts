import { ApiError } from '../lib'

/** 校验外部代理目标 URL：仅允许公网 http/https，拦截内网 IP 与本机地址防止 SSRF */
export function assertSafeHttpUrl(raw: string, label = '目标地址'): URL {
  let url: URL
  try {
    url = new URL(raw.trim())
  }
  catch {
    throw new ApiError(400, `${label}格式不正确`)
  }
  if (url.protocol !== 'http:' && url.protocol !== 'https:')
    throw new ApiError(400, `${label}仅支持 http 或 https 协议`)

  const host = url.hostname.toLowerCase().replace(/^\[|\]$/g, '')
  if (!host || host === 'localhost' || host.endsWith('.local') || host.endsWith('.internal'))
    throw new ApiError(403, '禁止访问内网或本地地址')

  // IPv4 私有/回环/链路本地网段拦截
  const ipv4 = host.match(/^(\d{1,3})\.(\d{1,3})\.(\d{1,3})\.(\d{1,3})$/)
  if (ipv4) {
    const [a, b] = [Number(ipv4[1]), Number(ipv4[2])]
    if (
      a === 0
      || a === 10
      || a === 127
      || (a === 169 && b === 254)
      || (a === 172 && b >= 16 && b <= 31)
      || (a === 192 && b === 168)
      || (a === 100 && b >= 64 && b <= 127)
    ) {
      throw new ApiError(403, '禁止访问私有或保留 IP 地址')
    }
  }

  // IPv6 回环/内网地址拦截
  if (host === '::1' || host.startsWith('fc') || host.startsWith('fd') || host.startsWith('fe80:'))
    throw new ApiError(403, '禁止访问私有 IPv6 地址')

  return url
}
