import { describe, expect, it } from 'vitest'
import { looksLikeLxScript, normalizeKgSongs, normalizeKwSongs, normalizeWySongs, parseLxSourceHeader } from './music'

describe('music LX source helpers', () => {
  it('parses @name, @version, @author from LX source header', () => {
    const script = `/**
     * @name 测试音源
     * @version 2.1.0
     * @author Tester
     * @description demo
     */
    const { EVENT_NAMES, on } = globalThis.lx;
    on(EVENT_NAMES.request, ({ action }) => action === 'musicUrl' ? Promise.resolve('') : Promise.reject());`
    expect(looksLikeLxScript(script)).toBe(true)
    expect(parseLxSourceHeader(script)).toEqual({
      name: '测试音源',
      version: '2.1.0',
      author: 'Tester',
      description: 'demo',
    })
  })

  it('normalizes kw, kg, and wy song lists', () => {
    const kw = normalizeKwSongs([{ MUSICRID: 'MUSIC_12345', SONGNAME: '晴天', ARTIST: '周杰伦', DURATION: 269 }])
    expect(kw[0]).toMatchObject({ id: '12345', name: '晴天', singer: '周杰伦', source: 'kw', interval: '04:29' })

    const kg = normalizeKgSongs([{ FileHash: 'ABC123', SongName: '<em>稻香</em>', SingerName: '周杰伦', Duration: 223 }])
    expect(kg[0]).toMatchObject({ id: 'ABC123', name: '稻香', singer: '周杰伦', source: 'kg', interval: '03:43' })

    const wy = normalizeWySongs([{ id: 998, name: '七里香', artists: [{ name: '周杰伦' }], duration: 299000 }])
    expect(wy[0]).toMatchObject({ id: '998', name: '七里香', singer: '周杰伦', source: 'wy', interval: '04:59' })
  })
})
