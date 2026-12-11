<script lang="ts" setup>
import type { ILxSong, IMusicPlaylist, IMusicPoolItem, IMusicSource } from '@/api/music'
import type { ParsedAudioMeta } from '@/pages-tools/drive/lib/audio-lyrics'
import {
  deleteMusicPlaylist,
  deleteMusicSource,
  importMusicPlaylists,
  importMusicSource,
  listMusicPlaylists,
  listMusicPool,
  listMusicSources,
  saveMusicToDrive,
  syncMusicPool,
  toggleMusicSource,
} from '@/api/music'
import { fetchEmbeddedAudioMeta } from '@/pages-tools/drive/lib/audio-lyrics'
import { copyText, toast } from '@/utils/common'
import { parseLxPlaylistBytes, parseLxPlaylistJson } from './lib/lx-import'
import { resolveMusicUrlInSandbox } from './lib/lx-sandbox'

definePage({
  style: { navigationBarTitleText: '在线音乐' },
})

type MusicTab = 'playlists' | 'sources'

const activeTab = ref<MusicTab>('playlists')
const sources = ref<IMusicSource[]>([])
const pool = ref<IMusicPoolItem[]>([])
const playlists = ref<IMusicPlaylist[]>([])
const activePlaylistId = ref<number>(0)
const keyword = ref('')

// 播放器状态
const AUDIO_TAG = 'audio'
const audioRef = ref<HTMLAudioElement | null>(null)
const currentSong = ref<ILxSong | null>(null)
const currentAudioUrl = ref('')
const quality = ref<'128k' | '320k' | 'flac'>('320k')
const resolving = ref(false)
const audioMeta = ref<ParsedAudioMeta>({ lrcLines: [] })
const audioTime = ref(0)

// 导入表单
const sourceInput = ref('')
const importingSource = ref(false)
const syncingPool = ref(false)
const lxListPaste = ref('')
const importingList = ref(false)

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

