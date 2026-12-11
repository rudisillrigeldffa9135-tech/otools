import type { ILxSong } from '@/api/music'
import { decompressSync, inflateSync } from 'fflate'

export interface ParsedLxPlaylist {
  name: string
  songs: ILxSong[]
}

function normalizeSong(raw: any): ILxSong | null {
  if (!raw || typeof raw !== 'object')
    return null
  const name = String(raw.name || raw.title || '').trim()
  if (!name)
    return null
  const id = String(raw.id || raw.songmid || raw.hash || `${name}-${raw.singer || ''}`)
  return {
    id,
    name: name.slice(0, 120),
    singer: String(raw.singer || raw.artist || '未知歌手').slice(0, 80),
    source: String(raw.source || 'kw'),
    interval: raw.interval ? String(raw.interval) : '',
    meta: (raw.meta && typeof raw.meta === 'object') ? raw.meta : { songId: raw.songmid || raw.id, hash: raw.hash },
  }
}

function normalizeSongArray(arr: unknown): ILxSong[] {
  if (!Array.isArray(arr))
    return []
  return arr.map(normalizeSong).filter((x): x is ILxSong => Boolean(x))
}

/** 解析 LX Music 导出的 JSON 对象（支持 allData、playListPart_v2、playList 等格式） */
export function parseLxPlaylistJson(rawObj: any): ParsedLxPlaylist[] {
  if (!rawObj || typeof rawObj !== 'object')
    return []

  const lists: ParsedLxPlaylist[] = []

  // 格式 1：allData / 完整备份（含 defaultList / loveList / userList）
  const root = rawObj.data && typeof rawObj.data === 'object' && !Array.isArray(rawObj.data)
    ? rawObj.data
    : rawObj

  if (Array.isArray(root.defaultList)) {
    const songs = normalizeSongArray(root.defaultList)
    if (songs.length)
      lists.push({ name: '试听列表 (LX)', songs })
  }
  if (Array.isArray(root.loveList)) {
    const songs = normalizeSongArray(root.loveList)
    if (songs.length)
      lists.push({ name: '我的收藏 (LX)', songs })
  }
  if (Array.isArray(root.userList)) {
    for (const ul of root.userList) {
      const songs = normalizeSongArray(ul?.list || ul?.songs)
      if (songs.length)
        lists.push({ name: String(ul?.name || '自定义歌单'), songs })
    }
  }

  // 格式 2：playListPart_v2 / 单歌单导出 { type: 'playListPart_v2', data: { name, list } }
  if (!lists.length && Array.isArray(root.list)) {
    const songs = normalizeSongArray(root.list)
    if (songs.length)
      lists.push({ name: String(root.name || 'LX 导入歌单'), songs })
  }

  // 格式 3：直接为歌曲数组
  if (!lists.length && Array.isArray(rawObj)) {
    const songs = normalizeSongArray(rawObj)
    if (songs.length)
      lists.push({ name: 'LX 导入歌单', songs })
  }

  return lists
}

/** 解析上传的 .json 或 .lxmc（zlib/gzip/deflate 压缩）文件 */
export async function parseLxPlaylistBytes(bytes: Uint8Array): Promise<ParsedLxPlaylist[]> {
  let text = ''
  const looksText = bytes.length > 0 && (bytes[0] === 0x7B || bytes[0] === 0x5B || bytes[0] === 0x20 || bytes[0] === 0xEF)
  if (!looksText && bytes.length >= 2) {
    try {
      const out = decompressSync(bytes)
      text = new TextDecoder('utf-8').decode(out)
    }
    catch {
      try {
        const out = inflateSync(bytes)
        text = new TextDecoder('utf-8').decode(out)
      }
      catch {
        text = new TextDecoder('utf-8').decode(bytes)
      }
    }
  }
  else {
    text = new TextDecoder('utf-8').decode(bytes)
  }
  const parsed = JSON.parse(text.replace(/^\uFEFF/, '').trim())
  return parseLxPlaylistJson(parsed)
}
