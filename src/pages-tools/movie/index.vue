<script lang="ts" setup>
import type { ICmsVodItem, IMovieHistoryItem, IMoviePoolItem, IMovieSource } from '@/api/movie'
import Hls from 'hls.js'
import {
  deleteMovieSource,
  fetchLiveChannels,
  importMovieSources,
  listMovieHistory,
  listMoviePool,
  listMovieSources,
  queryCmsProxy,
  saveMovieHistory,
  saveMovieToDrive,
  syncMoviePool,
  toggleMovieSource,
} from '@/api/movie'
import { copyText, toast } from '@/utils/common'

definePage({
  style: { navigationBarTitleText: '在线影视' },
})

type MovieTab = 'browse' | 'live' | 'history' | 'sources'

const activeTab = ref<MovieTab>('browse')
const sources = ref<IMovieSource[]>([])
const pool = ref<IMoviePoolItem[]>([])
const history = ref<IMovieHistoryItem[]>([])
const lives = ref<Array<{ name: string, url: string }>>(uni.getStorageSync('otools:movie:lives') || [])
const liveChannels = ref<Array<{ group: string, name: string, url: string }>>([])
const liveUrl = ref('')
const loadingLive = ref(false)

const activeSourceId = ref<number>(0)
const categories = ref<Array<{ type_id: number | string, type_name: string }>>([])
const activeCatId = ref<string>('')
const keyword = ref('')
const page = ref(1)
const vodList = ref<Array<ICmsVodItem & { _apiUrl: string, _sourceName: string }>>([])
const loadingList = ref(false)

// 导入表单
const importInput = ref('')
const importing = ref(false)
const syncingPool = ref(false)

// 播放详情弹窗
const playerOpen = ref(false)
const detailLoading = ref(false)
const currentVod = ref<(ICmsVodItem & { _apiUrl: string }) | null>(null)
const playGroups = ref<Array<{ from: string, episodes: Array<{ name: string, url: string }> }>>([])
const activeGroupIdx = ref(0)
const activeEpIdx = ref(0)
const VIDEO_TAG = 'video'
const videoRef = ref<HTMLVideoElement | null>(null)
let hlsInstance: { destroy: () => void } | null = null

const enabledSources = computed(() => sources.value.filter(s => s.enabled))
const currentSource = computed(() => enabledSources.value.find(s => s.id === activeSourceId.value) || enabledSources.value[0] || null)
const currentEpisode = computed(() => playGroups.value[activeGroupIdx.value]?.episodes[activeEpIdx.value] || null)

async function loadSources() {
  sources.value = await listMovieSources()
  if (!activeSourceId.value && enabledSources.value.length)
    activeSourceId.value = enabledSources.value[0].id
}

async function loadPool() {
  pool.value = await listMoviePool()
}

async function loadHistory() {
  history.value = await listMovieHistory()
}

async function loadBrowse(resetPage = true) {
  if (resetPage)
    page.value = 1
  const wd = keyword.value.trim()
  if (!enabledSources.value.length)
    return
  loadingList.value = true
  try {
    if (wd) {
      // 聚合搜索前 4 个已启用源
      const targets = enabledSources.value.slice(0, 4)
      const results = await Promise.allSettled(
        targets.map(async (s) => {
          const res = await queryCmsProxy({ api: s.api_url, ac: 'detail', wd, pg: page.value })
          return (res.list || []).map(v => ({ ...v, _apiUrl: s.api_url, _sourceName: s.name }))
        }),
      )
      const merged: Array<ICmsVodItem & { _apiUrl: string, _sourceName: string }> = []
      for (const r of results) {
        if (r.status === 'fulfilled')
          merged.push(...r.value)
      }
      vodList.value = merged
      return
    }

    const src = currentSource.value
    if (!src)
      return
    const res = await queryCmsProxy({
      api: src.api_url,
      ac: 'detail',
      t: activeCatId.value || undefined,
      pg: page.value,
    })
    if (res.class?.length && !categories.value.length)
      categories.value = res.class
    vodList.value = (res.list || []).map(v => ({ ...v, _apiUrl: src.api_url, _sourceName: src.name }))
  }
  finally {
    loadingList.value = false
  }
}