const activeLyricIdx = computed(() => {
  const lines = audioMeta.value.lrcLines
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

async function loadAll() {
  const [srcRes, listRes] = await Promise.all([listMusicSources(), listMusicPlaylists()])
  sources.value = srcRes
  playlists.value = listRes
  if (!activePlaylistId.value && listRes.length)
    activePlaylistId.value = listRes[0].id
}

onLoad(loadAll)

watch(activeTab, (t) => {
  if (t === 'sources' && !pool.value.length)
    listMusicPool().then((res) => { pool.value = res })
})

async function playSong(song: ILxSong) {
  if (!enabledSources.value.length)
    return toast('请先在「音源」Tab 导入并启用至少一个 LX 音源')
  currentSong.value = song
  resolving.value = true
  currentAudioUrl.value = ''
  audioMeta.value = { lrcLines: [] }
  audioTime.value = 0

  try {
    let resolvedUrl = ''
    let lastErr = ''
    for (const src of enabledSources.value) {
      try {
        const res = await resolveMusicUrlInSandbox(src.script, song, quality.value)
        resolvedUrl = res.url
        break
      }
      catch (e: any) {
        lastErr = e?.message || '解析失败'
      }
    }
    if (!resolvedUrl)
      return toast(lastErr || '所有启用音源均无法解析该歌曲')
    currentAudioUrl.value = resolvedUrl
    // #ifdef H5
    fetchEmbeddedAudioMeta(resolvedUrl).then((meta) => {
      audioMeta.value = meta
    })
    // #endif
  }
  finally {
    resolving.value = false
  }
}

function playNext(step = 1) {
  const list = currentSongs.value
  if (!list.length || !currentSong.value)
    return
  const idx = list.findIndex(s => s.id === currentSong.value?.id)
  const nextIdx = (idx + step + list.length) % list.length
  playSong(list[nextIdx])
}

function onAudioTimeUpdate(e: Event) {
  const target = e.target as HTMLAudioElement | null
  if (target)
    audioTime.value = target.currentTime
}

function seekAudio(timeSec: number) {
  // #ifdef H5
  if (audioRef.value) {
    audioRef.value.currentTime = timeSec
    audioRef.value.play().catch(() => {})
  }
  // #endif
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
    await loadAll()
  }
  catch (e: any) {
    toast(e?.message || 'JSON 格式不正确')
  }
  finally {
    importingList.value = false
  }
}

/* ---------------- 音源管理 & GitHub 音源池 ---------------- */

async function handleImportSource() {
  const val = sourceInput.value.trim()
  if (!val)
    return toast('请输入 LX 音源脚本 URL 或粘贴 JS 脚本')
  importingSource.value = true
  try {
    await importMusicSource(val)
    toast('音源导入成功', 'success')
    sourceInput.value = ''
    await loadAll()
  }
  finally {
    importingSource.value = false
  }
}

async function handleImportFromPool(item: IMusicPoolItem) {
  await importMusicSource(item.raw_url, item.name)
  toast(`已导入音源「${item.name}」`, 'success')
  await loadAll()
}

async function handleSyncPool() {
  syncingPool.value = true
  try {
    const res = await syncMusicPool()
    toast(`同步 ${res.synced} 个，测活 ${res.probed} 个（有效 ${res.okCount}）`, 'success')
    pool.value = await listMusicPool()
  }
  finally {
    syncingPool.value = false
  }
}
</script>

<template>
  <ot-tool-layout>
    <!-- 顶部 Tab -->
    <view class="grid grid-cols-2 gap-1.5 rounded-12px bg-[var(--ot-fill)] p-1">
      <view
        v-for="t in ([
          { key: 'playlists', label: '歌单与播放' },
          { key: 'sources', label: '音源' },
        ] as const)"
        :key="t.key"
        class="cursor-pointer rounded-8px py-1.5 text-center text-12px font-600 transition-all"
        :class="activeTab === t.key ? 'bg-[var(--ot-card)] text-main shadow-xs' : 'text-muted'"
        @click="activeTab = t.key"
      >
        {{ t.label }}
      </view>
    </view>

    <!-- 正在播放卡片 -->
    <ot-panel v-if="currentSong" :title="`${currentSong.name} · ${currentSong.singer}`">
      <template #extra>
        <view class="flex items-center gap-1.5 text-11px">
          <text
            v-for="q in (['128k', '320k', 'flac'] as const)"
            :key="q"
            class="cursor-pointer rounded px-1.5 py-0.5 uppercase"
            :class="quality === q ? 'bg-[var(--wot-color-theme)] text-white font-600' : 'bg-[var(--ot-fill)] text-muted'"
            @click="quality = q"
          >
            {{ q }}
          </text>
        </view>
      </template>

      <view v-if="resolving" class="py-4 text-center text-12px text-muted">
        正在通过沙箱音源解析播放地址…
      </view>
      <view v-else-if="currentAudioUrl" class="flex flex-col gap-2">
        <!-- #ifdef H5 -->
        <component
          :is="AUDIO_TAG"
          ref="audioRef"
          :src="currentAudioUrl"
          controls autoplay
          class="w-full"
          @timeupdate="onAudioTimeUpdate"
          @ended="playNext(1)"
        />
        <!-- #endif -->
        <view class="flex flex-wrap items-center justify-between gap-2">
          <view class="flex gap-2">
            <wd-button size="small" plain @click="playNext(-1)">
              上一首
            </wd-button>
            <wd-button size="small" plain @click="playNext(1)">
              下一首
            </wd-button>
          </view>
          <view class="flex gap-2">
            <wd-button size="small" plain @click="copyText(currentAudioUrl)">
              复制直链
            </wd-button>
            <wd-button size="small" plain @click="handleSaveToDrive">
              转存网盘
            </wd-button>
          </view>
        </view>

        <view v-if="audioMeta.lrcLines.length" class="max-h-140px overflow-y-auto rounded-10px bg-[var(--ot-fill)] p-2 text-center">
          <view
            v-for="(line, i) in audioMeta.lrcLines"
            :key="i"
            class="cursor-pointer py-0.5 text-12px"
            :class="i === activeLyricIdx ? 'text-[var(--wot-color-theme)] font-600' : 'text-muted'"
            @click="seekAudio(line.time)"
          >
            {{ line.text }}
          </view>
        </view>
      </view>
    </ot-panel>

    <!-- Tab 1: 歌单与一键导入 LX 列表 -->
    <view v-if="activeTab === 'playlists'" class="flex flex-col gap-3">
      <ot-panel title="一键导入 LX Music 列表数据（.json / .lxmc）">
        <view class="flex flex-col gap-2">
          <view class="flex flex-wrap items-center gap-2">
            <!-- #ifdef H5 -->
            <wd-button size="small" :loading="importingList" @click="triggerLxFilePick">
              上传 .json / .lxmc 文件
            </wd-button>
            <!-- #endif -->
            <text class="text-11px text-muted">
              支持洛雪音乐 PC/手机端导出的全部列表或单歌单备份文件
            </text>
          </view>
          <textarea
            v-model="lxListPaste"
            class="ot-input min-h-64px w-full p-2 text-12px font-mono"
            placeholder="或直接粘贴 LX Music 导出的 JSON 歌单内容…"
          />
          <view class="flex justify-end">
            <wd-button size="small" plain :loading="importingList" @click="handlePasteLxList">
              解析粘贴内容
            </wd-button>
          </view>
        </view>
      </ot-panel>

      <ot-panel :title="`我的歌单 (${playlists.length})`">
        <view v-if="!playlists.length" class="py-8 text-center text-12px text-muted">
          暂无歌单，请使用上方「一键导入」上传你的 LX Music 列表
        </view>
        <template v-else>
          <view class="flex flex-wrap gap-1.5">
            <view
              v-for="pl in playlists"
              :key="pl.id"
              class="flex cursor-pointer items-center gap-1 rounded-full px-2.5 py-1 text-11px"
              :class="currentPlaylist?.id === pl.id ? 'bg-[var(--wot-color-theme)] text-white font-600' : 'bg-[var(--ot-fill)] text-sub'"
              @click="activePlaylistId = pl.id"
            >
              <text>{{ pl.name }} ({{ pl.song_count }})</text>
              <view
                class="i-carbon-close text-12px opacity-75"
                @click.stop="deleteMusicPlaylist(pl.id).then(loadAll)"
              />
            </view>
          </view>

          <input
            v-model="keyword"
            class="ot-input mt-2.5 h-32px text-12px"
            placeholder="在当前歌单中筛选歌名/歌手…"
          >

          <view class="mt-2 max-h-420px flex flex-col overflow-y-auto divide-y divide-[var(--ot-border)]">
            <view
              v-for="s in currentSongs"
              :key="`${s.source}-${s.id}`"
              class="flex cursor-pointer items-center justify-between gap-2 py-2 hover:bg-[var(--ot-fill)]"
              @click="playSong(s)"
            >
              <view class="min-w-0 flex-1">
                <view class="truncate text-13px text-main font-500">
                  {{ s.name }}
                </view>
                <view class="truncate text-11px text-muted">
                  {{ s.singer }} · <text class="uppercase">{{ s.source }}</text>
                </view>
              </view>
              <view class="i-carbon-play-filled-alt shrink-0 text-18px text-[var(--wot-color-theme)]" />
            </view>
          </view>
        </template>
      </ot-panel>
    </view>

    <!-- Tab 2: 音源管理与 GitHub 自动收集池 -->
    <view v-else class="flex flex-col gap-3">
      <ot-panel title="导入自定义音源（LX Music .js）">
        <view class="flex flex-col gap-2">
          <textarea
            v-model="sourceInput"
            class="ot-input min-h-80px w-full p-2 text-12px font-mono"
            placeholder="粘贴 LX Music 自定义音源 JS 脚本链接（https://...js）或完整脚本源码"
          />
          <view class="flex justify-end">
            <wd-button size="small" :loading="importingSource" @click="handleImportSource">
              导入音源
            </wd-button>
          </view>
        </view>
      </ot-panel>

      <ot-panel :title="`我的音源 (${sources.length})`">
        <view v-if="!sources.length" class="py-4 text-center text-12px text-muted">
          尚未导入任何音源
        </view>
        <view v-else class="flex flex-col divide-y divide-[var(--ot-border)]">
          <view v-for="s in sources" :key="s.id" class="flex items-center justify-between gap-2 py-2">
            <view class="min-w-0 flex-1">
              <view class="truncate text-13px text-main font-500">
                {{ s.name }} <text class="text-11px text-muted">v{{ s.version }}</text>
              </view>
              <view class="truncate text-11px text-muted">
                {{ s.author || '未知作者' }}
              </view>
            </view>
            <view class="flex shrink-0 items-center gap-2">
              <wd-switch
                :model-value="!!s.enabled"
                size="20px"
                @change="(v: { value: boolean }) => { s.enabled = v.value ? 1 : 0; toggleMusicSource(s.id, v.value) }"
              />
              <view class="i-carbon-trash-can cursor-pointer text-16px text-red-500" @click="deleteMusicSource(s.id).then(loadAll)" />
            </view>
          </view>
        </view>
      </ot-panel>

      <ot-panel title="GitHub 优质音源池（自动收集与定时测活）">
        <template #extra>
          <wd-button size="small" plain :loading="syncingPool" @click="handleSyncPool">
            同步并测活
          </wd-button>
        </template>
        <view v-if="!pool.length" class="py-6 text-center text-12px text-muted">
          点击右上角「同步并测活」从 GitHub 自动抓取可用音源
        </view>
        <view v-else class="flex flex-col divide-y divide-[var(--ot-border)]">
          <view v-for="p in pool" :key="p.id" class="flex items-center justify-between gap-2 py-2">
            <view class="min-w-0 flex-1">
              <view class="flex items-center gap-1.5">
                <text class="truncate text-13px text-main font-500">{{ p.name }}</text>
                <wd-tag :type="p.status === 'ok' ? 'success' : p.status === 'fail' ? 'danger' : 'warning'" plain>
                  {{ p.status === 'ok' ? `${p.latency_ms}ms` : p.status === 'fail' ? '失效' : '待测' }}
                </wd-tag>
              </view>
              <view class="truncate text-11px text-muted">
                {{ p.author || '-' }} · v{{ p.version }}
              </view>
            </view>
            <wd-button size="small" plain @click="handleImportFromPool(p)">
              导入
            </wd-button>
          </view>
        </view>
      </ot-panel>
    </view>
  </ot-tool-layout>
</template>
