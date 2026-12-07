import { describe, expect, it } from 'vitest'
import { parseHttpRange, sanitizeDriveName, sanitizeMime } from './drive'
import { buildMultistatusXml, escapeXml, parseDavSegments } from './drive-dav'

describe('drive helpers', () => {
  it('parses HTTP Range headers accurately', () => {
    expect(parseHttpRange(null, 1000)).toBeNull()
    expect(parseHttpRange('bytes=0-99', 1000)).toEqual({ offset: 0, length: 100 })
    expect(parseHttpRange('bytes=500-', 1000)).toEqual({ offset: 500, length: 500 })
    expect(parseHttpRange('bytes=-200', 1000)).toEqual({ offset: 800, length: 200 })
    expect(parseHttpRange('bytes=0-2000', 1000)).toEqual({ offset: 0, length: 1000 })
    expect(parseHttpRange('bytes=1200-1300', 1000)).toBeNull()
  })

  it('sanitizes drive file names and mime types', () => {
    expect(sanitizeDriveName('  report 2026.pdf  ')).toBe('report 2026.pdf')
    expect(sanitizeDriveName('dir/sub/test.txt')).toBe('test.txt')
    expect(sanitizeMime('text/plain; charset=utf-8')).toBe('text/plain')
    expect(sanitizeMime('invalid mime')).toBe('application/octet-stream')
  })

  it('parses WebDAV paths safely and rejects traversal', () => {
    expect(parseDavSegments('/dav')).toEqual([])
    expect(parseDavSegments('/dav/')).toEqual([])
    expect(parseDavSegments('/dav/docs/hello%20world.txt')).toEqual(['docs', 'hello world.txt'])
    expect(parseDavSegments('/dav/folder/sub/')).toEqual(['folder', 'sub'])
    expect(parseDavSegments('/dav/../secret')).toBeNull()
    expect(parseDavSegments('/dav/%E0%A4%A')).toBeNull()
  })

  it('escapes XML and builds multistatus response', () => {
    expect(escapeXml('<a & "b">')).toBe('&lt;a &amp; &quot;b&quot;&gt;')
    const xml = buildMultistatusXml(['  <D:response/>'])
    expect(xml).toContain('xmlns:D="DAV:"')
    expect(xml).toContain('<D:response/>')
  })
})
