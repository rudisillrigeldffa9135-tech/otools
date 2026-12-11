/**
 * 轻量级音频元数据与内嵌歌词解析器（零第三方依赖）：
 * - 通过 HTTP Range 仅拉取前 128 KB 字节即可解析 MP3 (ID3v2 USLT/SYLT/APIC) 与 FLAC (VORBIS_COMMENT / PICTURE)
 * - 支持标准 LRC 时间轴解析与同步高亮
 */

export interface LyricLine {
  time: number // 秒
  text: string
}

export interface ParsedAudioMeta {
  title?: string
  artist?: string
  album?: string
  coverUrl?: string
  rawLyrics?: string
  lrcLines: LyricLine[]
}

/** 解析 LRC 歌词文本为按时间排序的数组 */
export function parseLrc(raw: string): LyricLine[] {
  if (!raw || !raw.trim())
    return []
  const lines: LyricLine[] = []
  const timeRe = /\[(\d{1,3}):(\d{2})(?:[.:](\d{1,3}))?\]/g
  for (const row of raw.split(/\r?\n/)) {
    const matches = [...row.matchAll(timeRe)]
    if (!matches.length)
      continue
    const text = row.replace(timeRe, '').trim()
    if (!text)
      continue
    for (const m of matches) {
      const min = Number(m[1])
      const sec = Number(m[2])
      const msRaw = m[3] || '0'
      const ms = msRaw.length === 1 ? Number(msRaw) * 100 : msRaw.length === 2 ? Number(msRaw) * 10 : Number(msRaw)
      lines.push({ time: min * 60 + sec + ms / 1000, text })
    }
  }
  return lines.sort((a, b) => a.time - b.time)
}

function decodeId3Text(bytes: Uint8Array, encoding: number): string {
  if (!bytes.length)
    return ''
  try {
    if (encoding === 0)
      return new TextDecoder('latin1').decode(bytes).replace(/\0+$/, '')
    if (encoding === 1) {
      // UTF-16 with BOM
      if (bytes.length >= 2 && bytes[0] === 0xFF && bytes[1] === 0xFE)
        return new TextDecoder('utf-16le').decode(bytes.subarray(2)).replace(/\0+$/, '')
      if (bytes.length >= 2 && bytes[0] === 0xFE && bytes[1] === 0xFF)
        return new TextDecoder('utf-16be').decode(bytes.subarray(2)).replace(/\0+$/, '')
      return new TextDecoder('utf-16le').decode(bytes).replace(/\0+$/, '')
    }
    if (encoding === 2)
      return new TextDecoder('utf-16be').decode(bytes).replace(/\0+$/, '')
    return new TextDecoder('utf-8').decode(bytes).replace(/\0+$/, '')
  }
  catch {
    return new TextDecoder('utf-8').decode(bytes).replace(/\0+$/, '')
  }
}

function skipNullTerminated(bytes: Uint8Array, start: number, encoding: number): number {
  const isUtf16 = encoding === 1 || encoding === 2
  if (isUtf16) {
    for (let i = start; i + 1 < bytes.length; i += 2) {
      if (bytes[i] === 0 && bytes[i + 1] === 0)
        return i + 2
    }
    return bytes.length
  }
  for (let i = start; i < bytes.length; i++) {
    if (bytes[i] === 0)
      return i + 1
  }
  return bytes.length
}

function parseId3v2(buf: Uint8Array): Partial<ParsedAudioMeta> {
  if (buf.length < 10 || buf[0] !== 0x49 || buf[1] !== 0x44 || buf[2] !== 0x33) // 'ID3'
    return {}
  const version = buf[3]
  const flags = buf[5]
  const tagSize = ((buf[6] & 0x7F) << 21) | ((buf[7] & 0x7F) << 14) | ((buf[8] & 0x7F) << 7) | (buf[9] & 0x7F)
  let pos = 10
  if (flags & 0x40) {
    // Extended header
    if (pos + 4 <= buf.length) {
      const extSize = (buf[pos] << 24) | (buf[pos + 1] << 16) | (buf[pos + 2] << 8) | buf[pos + 3]
      pos += Math.max(4, extSize)
    }
  }
  const end = Math.min(buf.length, 10 + tagSize)
  const out: Partial<ParsedAudioMeta> = {}

  while (pos + 10 <= end) {
    const id = String.fromCharCode(buf[pos], buf[pos + 1], buf[pos + 2], buf[pos + 3])
    if (!/^[A-Z0-9]{4}$/.test(id))
      break
    const frameSize = version >= 4
      ? ((buf[pos + 4] & 0x7F) << 21) | ((buf[pos + 5] & 0x7F) << 14) | ((buf[pos + 6] & 0x7F) << 7) | (buf[pos + 7] & 0x7F)
      : ((buf[pos + 4] << 24) | (buf[pos + 5] << 16) | (buf[pos + 6] << 8) | buf[pos + 7]) >>> 0
    pos += 10
    if (frameSize <= 0 || pos + frameSize > end)
      break
    const data = buf.subarray(pos, pos + frameSize)
    pos += frameSize

    if (id === 'TIT2') {
      out.title = decodeId3Text(data.subarray(1), data[0])
    }
    else if (id === 'TPE1') {
      out.artist = decodeId3Text(data.subarray(1), data[0])
    }
    else if (id === 'TALB') {
      out.album = decodeId3Text(data.subarray(1), data[0])
    }
    else if (id === 'USLT' && data.length > 4) {
      const enc = data[0]
      const descEnd = skipNullTerminated(data, 4, enc)
      const lyric = decodeId3Text(data.subarray(descEnd), enc)
      if (lyric)
        out.rawLyrics = lyric
    }
    else if (id === 'SYLT' && !out.rawLyrics && data.length > 6) {
      const enc = data[0]
      const tsFmt = data[4]
      let p = skipNullTerminated(data, 6, enc)
      const lines: string[] = []
      while (p < data.length) {
        const textEnd = skipNullTerminated(data, p, enc)
        const text = decodeId3Text(data.subarray(p, textEnd - (enc === 1 || enc === 2 ? 2 : 1)), enc).trim()
        p = textEnd
        if (p + 4 > data.length)
          break
        const ts = ((data[p] << 24) | (data[p + 1] << 16) | (data[p + 2] << 8) | data[p + 3]) >>> 0
        p += 4
        if (tsFmt === 2 && text) {
          const min = Math.floor(ts / 60000)
          const sec = Math.floor((ts % 60000) / 1000)
          const cs = Math.floor((ts % 1000) / 10)
          lines.push(`[${String(min).padStart(2, '0')}:${String(sec).padStart(2, '0')}.${String(cs).padStart(2, '0')}]${text}`)
        }
        else if (text) {
          lines.push(text)
        }
      }
      if (lines.length)
        out.rawLyrics = lines.join('\n')
    }
    else if (id === 'APIC' && !out.coverUrl && data.length > 4) {
      const enc = data[0]
      const mimeEnd = skipNullTerminated(data, 1, 0)
      const mime = decodeId3Text(data.subarray(1, mimeEnd - 1), 0) || 'image/jpeg'
      const descEnd = skipNullTerminated(data, mimeEnd + 1, enc)
      const imgBytes = data.subarray(descEnd)
      if (imgBytes.length > 16 && typeof URL !== 'undefined')
        out.coverUrl = URL.createObjectURL(new Blob([imgBytes as unknown as ArrayBuffer], { type: mime }))
    }
  }
  return out
}