onLoad(async () => {
  await loadSources()
  if (enabledSources.value.length)
    loadBrowse()
})

watch(activeTab, (t) => {
  if (t === 'history')
    loadHistory()
  else if (t === 'sources' && !pool.value.length)
    loadPool()
})

function selectSource(id: number) {
  activeSourceId.value = id
  categories.value = []
  activeCatId.value = ''
  keyword.value = ''
  loadBrowse(true)
}

function parsePlayUrls(fromStr = '', urlStr = '') {
  const froms = fromStr.split('$$$').map(s => s.trim()).filter(Boolean)
  const groups = urlStr.split('$$$')
  return groups.map((g, idx) => {
    const episodes = g.split('#').map((item) => {
      const [epName, epUrl] = item.includes('$') ? item.split('$') : ['正片', item]
      let url = (epUrl || '').trim()
      if (url.startsWith('//'))
        url = `https:${url}`
      return { name: (epName || '正片').trim(), url }
    }).filter(e => /^https?:\/\/.+/.test(e.url))
    return { from: froms[idx] || `线路 ${idx + 1}`, episodes }
  }).filter(g => g.episodes.length > 0)
}

async function openVod(item: ICmsVodItem & { _apiUrl: string }) {
  playerOpen.value = true
  currentVod.value = item
  playGroups.value = []
  activeGroupIdx.value = 0
  activeEpIdx.value = 0

  if (item.vod_play_url) {
    playGroups.value = parsePlayUrls(item.vod_play_from, item.vod_play_url)
    if (playGroups.value.length)
      playEpisode(0, 0)
    return
  }

  detailLoading.value = true
  try {
    const res = await queryCmsProxy({ api: item._apiUrl, ac: 'detail', ids: item.vod_id })
    const detail = res.list?.[0]
    if (detail) {
      currentVod.value = { ...detail, _apiUrl: item._apiUrl }
      playGroups.value = parsePlayUrls(detail.vod_play_from, detail.vod_play_url)
      if (playGroups.value.length)
        playEpisode(0, 0)
    }
  }
  finally {
    detailLoading.value = false
  }
}

async function playEpisode(gIdx: number, eIdx: number) {
  activeGroupIdx.value = gIdx
  activeEpIdx.value = eIdx
  const ep = playGroups.value[gIdx]?.episodes[eIdx]
  const vod = currentVod.value
  if (!ep || !vod)
    return

  if (vod._apiUrl) {
    saveMovieHistory({
      sourceId: activeSourceId.value,
      apiUrl: vod._apiUrl,
      vodId: String(vod.vod_id),
      vodName: vod.vod_name,
      vodPic: vod.vod_pic || '',
      episodeName: ep.name,
      episodeUrl: ep.url,
    }).catch(() => {})
  }

  // #ifdef H5
  await nextTick()
  const video = videoRef.value
  if (!video)
    return
  if (hlsInstance) {
    hlsInstance.destroy()
    hlsInstance = null
  }
  if (/\.m3u8(?:\?|$)/i.test(ep.url)) {
    if (Hls.isSupported()) {
      const hls = new Hls()
      hls.loadSource(ep.url)
      hls.attachMedia(video)
      hls.on(Hls.Events.MANIFEST_PARSED, () => {
        video.play().catch(() => {})
      })
      hlsInstance = hls
    }
    else if (video.canPlayType('application/vnd.apple.mpegurl')) {
      video.src = ep.url
      video.play().catch(() => {})
    }
  }
  else {
    video.src = ep.url
    video.play().catch(() => {})
  }
  // #endif
}

watch(playerOpen, (v) => {
  if (!v && hlsInstance) {
    hlsInstance.destroy()
    hlsInstance = null
  }
})

