import { zlibSync } from 'fflate'
import { describe, expect, it } from 'vitest'
import { parseLxPlaylistBytes, parseLxPlaylistJson } from './lx-import'

describe('lx-import', () => {
  it('parses LX allData backup JSON into playlists', () => {
    const data = {
      type: 'allData',
      data: {
        defaultList: [{ id: '1', name: '晴天', singer: '周杰伦', source: 'tx' }],
        loveList: [{ id: '2', name: '稻香', singer: '周杰伦', source: 'kw' }],
        userList: [{ name: '车载', list: [{ id: '3', name: '夜曲', singer: '周杰伦', source: 'wy' }] }],
      },
    }
    const lists = parseLxPlaylistJson(data)
    expect(lists).toHaveLength(3)
    expect(lists[0].name).toBe('试听列表 (LX)')
    expect(lists[1].name).toBe('我的收藏 (LX)')
    expect(lists[2]).toMatchObject({ name: '车载', songs: [{ name: '夜曲', source: 'wy' }] })
  })

  it('decompresses zlib .lxmc bytes and parses playlist', async () => {
    const json = JSON.stringify({
      type: 'playListPart_v2',
      data: { name: '精选', list: [{ id: '9', name: '七里香', singer: '周杰伦', source: 'kw' }] },
    })
    const compressed = zlibSync(new TextEncoder().encode(json))
    const lists = await parseLxPlaylistBytes(compressed)
    expect(lists).toEqual([
      {
        name: '精选',
        songs: [{ id: '9', name: '七里香', singer: '周杰伦', source: 'kw', interval: '', meta: { songId: '9', hash: undefined } }],
      },
    ])
  })
})