function parseFlac(buf: Uint8Array): Partial<ParsedAudioMeta> {
  if (buf.length < 8 || buf[0] !== 0x66 || buf[1] !== 0x4C || buf[2] !== 0x61 || buf[3] !== 0x43) // 'fLaC'
    return {}
  const view = new DataView(buf.buffer, buf.byteOffset, buf.byteLength)
  let pos = 4
  const out: Partial<ParsedAudioMeta> = {}

  while (pos + 4 <= buf.length) {
    const header = buf[pos]
    const isLast = (header & 0x80) !== 0
    const blockType = header & 0x7F
    const blockLen = (buf[pos + 1] << 16) | (buf[pos + 2] << 8) | buf[pos + 3]
    pos += 4
    if (pos + blockLen > buf.length)
      break
    const block = buf.subarray(pos, pos + blockLen)
    pos += blockLen

    if (blockType === 4 && block.length >= 8) {
      // VORBIS_COMMENT (little-endian uint32)
      let p = 0
      const vendorLen = new DataView(block.buffer, block.byteOffset, block.byteLength).getUint32(p, true)
      p += 4 + vendorLen
      if (p + 4 <= block.length) {
        const count = new DataView(block.buffer, block.byteOffset, block.byteLength).getUint32(p, true)
        p += 4
        const dec = new TextDecoder('utf-8')
        for (let i = 0; i < count && p + 4 <= block.length; i++) {
          const len = new DataView(block.buffer, block.byteOffset, block.byteLength).getUint32(p, true)
          p += 4
          if (p + len > block.length)
            break
          const entry = dec.decode(block.subarray(p, p + len))
          p += len
          const eq = entry.indexOf('=')
          if (eq <= 0)
            continue
          const key = entry.slice(0, eq).toUpperCase()
          const val = entry.slice(eq + 1)
          if (key === 'TITLE')
            out.title = val
          else if (key === 'ARTIST')
            out.artist = val
          else if (key === 'ALBUM')
            out.album = val
          else if ((key === 'LYRICS' || key === 'UNSYNCEDLYRICS') && val.trim())
            out.rawLyrics = val
        }
      }
    }
    else if (blockType === 6 && !out.coverUrl && block.length >= 32) {
      // PICTURE
      const bv = new DataView(block.buffer, block.byteOffset, block.byteLength)
      let p = 4
      const mimeLen = bv.getUint32(p, false)
      p += 4
      const mime = new TextDecoder('latin1').decode(block.subarray(p, p + mimeLen)) || 'image/jpeg'
      p += mimeLen
      const descLen = bv.getUint32(p, false)
      p += 4 + descLen + 16 // skip width/height/depth/colors
      if (p + 4 <= block.length) {
        const dataLen = bv.getUint32(p, false)
        p += 4
        if (p + dataLen <= block.length && typeof URL !== 'undefined')
          out.coverUrl = URL.createObjectURL(new Blob([block.subarray(p, p + dataLen) as unknown as ArrayBuffer], { type: mime }))
      }
    }

    if (isLast)
      break
  }
  void view
  return out
}

export function parseAudioMetadataBytes(buf: Uint8Array): ParsedAudioMeta {
  const meta = buf[0] === 0x66 && buf[1] === 0x4C ? parseFlac(buf) : parseId3v2(buf)
  const rawLyrics = meta.rawLyrics || ''
  return {
    ...meta,
    rawLyrics,
    lrcLines: parseLrc(rawLyrics),
  }
}

/** 通过 HTTP Range 仅拉取音频前 128 KB 提取内嵌歌词与封面 */
export async function fetchEmbeddedAudioMeta(audioUrl: string): Promise<ParsedAudioMeta> {
  try {
    const res = await fetch(audioUrl, { headers: { Range: 'bytes=0-131071' } })
    if (!res.ok && res.status !== 206)
      return { lrcLines: [] }
    const buf = new Uint8Array(await res.arrayBuffer())
    return parseAudioMetadataBytes(buf)
  }
  catch {
    return { lrcLines: [] }
  }
}
