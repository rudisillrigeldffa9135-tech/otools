import { describe, expect, it } from 'vitest'
import { extractTvboxSites } from './movie'
import { assertSafeHttpUrl } from './storage/net-guard'

describe('movie & net-guard helpers', () => {
  it('extracts CMS sites from TVBox JSON with comments', () => {
    const raw = `
    // TVBox config
    {
      "sites": [
        { "key": "a", "name": "资源A", "type": 1, "api": "https://example.com/api.php/provide/vod/" },
        { "key": "b", "name": "爬虫B", "type": 3, "api": "csp_Bili" },
        { "key": "c", "name": "资源C", "type": 0, "api": "https://foo.bar/api.php/provide/vod/at/xml/" }
      ]
    }`
    const sites = extractTvboxSites(raw)
    expect(sites).toHaveLength(2)
    expect(sites[0]).toMatchObject({ name: '资源A', apiUrl: 'https://example.com/api.php/provide/vod/' })
    expect(sites[1]).toMatchObject({ name: '资源C' })
  })

  it('blocks private IP and non-http URLs in assertSafeHttpUrl', () => {
    expect(() => assertSafeHttpUrl('http://127.0.0.1/api')).toThrow()
    expect(() => assertSafeHttpUrl('http://192.168.1.10/api')).toThrow()
    expect(() => assertSafeHttpUrl('http://localhost:8787')).toThrow()
    expect(() => assertSafeHttpUrl('file:///etc/passwd')).toThrow()
    expect(assertSafeHttpUrl('https://api.example.com/v1').hostname).toBe('api.example.com')
  })
})
