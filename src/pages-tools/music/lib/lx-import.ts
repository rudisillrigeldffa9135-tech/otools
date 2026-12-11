import type { ILxSong } from '@/api/music'
import { decompressSync, gunzipSync, inflateSync, unzlibSync } from 'fflate'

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
  const meta = raw.meta && typeof raw.meta === 'object' ? raw.meta : undefined
  const id = String(raw.id || raw.songmid || raw.hash || meta?.songId || meta?.hash || `${name}-${raw.singer || ''}`)
  return {
    id,
    name: name.slice(0, 120),
    singer: String(raw.singer || raw.artist || '未知歌手').slice(0, 80),
    source: String(raw.source || 'kw'),
    interval: raw.interval ? String(raw.interval) : '',
    meta: meta || { songId: raw.songmid || raw.id, hash: raw.hash },
  }
}

function normalizeSongArray(arr: unknown): ILxSong[] {
  if (!Array.isArray(arr))
    return []
  return arr.map(normalizeSong).filter((x): x is ILxSong => Boolean(x))
}

function extractListObject(obj: any, fallbackName: string): ParsedLxPlaylist | null {
  if (!obj || typeof obj !== 'object')
    return null
  const arr = Array.isArray(obj) ? obj : (obj.list || obj.songs)
  const songs = normalizeSongArray(arr)
  if (!songs.length)
    return null
  return { name: String(obj.name || fallbackName), songs }
}

/** 解析 LX Music 导出的 JSON 对象（支持安卓/PC allData、playList_v2、playListPart_v2 等格式） */
export function parseLxPlaylistJson(rawObj: any): ParsedLxPlaylist[] {
  if (!rawObj || typeof rawObj !== 'object')
    return []

  const lists: ParsedLxPlaylist[] = []

  // 格式 0：安卓/PC playList_v2 / playListPart_v2，data 为歌单数组 [{ id, name, list }]
  if (Array.isArray(rawObj.data)) {
    for (const item of rawObj.data) {
      const pl = extractListObject(item, 'LX 导入歌单')
      if (pl)
        lists.push(pl)
    }
    if (lists.length)
      return lists
    // 也可能是歌曲数组
    const directSongs = normalizeSongArray(rawObj.data)
    if (directSongs.length)
      return [{ name: String(rawObj.name || 'LX 导入歌单'), songs: directSongs }]
  }

  // 格式 1：allData / 完整备份（含 defaultList / loveList / userList / playList）
  const root = rawObj.data && typeof rawObj.data === 'object' && !Array.isArray(rawObj.data)
    ? rawObj.data
    : rawObj

  const defaultPl = extractListObject(root.defaultList, '试听列表 (LX)')
  if (defaultPl)
    lists.push(defaultPl)

  const lovePl = extractListObject(root.loveList, '我的收藏 (LX)')
  if (lovePl)
    lists.push(lovePl)

  for (const key of ['userList', 'playList', 'lists']) {
    if (Array.isArray(root[key])) {
      for (const ul of root[key]) {
        const pl = extractListObject(ul, '自定义歌单')
        if (pl)
          lists.push(pl)
      }
    }
  }

  // 格式 2：单歌单导出 { name, list } 或 { name, songs }
  if (!lists.length) {
    const single = extractListObject(root, 'LX 导入歌单')
    if (single)
      lists.push(single)
  }

  // 格式 3：直接为歌曲数组或歌单数组
  if (!lists.length && Array.isArray(rawObj)) {
    for (const item of rawObj) {
      const pl = extractListObject(item, 'LX 导入歌单')
      if (pl)
        lists.push(pl)
    }
    if (!lists.length) {
      const songs = normalizeSongArray(rawObj)
      if (songs.length)
        lists.push({ name: 'LX 导入歌单', songs })
    }
  }

  return lists
}

function tryDecompress(bytes: Uint8Array): string {
  for (const fn of [decompressSync, unzlibSync, gunzipSync, inflateSync]) {
    try {
      const out = fn(bytes)
      const txt = new TextDecoder('utf-8').decode(out).replace(/^\uFEFF/, '').trim()
      if (txt.startsWith('{') || txt.startsWith('['))
        return txt
    }
    catch {}
  }
  return ''
}

/** 解析上传的 .json 或 .lxmc（zlib/gzip/deflate 压缩）文件 */
export async function parseLxPlaylistBytes(bytes: Uint8Array): Promise<ParsedLxPlaylist[]> {
  let text = ''
  const looksText = bytes.length > 0 && (bytes[0] === 0x7B || bytes[0] === 0x5B || bytes[0] === 0x20 || bytes[0] === 0xEF)
  if (!looksText && bytes.length >= 2) {
    text = tryDecompress(bytes)
    // 部分安卓端 .lxmc 可能在头部带魔数或版本字节，尝试跳过前 4~16 字节寻找 zlib(0x78) / gzip(0x1f 0x8b) 头
    if (!text) {
      for (let i = 1; i <= Math.min(32, bytes.length - 2); i++) {
        if ((bytes[i] === 0x78 && (bytes[i + 1] === 0x9C || bytes[i + 1] === 0x01 || bytes[i + 1] === 0xDA)) || (bytes[i] === 0x1F && bytes[i + 1] === 0x8B)) {
          text = tryDecompress(bytes.subarray(i))
          if (text)
            break
        }
      }
    }
  }
  if (!text)
    text = new TextDecoder('utf-8').decode(bytes).replace(/^\uFEFF/, '').trim()

  const parsed = JSON.parse(text)
  return parseLxPlaylistJson(parsed)
}
