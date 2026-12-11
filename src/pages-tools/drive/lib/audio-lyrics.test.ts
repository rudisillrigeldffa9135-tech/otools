import { describe, expect, it } from 'vitest'
import { parseAudioMetadataBytes, parseLrc } from './audio-lyrics'

describe('audio-lyrics parser', () => {
  it('parses LRC timestamps and sorts chronologically', () => {
    const lrc = '[00:12.50]第二句\n[00:02.00][00:25.10]重复句\n[invalid]忽略'
    const lines = parseLrc(lrc)
    expect(lines).toEqual([
      { time: 2, text: '重复句' },
      { time: 12.5, text: '第二句' },
      { time: 25.1, text: '重复句' },
    ])
  })

  it('extracts ID3v2 USLT lyrics and TIT2 title from MP3 header bytes', () => {
    const encoder = new TextEncoder()
    const titlePayload = new Uint8Array([3, ...encoder.encode('Test Song')])
    const usltPayload = new Uint8Array([3, 122, 104, 111, 0, ...encoder.encode('[00:01.00]Hello Lyrics')])

    function makeFrame(id: string, payload: Uint8Array) {
      const f = new Uint8Array(10 + payload.length)
      f.set(encoder.encode(id), 0)
      f[4] = (payload.length >>> 24) & 0xFF
      f[5] = (payload.length >>> 16) & 0xFF
      f[6] = (payload.length >>> 8) & 0xFF
      f[7] = payload.length & 0xFF
      f.set(payload, 10)
      return f
    }

    const f1 = makeFrame('TIT2', titlePayload)
    const f2 = makeFrame('USLT', usltPayload)
    const total = f1.length + f2.length
    const buf = new Uint8Array(10 + total)
    buf.set(encoder.encode('ID3'), 0)
    buf[3] = 3
    buf[6] = (total >>> 21) & 0x7F
    buf[7] = (total >>> 14) & 0x7F
    buf[8] = (total >>> 7) & 0x7F
    buf[9] = total & 0x7F
    buf.set(f1, 10)
    buf.set(f2, 10 + f1.length)

    const meta = parseAudioMetadataBytes(buf)
    expect(meta.title).toBe('Test Song')
    expect(meta.lrcLines).toEqual([{ time: 1, text: 'Hello Lyrics' }])
  })
})
