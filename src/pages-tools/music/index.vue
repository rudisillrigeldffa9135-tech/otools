<script lang="ts" setup>
import type { ILxSong, IMusicPlaylist, IMusicPoolItem, IMusicSource } from '@/api/music'
import type { ParsedAudioMeta } from '@/pages-tools/drive/lib/audio-lyrics'
import {
  addSongToPlaylist,
  deleteMusicPlaylist,
  deleteMusicSource,
  getMusicLyric,
  getMusicRanks,
  importMusicPlaylists,
  importMusicSource,
  listMusicPlaylists,
  listMusicPool,
  listMusicSources,
  saveMusicToDrive,
  searchMusic,
  syncMusicPool,
  toggleMusicSource,
} from '@/api/music'
import { authHeader } from '@/api/files'
import { fetchEmbeddedAudioMeta, parseLrc } from '@/pages-tools/drive/lib/audio-lyrics'
import { getEnvBaseUrl } from '@/utils'
import { copyText, toast } from '@/utils/common'
import { parseLxPlaylistBytes, parseLxPlaylistJson } from './lib/lx-import'
import { resolveMusicUrlInSandbox } from './lib/lx-sandbox'

definePage({
  style: { navigationBarTitleText: '在线音乐' },
})

type MusicTab = 'discover' | 'playlists' | 'sources'
type PlayMode = 'order' | 'loop' | 'random'
type SearchSource = 'kw' | 'kg' | 'wy'

const activeTab = ref<MusicTab>('discover')
const sources = ref<IMusicSource[]>([])
const pool = ref<IMusicPoolItem[]>([])
const playlists = ref<IMusicPlaylist[]>([])
const activePlaylistId = ref<number>(0)
const keyword = ref('')

// 搜索与排行榜
const searchSource = ref<SearchSource>('kw')
const searchKw = ref('')
const searching = ref(false)
const searchResults = ref<ILxSong[]>([])
const searchPage = ref(1)
const rankSource = ref<'wy' | 'kw'>('wy')
const rankSongs = ref<ILxSong[]>([])
const loadingRanks = ref(false)

// 播放器状态
const AUDIO_TAG = 'audio'
const audioRef = ref<HTMLAudioElement | null>(null)
const currentSong = ref<ILxSong | null>(null)
const currentAudioUrl = ref('')
const rawResolvedUrl = ref('')
const proxyTried = ref(false)
const playQueue = ref<ILxSong[]>([])
const playMode = ref<PlayMode>('order')
const quality = ref<'128k' | '320k' | 'flac'>('320k')
const resolving = ref(false)
const playerExpanded = ref(false)
const playerFullscreen = ref(false)
const selectedSourceId = ref<number>(0)
const drawerTab = ref<'lyric' | 'queue'>('lyric')
const audioMeta = ref<ParsedAudioMeta>({ lrcLines: [] })
const onlineLyrics = ref<Array<{ time: number, text: string }>>([])
const lyricLoading = ref(false)
const audioTime = ref(0)

// 导入表单
const showImportBox = ref(false)
const sourceInput = ref('')
const importingSource = ref(false)
const syncingPool = ref(false)
const lxListPaste = ref('')
const importingList = ref(false)
const newPlaylistName = ref('')

const enabledSources = computed(() => sources.value.filter(s => s.enabled))
const currentPlaylist = computed(() => playlists.value.find(p => p.id === activePlaylistId.value) || playlists.value[0] || null)

const currentSongs = computed<ILxSong[]>(() => {
  if (!currentPlaylist.value)
    return []
  try {
    const arr = JSON.parse(currentPlaylist.value.songs_json) as ILxSong[]
    const q = keyword.value.trim().toLowerCase()
    if (!q)
      return arr
    return arr.filter(s => s.name.toLowerCase().includes(q) || s.singer.toLowerCase().includes(q))
  }
  catch {
    return []
  }
})

const displayLrcLines = computed(() => {
  return onlineLyrics.value.length ? onlineLyrics.value : audioMeta.value.lrcLines
})

const currentCover = computed(() => {
  const pic = (currentSong.value?.meta?.picUrl as string) || ''
  return audioMeta.value.coverUrl || pic || ''
})

const activeLyricIdx = computed(() => {
  const lines = displayLrcLines.value
  if (!lines.length)
    return -1
  let idx = -1
  for (let i = 0; i < lines.length; i++) {
    if (audioTime.value >= lines[i].time)
      idx = i
    else
      break
  }
  return idx
})

const playModeLabel = computed(() => {
  if (playMode.value === 'loop')
    return '单曲循环'
  if (playMode.value === 'random')
    return '随机播放'
  return '列表顺序'
})

function musicStreamUrl(rawUrl: string) {
  const token = (authHeader().Authorization || '').replace(/^Bearer\s+/i, '')
  return `${getEnvBaseUrl()}/music/stream?url=${encodeURIComponent(rawUrl)}&token=${encodeURIComponent(token)}`
}

