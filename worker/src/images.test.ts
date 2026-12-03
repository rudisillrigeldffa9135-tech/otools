// @vitest-environment node
import { detectImageFormat, imageObjectKey, isImageExpired, parseImageSlug } from './images'

describe('detectImageFormat', () => {
  it('识别 JPEG / PNG / GIF / WebP / AVIF 魔数', () => {
    expect(detectImageFormat(new Uint8Array([0xFF, 0xD8, 0xFF, 0xE0, 0, 0, 0, 0, 0, 0, 0, 0]))).toEqual({
      ext: 'jpg',
      mime: 'image/jpeg',
    })
    expect(detectImageFormat(new Uint8Array([0x89, 0x50, 0x4E, 0x47, 0x0D, 0x0A, 0x1A, 0x0A, 0, 0, 0, 0]))).toEqual({
      ext: 'png',
      mime: 'image/png',
    })
    expect(detectImageFormat(new TextEncoder().encode('GIF89a000000'))).toEqual({
      ext: 'gif',
      mime: 'image/gif',
    })
    expect(detectImageFormat(new TextEncoder().encode('GIF87a000000'))).toEqual({
      ext: 'gif',
      mime: 'image/gif',
    })
    expect(detectImageFormat(new TextEncoder().encode('RIFF1234WEBP'))).toEqual({
      ext: 'webp',
      mime: 'image/webp',
    })
    expect(detectImageFormat(new TextEncoder().encode('0000ftypavif'))).toEqual({
      ext: 'avif',
      mime: 'image/avif',
    })
  })

  it('拒绝 SVG、HTML、空数据与未知格式', () => {
    expect(detectImageFormat(new TextEncoder().encode('<svg xmlns="http://www.w3.org/2000/svg"></svg>'))).toBeNull()
    expect(detectImageFormat(new TextEncoder().encode('<html><script>alert(1)</script></html>'))).toBeNull()
    expect(detectImageFormat(new Uint8Array([0xFF, 0xD8]))).toBeNull()
    expect(detectImageFormat(new Uint8Array(16))).toBeNull()
  })
})

describe('parseImageSlug', () => {
  it('支持带或不带扩展名的短链', () => {
    expect(parseImageSlug('ab23cd')).toEqual({ code: 'AB23CD', ext: '' })
    expect(parseImageSlug('ab23cd.webp')).toEqual({ code: 'AB23CD', ext: 'webp' })
    expect(parseImageSlug('ab23cd.PNG')).toEqual({ code: 'AB23CD', ext: 'png' })
  })

  it('拒绝非法短链或扩展名', () => {
    expect(parseImageSlug('')).toBeNull()
    expect(parseImageSlug('.png')).toBeNull()
    expect(parseImageSlug('ab23cd.verylongext')).toBeNull()
  })
})

describe('imageObjectKey & isImageExpired', () => {
  it('31 天内放 tmp/img，永久或更长放 keep/img', () => {
    expect(imageObjectKey(7, 30 * 86400, 'webp', 'id1')).toBe('tmp/img/7/id1.webp')
    expect(imageObjectKey(7, 0, 'png', 'id2')).toBe('keep/img/7/id2.png')
    expect(imageObjectKey(7, 60 * 86400, 'jpg', 'id3')).toBe('keep/img/7/id3.jpg')
  })

  it('正确判断过期时间', () => {
    expect(isImageExpired({ expires_at: 0 }, 2_000_000_000)).toBe(false)
    expect(isImageExpired({ expires_at: 1_000 }, 999)).toBe(false)
    expect(isImageExpired({ expires_at: 1_000 }, 1_000)).toBe(true)
    expect(isImageExpired({ expires_at: 1_000 }, 1_001)).toBe(true)
  })
})