async function handleImport() {
  const val = importInput.value.trim()
  if (!val)
    return toast('请输入 TVBox 订阅地址、JSON 或 CMS 接口')
  importing.value = true
  try {
    const res = await importMovieSources(val)
    if (res.lives?.length) {
      lives.value = res.lives
      uni.setStorageSync('otools:movie:lives', res.lives)
    }
    toast(`成功导入 ${res.imported} 个影视源${res.lives?.length ? `，${res.lives.length} 个直播源` : ''}`, 'success')
    importInput.value = ''
    await loadSources()
    if (enabledSources.value.length && !vodList.value.length)
      loadBrowse()
  }
  finally {
    importing.value = false
  }
}

async function loadLiveList(url: string) {
  if (!url.trim())
    return toast('请输入直播源地址')
  loadingLive.value = true
  try {
    liveChannels.value = await fetchLiveChannels(url)
    if (!liveChannels.value.length)
      toast('未在该直播源中解析到频道')
  }
  finally {
    loadingLive.value = false
  }
}

function playLiveChannel(ch: { name: string, url: string }) {
  playerOpen.value = true
  currentVod.value = { vod_id: ch.url, vod_name: ch.name, _apiUrl: '' }
  playGroups.value = [{ from: '电视直播', episodes: [{ name: ch.name, url: ch.url }] }]
  playEpisode(0, 0)
}

async function handleImportFromPool(item: IMoviePoolItem) {
  const res = await importMovieSources(item.api_url, 'cms', item.name)
  toast(res.imported ? `已导入「${item.name}」` : '该源已在你的列表中', 'success')
  await loadSources()
}

async function handleSyncPool() {
  syncingPool.value = true
  try {
    const res = await syncMoviePool()
    toast(`同步 ${res.synced} 个，测活 ${res.probed} 个（有效 ${res.okCount}）`, 'success')
    await loadPool()
  }
  finally {
    syncingPool.value = false
  }
}