async function loadRanks(force = false) {
  const cacheKey = `otools:music:ranks:${rankSource.value}`
  if (!force) {
    try {
      const cached = uni.getStorageSync(cacheKey) as { ts?: number, list?: ILxSong[] } | null
      if (cached?.list?.length) {
        rankSongs.value = cached.list
        if (cached.ts && Date.now() - cached.ts < 30 * 60 * 1000)
          return
      }
    }
    catch {}
  }

  loadingRanks.value = !rankSongs.value.length
  try {
    const res = await getMusicRanks(rankSource.value)
    rankSongs.value = res.list || []
    if (rankSongs.value.length)
      uni.setStorageSync(cacheKey, { ts: Date.now(), list: rankSongs.value })
  }
  catch {
    if (!rankSongs.value.length)
      rankSongs.value = []
  }
  finally {
    loadingRanks.value = false
  }
}

async function loadAll() {
  const [srcRes, listRes] = await Promise.all([listMusicSources(), listMusicPlaylists()])
  sources.value = srcRes
  playlists.value = listRes
  if (!activePlaylistId.value && listRes.length)
    activePlaylistId.value = listRes[0].id
  if (!rankSongs.value.length)
    loadRanks()
}

onLoad(loadAll)

async function handleSearch(page = 1) {
  const kw = searchKw.value.trim()
  if (!kw) {
    searchResults.value = []
    return
  }
  searching.value = true
  searchPage.value = page
  try {
    const res = await searchMusic(kw, searchSource.value, page)
    searchResults.value = res.list || []
    if (!searchResults.value.length)
      toast('未找到相关歌曲，可切换平台再试')
  }
  catch (e: any) {
    toast(e?.message || '搜索失败')
  }
  finally {
    searching.value = false
  }
}

function clearSearch() {
  searchKw.value = ''
  searchResults.value = []
}

function switchRankSource(src: 'wy' | 'kw') {
  rankSource.value = src
  loadRanks()
}

async function playSong(song: ILxSong, queueContext?: ILxSong[]) {
  if (queueContext?.length)
    playQueue.value = queueContext
  else if (!playQueue.value.some(s => s.id === song.id && s.source === song.source))
    playQueue.value = [song, ...playQueue.value.slice(0, 99)]

  if (!enabledSources.value.length) {
    toast('请先在「音源」Tab 启用至少一个 LX 音源')
    activeTab.value = 'sources'
    return
  }

  currentSong.value = song
  resolving.value = true
  currentAudioUrl.value = ''
  audioMeta.value = { lrcLines: [] }
  onlineLyrics.value = []
  audioTime.value = 0

  // 并发拉取在线歌词
  lyricLoading.value = true
  getMusicLyric(song.source, song.id, song.name, song.singer)
    .then((res) => {
      if (res?.lyric) {
        const parsed = parseLrc(res.lyric)
        if (parsed.length) {
          onlineLyrics.value = parsed
        }
        else {
          onlineLyrics.value = res.lyric
            .split(/\r?\n/)
            .map(t => t.replace(/\[[^\]]*\]/g, '').trim())
            .filter(Boolean)
            .map(text => ({ time: 0, text }))
        }
      }
    })
    .catch(() => {})
    .finally(() => {
      lyricLoading.value = false
    })

  try {
    let resolvedUrl = ''
    let lastErr = ''
    const orderedSources = selectedSourceId.value
      ? enabledSources.value.filter(s => s.id === selectedSourceId.value)
      : enabledSources.value
    const targets = orderedSources.length ? orderedSources : enabledSources.value
    for (const src of targets) {
      try {
        const res = await resolveMusicUrlInSandbox(src.script, song, quality.value)
        resolvedUrl = res?.url || ''
        if (resolvedUrl)
          break
      }
      catch (e: any) {
        lastErr = e?.message || '音源解析失败'
      }
    }
    if (!resolvedUrl)
      return toast(lastErr || '所有启用音源均无法解析该歌曲')
    rawResolvedUrl.value = resolvedUrl
    if (resolvedUrl.startsWith('http://')) {
      proxyTried.value = true
      currentAudioUrl.value = musicStreamUrl(resolvedUrl)
    }
    else {
      proxyTried.value = false
      currentAudioUrl.value = resolvedUrl
    }
    // #ifdef H5
    nextTick(() => {
      audioRef.value?.play().catch(() => {})
    })
    if (currentAudioUrl.value.startsWith('/') || currentAudioUrl.value.startsWith(getEnvBaseUrl())) {
      fetchEmbeddedAudioMeta(currentAudioUrl.value).then((meta) => {
        audioMeta.value = meta
      })
    }
    // #endif
  }
  finally {
    resolving.value = false
  }
}

function togglePlayMode() {
  const order: PlayMode[] = ['order', 'loop', 'random']
  const idx = order.indexOf(playMode.value)
  playMode.value = order[(idx + 1) % order.length]
  toast(playModeLabel.value)
}

function playNext(step = 1) {
  const list = playQueue.value.length ? playQueue.value : currentSongs.value
  if (!list.length || !currentSong.value)
    return
  if (playMode.value === 'random' && list.length > 1) {
    const randIdx = Math.floor(Math.random() * list.length)
    playSong(list[randIdx])
    return
  }
  const idx = list.findIndex(s => s.id === currentSong.value?.id && s.source === currentSong.value?.source)
  const nextIdx = (idx + step + list.length) % list.length
  playSong(list[nextIdx])
}

function onAudioEnded() {
  if (playMode.value === 'loop') {
    // #ifdef H5
    if (audioRef.value) {
      audioRef.value.currentTime = 0
      audioRef.value.play().catch(() => {})
    }
    // #endif
    return
  }
  playNext(1)
}

