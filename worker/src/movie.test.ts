import { describe, expect, it } from 'vitest'
import { decodeTvboxRaw, extractTvboxSites, parseCmsXmlToJson } from './movie'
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

  it('decodes base64/stego TVBox config and converts XML CMS to JSON', async () => {
    const jsonStr = JSON.stringify({ sites: [{ key: 'k', name: '测试', type: 1, api: 'https://a.com/api.php/provide/vod/' }] })
    const b64 = btoa(unescape(encodeURIComponent(jsonStr)))
    const stego = `https://img.example.com/1.png**${b64}`
    const decoded = await decodeTvboxRaw(stego)
    expect(decoded).toContain('https://a.com/api.php/provide/vod/')

    const xml = `<rss version="5.1"><class><ty id="1">电影</ty></class><list page="1" pagecount="2"><video><id>101</id><name><![CDATA[测试片]]></name><dl><dd flag="m3u8"><![CDATA[正片$https://v.com/1.m3u8]]></dd></dl></video></list></rss>`
    const converted = parseCmsXmlToJson(xml)
    expect(converted.class).toEqual([{ type_id: '1', type_name: '电影' }])
    expect(converted.list[0]).toMatchObject({ vod_id: '101', vod_name: '测试片', vod_play_from: 'm3u8' })
  })

  it('blocks private IP and non-http URLs in assertSafeHttpUrl', () => {
    expect(() => assertSafeHttpUrl('http://127.0.0.1/api')).toThrow()
    expect(() => assertSafeHttpUrl('http://192.168.1.10/api')).toThrow()
    expect(() => assertSafeHttpUrl('http://localhost:8787')).toThrow()
    expect(() => assertSafeHttpUrl('file:///etc/passwd')).toThrow()
    expect(assertSafeHttpUrl('https://api.example.com/v1').hostname).toBe('api.example.com')
  })
})