async function handleSaveToDrive() {
  const ep = currentEpisode.value
  const vod = currentVod.value
  if (!ep || !vod)
    return
  if (/\.m3u8(?:\?|$)/i.test(ep.url))
    return toast('m3u8 切片流不支持直接转存，请复制地址使用下载器')
  const fileName = `${vod.vod_name}-${ep.name}.mp4`.replace(/[\\/:*?"<>|]/g, '_')
  const res = await saveMovieToDrive(ep.url, fileName)
  toast(`已转存至轻网盘 /${res.folderName}/${res.fileName}`, 'success')
}
</script>

<template>
  <ot-tool-layout>
    <!-- 顶部 Tab -->
    <view class="grid grid-cols-4 gap-1 rounded-12px bg-[var(--ot-fill)] p-1">
      <view
        v-for="t in ([
          { key: 'browse', label: '发现' },
          { key: 'live', label: '直播' },
          { key: 'history', label: '历史' },
          { key: 'sources', label: '影视源' },
        ] as const)"
        :key="t.key"
        class="cursor-pointer rounded-8px py-1.5 text-center text-12px font-600 transition-all"
        :class="activeTab === t.key ? 'bg-[var(--ot-card)] text-main shadow-xs' : 'text-muted'"
        @click="activeTab = t.key"
      >
        {{ t.label }}
      </view>
    </view>

    <!-- Tab 1: 发现与搜索 -->
    <template v-if="activeTab === 'browse'">
      <ot-panel>
        <view class="flex flex-wrap items-center gap-2">
          <input
            v-model="keyword"
            class="ot-input h-34px min-w-140px flex-1 text-13px"
            placeholder="全网聚合搜索片名/演员…"
            @confirm="loadBrowse(true)"
          >
          <wd-button size="small" :loading="loadingList" @click="loadBrowse(true)">
            搜索
          </wd-button>
        </view>

        <!-- 源切换 -->
        <view v-if="enabledSources.length" class="mt-2.5 flex flex-wrap gap-1.5">
          <text
            v-for="s in enabledSources"
            :key="s.id"
            class="cursor-pointer rounded-full px-2.5 py-1 text-11px"
            :class="currentSource?.id === s.id ? 'bg-[var(--wot-color-theme)] text-white font-600' : 'bg-[var(--ot-fill)] text-sub'"
            @click="selectSource(s.id)"
          >
            {{ s.name }}
          </text>
        </view>

        <!-- 分类 -->
        <view v-if="categories.length && !keyword.trim()" class="mt-2 flex gap-1.5 overflow-x-auto pb-1">
          <text
            class="shrink-0 cursor-pointer rounded-6px px-2 py-0.5 text-11px"
            :class="!activeCatId ? 'bg-blue-500/15 text-blue-600 font-600' : 'text-muted'"
            @click="activeCatId = ''; loadBrowse(true)"
          >
            全部
          </text>
          <text
            v-for="c in categories.slice(0, 16)"
            :key="c.type_id"
            class="shrink-0 cursor-pointer rounded-6px px-2 py-0.5 text-11px"
            :class="activeCatId === String(c.type_id) ? 'bg-blue-500/15 text-blue-600 font-600' : 'text-muted'"
            @click="activeCatId = String(c.type_id); loadBrowse(true)"
          >
            {{ c.type_name }}
          </text>
        </view>
      </ot-panel>

      <ot-panel v-if="!enabledSources.length">
        <view class="py-10 text-center text-13px text-muted">
          还没有可用的影视源，请切换到「影视源」Tab 一键同步 GitHub 源或导入 TVBox 配置。
        </view>
      </ot-panel>

      <ot-panel v-else>
        <view v-if="loadingList && !vodList.length" class="py-12 text-center text-13px text-muted">
          加载影视资源中…
        </view>
        <view v-else-if="!vodList.length" class="py-12 text-center text-13px text-muted">
          暂无结果，请尝试切换影视源或关键词
        </view>
        <view v-else class="grid grid-cols-3 gap-2 lg:grid-cols-6 sm:grid-cols-4 sm:gap-3">
          <view
            v-for="item in vodList"
            :key="`${item._apiUrl}-${item.vod_id}`"
            class="cursor-pointer overflow-hidden border border-[var(--ot-border)] rounded-10px bg-[var(--ot-card)]"
            @click="openVod(item)"
          >
            <view class="relative aspect-[3/4] w-full bg-[var(--ot-fill)]">
              <!-- #ifdef H5 -->
              <img v-if="item.vod_pic" :src="item.vod_pic" loading="lazy" class="h-full w-full object-cover">
              <!-- #endif -->
              <!-- #ifndef H5 -->
              <image v-if="item.vod_pic" :src="item.vod_pic" mode="aspectFill" class="h-full w-full" />
              <!-- #endif -->
              <text
                v-if="item.vod_remarks"
                class="absolute bottom-1 right-1 max-w-[90%] truncate rounded bg-black/65 px-1.5 py-0.5 text-[10px] text-white"
              >
                {{ item.vod_remarks }}
              </text>
            </view>
            <view class="p-1.5">
              <view class="truncate text-12px text-main font-500">
                {{ item.vod_name }}
              </view>
              <view class="mt-0.5 truncate text-[10px] text-muted">
                {{ item._sourceName }}
              </view>
            </view>
          </view>
        </view>

        <view v-if="vodList.length && !keyword.trim()" class="mt-3 flex justify-center gap-3">
          <wd-button size="small" plain :disabled="page <= 1" @click="page--; loadBrowse(false)">
            上一页
          </wd-button>
          <text class="self-center text-12px text-muted">第 {{ page }} 页</text>
          <wd-button size="small" plain @click="page++; loadBrowse(false)">
            下一页
          </wd-button>
        </view>
      </ot-panel>
    </template>

    <!-- Tab 2: 电视直播 -->
    <ot-panel v-else-if="activeTab === 'live'" title="电视直播（TVBox Lives / M3U / TXT）">
      <view class="flex flex-wrap items-center gap-2">
        <input v-model="liveUrl" class="ot-input h-32px min-w-160px flex-1 text-12px" placeholder="输入 M3U / TVBox TXT 直播源地址…">
        <wd-button size="small" :loading="loadingLive" @click="loadLiveList(liveUrl)">
          加载频道
        </wd-button>
      </view>
      <view v-if="lives.length" class="mt-2 flex flex-wrap gap-1.5">
        <text
          v-for="l in lives"
          :key="l.url"
          class="cursor-pointer rounded-full bg-[var(--ot-fill)] px-2.5 py-1 text-11px text-sub"
          @click="liveUrl = l.url; loadLiveList(l.url)"
        >
          {{ l.name }}
        </text>
      </view>
      <view v-if="!liveChannels.length" class="py-8 text-center text-12px text-muted">
        暂无频道，导入 TVBox 订阅后会自动提取直播源或手动输入 M3U 地址
      </view>
      <view v-else class="grid grid-cols-2 mt-3 max-h-420px gap-1.5 overflow-y-auto sm:grid-cols-4">
        <view
          v-for="(ch, i) in liveChannels"
          :key="`${i}-${ch.name}`"
          class="cursor-pointer truncate border border-[var(--ot-border)] rounded-8px px-2.5 py-2 text-12px text-main hover:bg-[var(--ot-fill)]"
          @click="playLiveChannel(ch)"
        >
          {{ ch.name }}
        </view>
      </view>
    </ot-panel>

    <!-- Tab 3: 观看历史 -->
    <ot-panel v-else-if="activeTab === 'history'" title="最近观看">
      <view v-if="!history.length" class="py-10 text-center text-13px text-muted">
        暂无观看记录
      </view>
      <view v-else class="flex flex-col divide-y divide-[var(--ot-border)]">
        <view
          v-for="h in history"
          :key="h.id"
          class="flex cursor-pointer items-center justify-between gap-2 py-2.5"
          @click="openVod({ vod_id: h.vod_id, vod_name: h.vod_name, vod_pic: h.vod_pic, _apiUrl: h.api_url })"
        >
          <view class="min-w-0 flex-1">
            <view class="truncate text-13px text-main font-500">
              {{ h.vod_name }}
            </view>
            <view class="text-11px text-muted">
              上次看到：{{ h.episode_name || '正片' }}
            </view>
          </view>
          <wd-button size="small" plain>
            续播
          </wd-button>
        </view>
      </view>
    </ot-panel>

    <!-- Tab 3: 影视源管理与 GitHub 自动收集池 -->
    <view v-else class="flex flex-col gap-3">
      <ot-panel title="导入 TVBox / 苹果 CMS 影视源">
        <view class="flex flex-col gap-2">
          <textarea
            v-model="importInput"
            class="ot-input min-h-80px w-full p-2 text-12px font-mono"
            placeholder="粘贴 TVBox 单仓/多仓订阅 URL、TVBox JSON 配置，或单个苹果 CMS 接口（如 https://xxx/api.php/provide/vod/）"
          />
          <view class="flex justify-end">
            <wd-button size="small" :loading="importing" @click="handleImport">
              解析并导入
            </wd-button>
          </view>
        </view>
      </ot-panel>

      <ot-panel :title="`我的影视源 (${sources.length})`">
        <view v-if="!sources.length" class="py-4 text-center text-12px text-muted">
          尚未导入任何影视源
        </view>
        <view v-else class="flex flex-col divide-y divide-[var(--ot-border)]">
          <view v-for="s in sources" :key="s.id" class="flex items-center justify-between gap-2 py-2">
            <view class="min-w-0 flex-1">
              <view class="truncate text-13px text-main font-500">
                {{ s.name }}
              </view>
              <view class="truncate text-11px text-muted font-mono">
                {{ s.api_url }}
              </view>
            </view>
            <view class="flex shrink-0 items-center gap-2">
              <wd-switch
                :model-value="!!s.enabled"
                size="20px"
                @change="(v: { value: boolean }) => { s.enabled = v.value ? 1 : 0; toggleMovieSource(s.id, v.value) }"
              />
              <view class="i-carbon-trash-can cursor-pointer text-16px text-red-500" @click="deleteMovieSource(s.id).then(loadSources)" />
            </view>
          </view>
        </view>
      </ot-panel>

      <ot-panel title="GitHub 优质影视源池（自动收集与定时测活）">
        <template #extra>
          <wd-button size="small" plain :loading="syncingPool" @click="handleSyncPool">
            同步并测活
          </wd-button>
        </template>
        <view v-if="!pool.length" class="py-6 text-center text-12px text-muted">
          点击右上角「同步并测活」从 GitHub 自动抓取可用影视源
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
              <view class="truncate text-11px text-muted font-mono">
                {{ p.api_url }}
              </view>
            </view>
            <wd-button size="small" plain @click="handleImportFromPool(p)">
              导入
            </wd-button>
          </view>
        </view>
      </ot-panel>
    </view>

    <!-- 播放详情弹窗 -->
    <wd-popup v-model="playerOpen" position="center" :z-index="1000" closable custom-style="width: 94vw; max-width: 780px; border-radius: 16px; padding: 16px;">
      <view class="flex flex-col gap-3">
        <view class="pr-6 text-15px text-main font-600">
          {{ currentVod?.vod_name }}
        </view>

        <view v-if="detailLoading" class="py-10 text-center text-13px text-muted">
          正在获取播放地址…
        </view>
        <template v-else>
          <!-- #ifdef H5 -->
          <component
            :is="VIDEO_TAG"
            ref="videoRef"
            controls
            autoplay
            playsinline
            class="max-h-[48vh] w-full rounded-10px bg-black"
            @error="toast('视频加载失败（可能存在跨域或防盗链限制，请复制地址使用外部播放器）')"
          />
          <!-- #endif -->
          <!-- #ifndef H5 -->
          <view class="rounded-10px bg-[var(--ot-fill)] p-3 text-12px text-muted">
            当前播放地址：{{ currentEpisode?.url || '暂无' }}
          </view>
          <!-- #endif -->

          <view v-if="currentEpisode" class="flex flex-wrap items-center justify-between gap-2 text-12px">
            <text class="text-muted">正在播放：{{ currentEpisode.name }}</text>
            <view class="flex gap-2">
              <wd-button size="small" plain @click="copyText(currentEpisode.url)">
                复制播放地址
              </wd-button>
              <wd-button size="small" plain @click="handleSaveToDrive">
                转存网盘
              </wd-button>
            </view>
          </view>

          <!-- 线路 & 选集 -->
          <view v-if="playGroups.length" class="flex flex-col gap-2">
            <view class="flex flex-wrap gap-1.5">
              <text
                v-for="(g, idx) in playGroups"
                :key="g.from"
                class="cursor-pointer rounded-6px px-2.5 py-1 text-11px"
                :class="activeGroupIdx === idx ? 'bg-[var(--wot-color-theme)] text-white font-600' : 'bg-[var(--ot-fill)] text-sub'"
                @click="playEpisode(idx, 0)"
              >
                {{ g.from }}
              </text>
            </view>
            <scroll-view scroll-y class="max-h-160px">
              <view class="grid grid-cols-4 gap-1.5 sm:grid-cols-6">
                <view
                  v-for="(ep, eIdx) in (playGroups[activeGroupIdx]?.episodes || [])"
                  :key="`${eIdx}-${ep.name}`"
                  class="cursor-pointer truncate rounded-6px px-2 py-1.5 text-center text-11px"
                  :class="activeEpIdx === eIdx ? 'bg-blue-500 text-white font-600' : 'bg-[var(--ot-fill)] text-main'"
                  @click="playEpisode(activeGroupIdx, eIdx)"
                >
                  {{ ep.name }}
                </view>
              </view>
            </scroll-view>
          </view>
        </template>
      </view>
    </wd-popup>
  </ot-tool-layout>
</template>
