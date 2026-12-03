// @vitest-environment node
import { isAllowedOnShareHost, isShareHostRequest, normalizeOrigin, serveShareHtml } from './site'

describe('normalizeOrigin', () => {
  it('规范化合法的 http/https Origin 并允许空值', () => {
    expect(normalizeOrigin('', '外链域名')).toBe('')
    expect(normalizeOrigin('  https://share.example.com/  ', '外链域名')).toBe('https://share.example.com')
    expect(normalizeOrigin('http://localhost:8787/', '管理域名')).toBe('http://localhost:8787')
  })

  it('拒绝包含路径、参数或非法协议的地址', () => {
    expect(() => normalizeOrigin('ftp://share.example.com', '外链域名')).toThrow()
    expect(() => normalizeOrigin('https://share.example.com/path', '外链域名')).toThrow()
    expect(() => normalizeOrigin('not-a-url', '外链域名')).toThrow()
  })
})

describe('isShareHostRequest', () => {
  it('仅当配置了独立的外链域名且请求命中该域名时返回 true', () => {
    const cfg = { adminOrigin: 'https://tools.example.com', shareOrigin: 'https://s.example.com' }
    expect(isShareHostRequest(new URL('https://s.example.com/i/ABC.webp'), cfg)).toBe(true)
    expect(isShareHostRequest(new URL('https://tools.example.com/api/vault'), cfg)).toBe(false)
    expect(isShareHostRequest(new URL('https://s.example.com/i/ABC.webp'), { adminOrigin: 'https://s.example.com', shareOrigin: 'https://s.example.com' })).toBe(false)
    expect(isShareHostRequest(new URL('https://s.example.com/i/ABC.webp'), { adminOrigin: '', shareOrigin: '' })).toBe(false)
  })
})

describe('isAllowedOnShareHost', () => {
  it('放行公开外链、公开提取接口与静态页面', () => {
    expect(isAllowedOnShareHost('GET', '/i/AB23CD.webp')).toBe(true)
    expect(isAllowedOnShareHost('HEAD', '/s/AB23CD')).toBe(true)
    expect(isAllowedOnShareHost('GET', '/r/AB23CD')).toBe(true)
    expect(isAllowedOnShareHost('GET', '/api/site/config')).toBe(true)
    expect(isAllowedOnShareHost('GET', '/api/files/AB23CD')).toBe(true)
    expect(isAllowedOnShareHost('GET', '/api/files/AB23CD/download')).toBe(true)
    expect(isAllowedOnShareHost('GET', '/api/pastes/AB23CD')).toBe(true)
    expect(isAllowedOnShareHost('GET', '/api/shared/notes/AB23CD')).toBe(true)
    expect(isAllowedOnShareHost('GET', '/api/shared/anniversaries/AB23CD')).toBe(true)
    expect(isAllowedOnShareHost('GET', '/api/anniv-bg/uuid.jpg')).toBe(true)
    expect(isAllowedOnShareHost('GET', '/api/cal/token123')).toBe(true)
    expect(isAllowedOnShareHost('GET', '/')).toBe(true)
  })

  it('拦截私有接口与所有写操作', () => {
    expect(isAllowedOnShareHost('GET', '/api/vault')).toBe(false)
    expect(isAllowedOnShareHost('GET', '/api/admin/users')).toBe(false)
    expect(isAllowedOnShareHost('GET', '/api/admin/site')).toBe(false)
    expect(isAllowedOnShareHost('GET', '/api/images')).toBe(false)
    expect(isAllowedOnShareHost('POST', '/api/auth/login')).toBe(false)
    expect(isAllowedOnShareHost('POST', '/api/images')).toBe(false)
    expect(isAllowedOnShareHost('DELETE', '/api/files/AB23CD')).toBe(false)
  })
})

describe('serveShareHtml', () => {
  it('为外链域名入口 HTML 注入 ot-share-host 标记并禁用缓存', async () => {
    const fakeEnv = {
      ASSETS: {
        fetch: async () => new Response('<html><head><title>OTools</title></head><body></body></html>', {
          headers: { 'Content-Type': 'text/html; charset=utf-8' },
        }),
      },
    } as any
    const res = await serveShareHtml(new Request('https://s.example.com/'), fakeEnv)
    expect(res.headers.get('Cache-Control')).toBe('no-store')
    expect(await res.text()).toContain('<meta name="ot-share-host" content="1">')
  })
})