function onAudioTimeUpdate(e: Event) {
  const target = e.target as HTMLAudioElement | null
  if (target)
    audioTime.value = target.currentTime
}

function onAudioError() {
  if (!proxyTried.value && rawResolvedUrl.value) {
    proxyTried.value = true
    currentAudioUrl.value = musicStreamUrl(rawResolvedUrl.value)
    return
  }
  toast('音频加载失败，可尝试切换其它音源或音质')
}

function seekAudio(timeSec: number) {
  // #ifdef H5
  if (audioRef.value) {
    audioRef.value.currentTime = timeSec
    audioRef.value.play().catch(() => {})
  }
  // #endif
}

async function handleCollectSong(song: ILxSong) {
  try {
    const targetId = activePlaylistId.value || undefined
    const res = await addSongToPlaylist({
      playlistId: targetId,
      name: targetId ? undefined : (newPlaylistName.value.trim() || '我喜欢的音乐'),
      song,
    })
    toast(`已加入歌单「${res.name}」`, 'success')
    playlists.value = await listMusicPlaylists()
    if (!activePlaylistId.value)
      activePlaylistId.value = res.playlistId
  }
  catch (e: any) {
    toast(e?.message || '收藏失败')
  }
}

async function handleSaveToDrive() {
  if (!currentAudioUrl.value || !currentSong.value)
    return
  const name = `${currentSong.value.singer} - ${currentSong.value.name}.mp3`.replace(/[\\/:*?"<>|]/g, '_')
  const res = await saveMusicToDrive(currentAudioUrl.value, name)
  toast(`已转存至轻网盘 /${res.folderName}/${res.fileName}`, 'success')
}

/* ---------------- 一键上传导入 LX 列表 ---------------- */

function triggerLxFilePick() {
  // #ifdef H5
  const input = document.createElement('input')
  input.type = 'file'
  input.accept = '.json,.lxmc,application/json'
  input.onchange = async () => {
    const file = input.files?.[0]
    if (!file)
      return
    importingList.value = true
    try {
      const buf = new Uint8Array(await file.arrayBuffer())
      const lists = await parseLxPlaylistBytes(buf)
      if (!lists.length)
        return toast('未识别到有效的 LX Music 歌单数据')
      const res = await importMusicPlaylists(lists)
      toast(`成功导入 ${res.importedLists} 个歌单（共 ${res.importedSongs} 首）`, 'success')
      showImportBox.value = false
      await loadAll()
    }
    catch (e: any) {
      toast(e?.message || '解析歌单文件失败')
    }
    finally {
      importingList.value = false
    }
  }
  input.click()
  // #endif
}

async function handlePasteLxList() {
  const raw = lxListPaste.value.trim()
  if (!raw)
    return toast('请先粘贴 LX Music 导出的 JSON 列表')
  importingList.value = true
  try {
    const lists = parseLxPlaylistJson(JSON.parse(raw))
    if (!lists.length)
      return toast('未识别到有效的 LX Music 歌单数据')
    const res = await importMusicPlaylists(lists)
    toast(`成功导入 ${res.importedLists} 个歌单（共 ${res.importedSongs} 首）`, 'success')
    lxListPaste.value = ''
    showImportBox.value = false
    await loadAll()
  }
  catch (e: any) {
    toast(e?.message || 'JSON 格式无效')
  }
  finally {
    importingList.value = false
  }
}

async function handleDeletePlaylist(pl: IMusicPlaylist) {
  await deleteMusicPlaylist(pl.id)
  if (activePlaylistId.value === pl.id)
    activePlaylistId.value = 0
  await loadAll()
  toast('已删除歌单', 'success')
}

/* ---------------- 音源管理 & GitHub 音源池 ---------------- */

async function switchTab(tab: MusicTab) {
  activeTab.value = tab
  if (tab === 'sources' && !pool.value.length)
    pool.value = await listMusicPool()
}

async function handleImportSource() {
  if (!sourceInput.value.trim())
    return toast('请输入音源脚本内容或直链 URL')
  importingSource.value = true
  try {
    await importMusicSource(sourceInput.value.trim())
    sourceInput.value = ''
    sources.value = await listMusicSources()
    toast('音源导入成功', 'success')
  }
  finally {
    importingSource.value = false
  }
}

async function handleToggleSource(src: IMusicSource) {
  await toggleMusicSource(src.id, !src.enabled)
  if (src.enabled && selectedSourceId.value === src.id)
    selectedSourceId.value = 0
  sources.value = await listMusicSources()
}

async function handleDeleteSource(src: IMusicSource) {
  await deleteMusicSource(src.id)
  if (selectedSourceId.value === src.id)
    selectedSourceId.value = 0
  sources.value = await listMusicSources()
  toast('已删除音源', 'success')
}

async function handleSyncPool() {
  syncingPool.value = true
  try {
    const res = await syncMusicPool()
    pool.value = await listMusicPool()
    toast(`同步 ${res.synced} 个，有效 ${res.okCount}/${res.probed}`, 'success')
  }
  finally {
    syncingPool.value = false
  }
}

async function handleImportFromPool(item: IMusicPoolItem) {
  await importMusicSource(item.raw_url, item.name)
  sources.value = await listMusicSources()
  toast(`已导入音源：${item.name}`, 'success')
}

function sourceTagLabel(s: string) {
  if (s === 'kw')
    return 'KW'
  if (s === 'kg')
    return 'KG'
  if (s === 'wy')
    return 'WY'
  if (s === 'tx')
    return 'TX'
  if (s === 'mg')
    return 'MG'
  return s.toUpperCase()
}
</script>

<template>
  <view class="min-h-screen bg-slate-50 pb-28 dark:bg-slate-950">
    <!-- 顶部紧凑 Tab -->
    <view class="sticky top-0 z-20 border-b border-slate-100 bg-white/95 px-3 py-2 backdrop-blur dark:border-slate-800 dark:bg-slate-900/95">
      <view class="grid grid-cols-3 gap-1 rounded-xl bg-slate-100 p-1 dark:bg-slate-800">
        <view
          class="rounded-lg py-1.5 text-center text-xs font-medium"
          :class="activeTab === 'discover' ? 'bg-white text-emerald-600 shadow-sm dark:bg-slate-900' : 'text-slate-500'"
          @click="switchTab('discover')"
        >
          发现与搜歌
        </view>
        <view
          class="rounded-lg py-1.5 text-center text-xs font-medium"
          :class="activeTab === 'playlists' ? 'bg-white text-emerald-600 shadow-sm dark:bg-slate-900' : 'text-slate-500'"
          @click="switchTab('playlists')"
        >
          我的歌单 ({{ playlists.length }})
        </view>
        <view
          class="rounded-lg py-1.5 text-center text-xs font-medium"
          :class="activeTab === 'sources' ? 'bg-white text-emerald-600 shadow-sm dark:bg-slate-900' : 'text-slate-500'"
          @click="switchTab('sources')"
        >
          音源 ({{ enabledSources.length }}/{{ sources.length }})
        </view>
      </view>
    </view>

    <!-- Tab 1: 发现与搜歌 (LX Music 核心界面) -->
    <view v-if="activeTab === 'discover'" class="px-3 pt-2.5 space-y-2.5">
      <!-- 平台选择 + 搜索栏 -->
      <view class="rounded-2xl bg-white p-2.5 shadow-sm space-y-2 dark:bg-slate-900">
        <view class="flex items-center gap-1.5">
          <view
            v-for="src in [{ id: 'kw', label: '酷我' }, { id: 'kg', label: '酷狗' }, { id: 'wy', label: '网易云' }]"
            :key="src.id"
            class="rounded-full px-2.5 py-0.5 text-[11px] font-medium"
            :class="searchSource === src.id ? 'bg-emerald-500 text-white' : 'bg-slate-100 text-slate-600 dark:bg-slate-800 dark:text-slate-300'"
            @click="searchSource = src.id as SearchSource"
          >
            {{ src.label }}
          </view>
          <text class="ml-auto text-[10px] text-slate-400">
            {{ enabledSources.length ? `已启用 ${enabledSources.length} 个音源` : '未启用音源' }}
          </text>
        </view>
        <view class="flex items-center gap-1.5">
          <input
            v-model="searchKw"
            placeholder="搜索歌名 / 歌手 / 专辑..."
            class="flex-1 rounded-xl bg-slate-100 px-3 py-1.5 text-xs dark:bg-slate-800"
            confirm-type="search"
            @confirm="handleSearch(1)"
          >
          <view
            v-if="searchKw"
            class="rounded-lg bg-slate-200 px-2 py-1.5 text-[11px] text-slate-600 dark:bg-slate-700 dark:text-slate-200"
            @click="clearSearch"
          >
            清空
          </view>
          <view
            class="rounded-xl bg-emerald-600 px-3 py-1.5 text-xs text-white font-medium"
            @click="handleSearch(1)"
          >
            {{ searching ? '搜索中' : '搜索' }}
          </view>
        </view>
        <scroll-view v-if="enabledSources.length" scroll-x class="whitespace-nowrap">
          <view class="inline-flex items-center gap-1">
            <text class="text-[10px] text-slate-400">音源:</text>
            <view
              class="rounded-full px-2 py-0.5 text-[10px]"
              :class="selectedSourceId === 0 ? 'bg-emerald-500 text-white' : 'bg-slate-100 text-slate-500 dark:bg-slate-800'"
              @click="selectedSourceId = 0"
            >
              自动轮询
            </view>
            <view
              v-for="es in enabledSources"
              :key="es.id"
              class="rounded-full px-2 py-0.5 text-[10px]"
              :class="selectedSourceId === es.id ? 'bg-emerald-500 text-white' : 'bg-slate-100 text-slate-500 dark:bg-slate-800'"
              @click="selectedSourceId = es.id"
            >
              {{ es.name }}
            </view>
          </view>
        </scroll-view>
      </view>

      <!-- 搜索结果 -->
      <view v-if="searchResults.length" class="rounded-2xl bg-white p-2.5 shadow-sm dark:bg-slate-900">
        <view class="mb-2 flex items-center justify-between">
          <text class="text-xs font-semibold">搜索结果 ({{ searchResults.length }})</text>
          <view class="flex items-center gap-2 text-[11px] text-slate-400">
            <text v-if="searchPage > 1" class="text-emerald-600" @click="handleSearch(searchPage - 1)">上一页</text>
            <text>第 {{ searchPage }} 页</text>
            <text class="text-emerald-600" @click="handleSearch(searchPage + 1)">下一页</text>
          </view>
        </view>
        <view class="divide-y divide-slate-100 dark:divide-slate-800">
          <view
            v-for="(s, idx) in searchResults"
            :key="`${s.source}-${s.id}`"
            class="flex items-center justify-between gap-2 py-2"
          >
            <view class="min-w-0 flex flex-1 items-center gap-2" @click="playSong(s, searchResults)">
              <text class="w-5 shrink-0 text-center text-[11px] text-slate-400 font-mono">{{ idx + 1 }}</text>
              <view class="min-w-0 flex-1">
                <view class="flex items-center gap-1">
                  <text
                    class="truncate text-xs font-medium"
                    :class="currentSong?.id === s.id ? 'text-emerald-600' : ''"
                  >
                    {{ s.name }}
                  </text>
                  <text class="shrink-0 rounded bg-slate-100 px-1 text-[9px] text-slate-500 dark:bg-slate-800">
                    {{ sourceTagLabel(s.source) }}
                  </text>
                </view>
                <text class="block truncate text-[10px] text-slate-400">
                  {{ s.singer }}{{ s.interval ? ` · ${s.interval}` : '' }}
                </text>
              </view>
            </view>
            <view class="flex shrink-0 items-center gap-1.5">
              <view
                class="rounded-full bg-emerald-50 px-2 py-0.5 text-[10px] text-emerald-600 dark:bg-emerald-950/60"
                @click="playSong(s, searchResults)"
              >
                ▶
              </view>
              <view
                class="rounded-full bg-slate-100 px-2 py-0.5 text-[10px] text-slate-600 dark:bg-slate-800 dark:text-slate-300"
                @click="handleCollectSong(s)"
              >
                + 收藏
              </view>
            </view>
          </view>
        </view>
      </view>

      <!-- 热门排行榜（无搜索结果时默认展示） -->
      <view v-else class="rounded-2xl bg-white p-2.5 shadow-sm dark:bg-slate-900">
        <view class="mb-2 flex items-center justify-between">
          <text class="text-xs font-semibold">热门榜单</text>
          <view class="flex items-center gap-1.5">
            <view
              class="rounded-full px-2 py-0.5 text-[10px]"
              :class="rankSource === 'wy' ? 'bg-emerald-500 text-white' : 'bg-slate-100 text-slate-500 dark:bg-slate-800'"
              @click="switchRankSource('wy')"
            >
              网易热歌
            </view>
            <view
              class="rounded-full px-2 py-0.5 text-[10px]"
              :class="rankSource === 'kw' ? 'bg-emerald-500 text-white' : 'bg-slate-100 text-slate-500 dark:bg-slate-800'"
              @click="switchRankSource('kw')"
            >
              酷我热歌
            </view>
            <view
              class="rounded-full bg-slate-100 px-2 py-0.5 text-[10px] text-slate-500 dark:bg-slate-800"
              @click="loadRanks(true)"
            >
              刷新
            </view>
          </view>
        </view>
        <view v-if="loadingRanks" class="py-6 text-center text-xs text-slate-400">
          正在加载榜单...
        </view>
        <view v-else-if="!rankSongs.length" class="py-6 text-center text-xs text-slate-400">
          暂无榜单数据，请使用上方搜索
        </view>
        <view v-else class="divide-y divide-slate-100 dark:divide-slate-800">
          <view
            v-for="(s, idx) in rankSongs"
            :key="`${s.source}-${s.id}`"
            class="flex items-center justify-between gap-2 py-2"
          >
            <view class="min-w-0 flex flex-1 items-center gap-2" @click="playSong(s, rankSongs)">
              <text
                class="w-5 shrink-0 text-center text-[11px] font-bold font-mono"
                :class="idx < 3 ? 'text-rose-500' : 'text-slate-400'"
              >
                {{ idx + 1 }}
              </text>
              <view class="min-w-0 flex-1">
                <text
                  class="block truncate text-xs font-medium"
                  :class="currentSong?.id === s.id ? 'text-emerald-600' : ''"
                >
                  {{ s.name }}
                </text>
                <text class="block truncate text-[10px] text-slate-400">
                  {{ s.singer }}{{ s.interval ? ` · ${s.interval}` : '' }}
                </text>
              </view>
            </view>
            <view class="flex shrink-0 items-center gap-1.5">
              <view
                class="rounded-full bg-emerald-50 px-2 py-0.5 text-[10px] text-emerald-600 dark:bg-emerald-950/60"
                @click="playSong(s, rankSongs)"
              >
                ▶
              </view>
              <view
                class="rounded-full bg-slate-100 px-2 py-0.5 text-[10px] text-slate-600 dark:bg-slate-800 dark:text-slate-300"
                @click="handleCollectSong(s)"
              >
                +
              </view>
            </view>
          </view>
        </view>
      </view>
    </view>

    <!-- Tab 2: 我的歌单 -->
    <view v-if="activeTab === 'playlists'" class="px-3 pt-2.5 space-y-2.5">
      <!-- 导入折叠栏 -->
      <view class="rounded-2xl bg-white p-2.5 shadow-sm dark:bg-slate-900">
        <view class="flex items-center justify-between">
          <text class="text-xs font-semibold">LX Music 歌单导入 (.json / .lxmc)</text>
          <view class="flex items-center gap-1.5">
            <view
              class="rounded-lg bg-emerald-600 px-2.5 py-1 text-[11px] text-white"
              @click="triggerLxFilePick"
            >
              {{ importingList ? '解析中...' : '上传文件' }}
            </view>
            <view
              class="rounded-lg bg-slate-100 px-2 py-1 text-[11px] text-slate-600 dark:bg-slate-800 dark:text-slate-300"
              @click="showImportBox = !showImportBox"
            >
              {{ showImportBox ? '收起' : '粘贴' }}
            </view>
          </view>
        </view>
        <view v-if="showImportBox" class="mt-2 space-y-2">
          <textarea
            v-model="lxListPaste"
            placeholder="粘贴 LX Music 导出的 JSON 歌单内容..."
            class="h-20 w-full rounded-xl bg-slate-100 p-2 text-xs dark:bg-slate-800"
          />
          <view class="flex justify-end">
            <view
              class="rounded-lg bg-emerald-500 px-3 py-1 text-[11px] text-white"
              @click="handlePasteLxList"
            >
              解析粘贴内容
            </view>
          </view>
        </view>
      </view>

      <!-- 歌单切换与曲目 -->
      <view class="rounded-2xl bg-white p-2.5 shadow-sm dark:bg-slate-900">
        <view class="mb-2 flex items-center justify-between">
          <text class="text-xs font-semibold">我的歌单 ({{ playlists.length }})</text>
          <text v-if="currentPlaylist" class="text-[11px] text-rose-500" @click="handleDeletePlaylist(currentPlaylist)">
            删除当前
          </text>
        </view>
        <scroll-view v-if="playlists.length" scroll-x class="mb-2 whitespace-nowrap">
          <view class="inline-flex gap-1.5">
            <view
              v-for="pl in playlists"
              :key="pl.id"
              class="rounded-full px-2.5 py-1 text-[11px]"
              :class="currentPlaylist?.id === pl.id ? 'bg-emerald-600 text-white' : 'bg-slate-100 text-slate-600 dark:bg-slate-800 dark:text-slate-300'"
              @click="activePlaylistId = pl.id"
            >
              {{ pl.name }} ({{ pl.song_count }})
            </view>
          </view>
        </scroll-view>
        <input
          v-if="currentPlaylist"
          v-model="keyword"
          placeholder="筛选歌单内歌曲或歌手..."
          class="mb-2 w-full rounded-xl bg-slate-100 px-2.5 py-1.5 text-xs dark:bg-slate-800"
        >
        <view v-if="!currentSongs.length" class="py-6 text-center text-xs text-slate-400">
          暂无歌曲，可在「发现与搜歌」收藏或上方导入歌单
        </view>
        <view v-else class="divide-y divide-slate-100 dark:divide-slate-800">
          <view
            v-for="(s, idx) in currentSongs"
            :key="`${s.id}-${idx}`"
            class="flex items-center justify-between gap-2 py-2"
            @click="playSong(s, currentSongs)"
          >
            <view class="min-w-0 flex flex-1 items-center gap-2">
              <text class="w-5 shrink-0 text-center text-[11px] text-slate-400 font-mono">{{ idx + 1 }}</text>
              <view class="min-w-0 flex-1">
                <text
                  class="block truncate text-xs font-medium"
                  :class="currentSong?.id === s.id ? 'text-emerald-600' : ''"
                >
                  {{ s.name }}
                </text>
                <text class="block truncate text-[10px] text-slate-400">
                  {{ s.singer }}{{ s.interval ? ` · ${s.interval}` : '' }}
                </text>
              </view>
            </view>
            <text class="shrink-0 rounded bg-slate-100 px-1.5 py-0.5 text-[10px] text-slate-500 dark:bg-slate-800">
              {{ sourceTagLabel(s.source) }}
            </text>
          </view>
        </view>
      </view>
    </view>

    <!-- Tab 3: 音源管理 & GitHub 精选池 -->
    <view v-if="activeTab === 'sources'" class="px-3 pt-2.5 space-y-2.5">
      <view class="rounded-2xl bg-white p-2.5 shadow-sm space-y-2 dark:bg-slate-900">
        <text class="block text-xs font-semibold">导入自定义音源 (.js 脚本或直链 URL)</text>
        <textarea
          v-model="sourceInput"
          placeholder="粘贴 LX Music 自定义音源脚本内容，或输入 https://... .js 直链"
          class="h-20 w-full rounded-xl bg-slate-100 p-2 text-xs dark:bg-slate-800"
        />
        <view class="flex justify-end">
          <view
            class="rounded-lg bg-emerald-600 px-3 py-1 text-[11px] text-white"
            @click="handleImportSource"
          >
            {{ importingSource ? '导入中...' : '导入音源' }}
          </view>
        </view>
      </view>

      <view class="rounded-2xl bg-white p-2.5 shadow-sm space-y-2 dark:bg-slate-900">
        <text class="block text-xs font-semibold">我的音源 ({{ sources.length }})</text>
        <view v-if="!sources.length" class="py-3 text-center text-xs text-slate-400">
          尚未导入音源，可从下方 GitHub 音源池一键导入
        </view>
        <view v-for="s in sources" :key="s.id" class="flex items-center justify-between gap-2 border-t border-slate-100 pt-2 dark:border-slate-800">
          <view class="min-w-0 flex-1">
            <text class="block truncate text-xs font-medium">{{ s.name }} v{{ s.version }}</text>
            <text class="block truncate text-[10px] text-slate-400">{{ s.author || '未知作者' }}</text>
          </view>
          <view class="flex shrink-0 items-center gap-1.5">
            <view
              class="rounded-lg px-2 py-0.5 text-[10px]"
              :class="s.enabled ? 'bg-emerald-500 text-white' : 'bg-slate-200 text-slate-600 dark:bg-slate-700 dark:text-slate-300'"
              @click="handleToggleSource(s)"
            >
              {{ s.enabled ? '已启用' : '启用' }}
            </view>
            <view class="rounded-lg bg-rose-50 px-2 py-0.5 text-[10px] text-rose-500 dark:bg-rose-950/50" @click="handleDeleteSource(s)">
              删除
            </view>
          </view>
        </view>
      </view>

      <view class="rounded-2xl bg-white p-2.5 shadow-sm space-y-2 dark:bg-slate-900">
        <view class="flex items-center justify-between">
          <text class="text-xs font-semibold">GitHub 优质音源池 ({{ pool.length }})</text>
          <view class="rounded-lg bg-slate-900 px-2.5 py-1 text-[10px] text-white dark:bg-slate-700" @click="handleSyncPool">
            {{ syncingPool ? '同步检测中...' : '同步并测活' }}
          </view>
        </view>
        <view v-for="item in pool" :key="item.id" class="flex items-center justify-between gap-2 border-t border-slate-100 pt-2 dark:border-slate-800">
          <view class="min-w-0 flex-1">
            <view class="flex items-center gap-1">
              <text class="h-1.5 w-1.5 shrink-0 rounded-full" :class="item.status === 'ok' ? 'bg-emerald-500' : item.status === 'fail' ? 'bg-rose-500' : 'bg-amber-400'" />
              <text class="truncate text-xs font-medium">{{ item.name }}</text>
              <text v-if="item.latency_ms" class="text-[10px] text-slate-400">{{ item.latency_ms }}ms</text>
            </view>
            <text class="block truncate text-[10px] text-slate-400">{{ item.description || item.raw_url }}</text>
          </view>
          <view class="flex shrink-0 items-center gap-1">
            <view class="rounded-lg bg-slate-100 px-2 py-0.5 text-[10px] text-slate-600 dark:bg-slate-800 dark:text-slate-300" @click="copyText(item.raw_url)">
              复制
            </view>
            <view class="rounded-lg bg-emerald-600 px-2 py-0.5 text-[10px] text-white" @click="handleImportFromPool(item)">
              导入
            </view>
          </view>
        </view>
      </view>
    </view>

    <!-- 底部 LX 风格迷你播放条 & 可展开/全屏歌词/队列面板 -->
    <view
      v-if="currentSong"
      class="fixed bottom-0 left-0 right-0 z-30 border-t border-slate-200 bg-white/95 px-3 py-2 shadow-lg backdrop-blur dark:border-slate-800 dark:bg-slate-900/95"
      :class="playerFullscreen ? 'top-0 z-[1000] flex flex-col justify-between pt-14 pb-4' : ''"
    >
      <!-- 展开的歌词 / 队列 / 音质面板 -->
      <view
        v-if="playerExpanded"
        class="mb-2 border-b border-slate-100 pb-2.5 dark:border-slate-800"
        :class="playerFullscreen ? 'flex flex-1 flex-col overflow-hidden' : ''"
      >
        <!-- 全屏歌曲封面与信息头 -->
        <view v-if="playerFullscreen" class="relative mb-3 flex flex-col items-center gap-2 pt-2">
          <view
            class="absolute right-0 top-0 rounded-full bg-slate-100 px-2.5 py-1 text-[11px] text-slate-600 dark:bg-slate-800 dark:text-slate-300"
            @click="playerFullscreen = false"
          >
            收起全屏
          </view>
          <image
            v-if="currentCover"
            :src="currentCover"
            mode="aspectFill"
            class="h-36 w-36 rounded-2xl bg-slate-200 shadow-lg"
          />
          <view v-else class="h-36 w-36 flex items-center justify-center rounded-2xl bg-emerald-100 text-4xl text-emerald-600 shadow-lg dark:bg-emerald-950">
            ♪
          </view>
          <text class="max-w-full truncate text-base font-bold">{{ currentSong.name }}</text>
          <text class="max-w-full truncate text-xs text-slate-400">{{ currentSong.singer }}</text>
        </view>

        <view class="mb-2 flex items-center justify-between">
          <view class="flex items-center gap-2">
            <view
              class="rounded-full px-2.5 py-0.5 text-[11px]"
              :class="drawerTab === 'lyric' ? 'bg-emerald-500 text-white' : 'bg-slate-100 text-slate-500 dark:bg-slate-800'"
              @click="drawerTab = 'lyric'"
            >
              歌词
            </view>
            <view
              class="rounded-full px-2.5 py-0.5 text-[11px]"
              :class="drawerTab === 'queue' ? 'bg-emerald-500 text-white' : 'bg-slate-100 text-slate-500 dark:bg-slate-800'"
              @click="drawerTab = 'queue'"
            >
              播放队列 ({{ playQueue.length }})
            </view>
          </view>
          <view class="flex items-center gap-1">
            <view
              v-for="q in (['128k', '320k', 'flac'] as const)"
              :key="q"
              class="rounded px-1.5 py-0.5 text-[10px]"
              :class="quality === q ? 'bg-emerald-500 text-white' : 'bg-slate-100 text-slate-500 dark:bg-slate-800'"
              @click="quality = q; playSong(currentSong!)"
            >
              {{ q }}
            </view>
            <view
              class="rounded bg-emerald-50 px-2 py-0.5 text-[10px] text-emerald-600 dark:bg-emerald-950/60"
              @click="handleCollectSong(currentSong!)"
            >
              + 收藏
            </view>
            <view
              v-if="currentAudioUrl"
              class="rounded bg-amber-50 px-2 py-0.5 text-[10px] text-amber-600 dark:bg-amber-950/60"
              @click="handleSaveToDrive"
            >
              存网盘
            </view>
          </view>
        </view>

        <!-- 歌词滚动区 -->
        <scroll-view
          v-if="drawerTab === 'lyric'"
          scroll-y
          scroll-with-animation
          :scroll-into-view="activeLyricIdx >= 0 ? `lrc-line-${activeLyricIdx}` : ''"
          class="rounded-xl bg-slate-50 p-2 text-center dark:bg-slate-950/60"
          :class="playerFullscreen ? 'flex-1 min-h-0' : 'h-44'"
        >
          <view v-if="lyricLoading && !displayLrcLines.length" class="py-12 text-xs text-slate-400">
            正在加载歌词...
          </view>
          <view v-else-if="!displayLrcLines.length" class="py-12 text-xs text-slate-400">
            暂无同步歌词
          </view>
          <view v-else class="space-y-1.5">
            <view
              v-for="(line, idx) in displayLrcLines"
              :id="`lrc-line-${idx}`"
              :key="idx"
              class="text-xs transition-colors"
              :class="idx === activeLyricIdx ? 'text-emerald-500 font-semibold' : 'text-slate-500'"
              @click="seekAudio(line.time)"
            >
              {{ line.text }}
            </view>
          </view>
        </scroll-view>

        <!-- 播放队列 -->
        <scroll-view
          v-else
          scroll-y
          class="rounded-xl bg-slate-50 p-2 dark:bg-slate-950/60"
          :class="playerFullscreen ? 'flex-1 min-h-0' : 'h-44'"
        >
          <view
            v-for="(qSong, qIdx) in playQueue"
            :key="`${qSong.source}-${qSong.id}-${qIdx}`"
            class="flex items-center justify-between py-1.5 text-xs"
            @click="playSong(qSong)"
          >
            <text
              class="truncate"
              :class="currentSong?.id === qSong.id ? 'text-emerald-600 font-semibold' : ''"
            >
              {{ qIdx + 1 }}. {{ qSong.name }} - {{ qSong.singer }}
            </text>
            <text class="shrink-0 text-[10px] text-slate-400">{{ sourceTagLabel(qSong.source) }}</text>
          </view>
        </scroll-view>
      </view>

      <!-- 迷你播放栏 -->
      <view class="flex items-center justify-between gap-2">
        <view class="min-w-0 flex flex-1 items-center gap-2" @click="playerExpanded = !playerExpanded">
          <image
            v-if="currentCover"
            :src="currentCover"
            mode="aspectFill"
            class="h-9 w-9 shrink-0 rounded-lg bg-slate-200"
          />
          <view v-else class="h-9 w-9 flex shrink-0 items-center justify-center rounded-lg bg-emerald-100 text-sm text-emerald-600 dark:bg-emerald-950">
            ♪
          </view>
          <view class="min-w-0 flex-1">
            <text class="block truncate text-xs font-semibold">{{ currentSong.name }}</text>
            <text class="block truncate text-[10px] text-slate-400">
              {{ resolving ? '正在解析直链...' : currentSong.singer }}
            </text>
          </view>
        </view>
        <view class="flex shrink-0 items-center gap-1.5">
          <view class="rounded-full bg-slate-100 px-2 py-1 text-[10px] text-slate-600 dark:bg-slate-800 dark:text-slate-300" @click="togglePlayMode">
            {{ playMode === 'loop' ? '单曲' : playMode === 'random' ? '随机' : '顺序' }}
          </view>
          <view class="rounded-full bg-slate-100 px-2 py-1 text-[10px] text-slate-600 dark:bg-slate-800 dark:text-slate-300" @click="playNext(1)">
            下一首
          </view>
          <view class="rounded-full bg-emerald-50 px-2 py-1 text-[10px] text-emerald-600 dark:bg-emerald-950/60" @click="playerExpanded = !playerExpanded; if (!playerExpanded) playerFullscreen = false">
            {{ playerExpanded ? '收起' : '词/列' }}
          </view>
          <view
            class="rounded-full bg-slate-900 px-2 py-1 text-[10px] text-white dark:bg-slate-700"
            @click="playerFullscreen = !playerFullscreen; if (playerFullscreen) playerExpanded = true"
          >
            {{ playerFullscreen ? '退出全屏' : '全屏' }}
          </view>
        </view>
      </view>

      <!-- #ifdef H5 -->
      <component
        :is="AUDIO_TAG"
        v-if="currentAudioUrl"
        ref="audioRef"
        :src="currentAudioUrl"
        controls
        autoplay
        class="mt-1.5 h-8 w-full"
        @ended="onAudioEnded"
        @timeupdate="onAudioTimeUpdate"
        @error="onAudioError"
      />
      <!-- #endif -->
    </view>
  </view>
</template>
