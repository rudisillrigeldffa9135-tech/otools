<script setup lang="ts">
import type { ParsedAudioMeta } from '../lib/audio-lyrics'
import type { PreviewKind } from '../utils'
import { renderMarkdown } from '@/pages-tools/notes/markdown'
import { copyText } from '@/utils/common'
import { triggerDownloadH5 } from '@/utils/download'
import { fetchEmbeddedAudioMeta } from '../lib/audio-lyrics'
import { extOf, formatBytes } from '../utils'

const props = defineProps<{
  name: string
  size: number
  kind: PreviewKind
  previewUrl: string
  downloadUrl: string
  textContent: string
  loading: boolean
  hasPrev?: boolean
  hasNext?: boolean
}>()

const emit = defineEmits<{
  prev: []
  next: []
}>()

const open = defineModel<boolean>({ required: true })
const rawTextMode = ref(false)
const readerFontSize = ref<'12px' | '14px' | '16px'>('13px' as any)
const playbackRate = ref(1)
const AUDIO_TAG = 'audio'

// 音频元数据 & 歌词状态
const audioRef = ref<HTMLAudioElement | null>(null)
const audioMeta = ref<ParsedAudioMeta>({ lrcLines: [] })
const audioTime = ref(0)
const loadingMeta = ref(false)

// 视频 HLS 状态
const videoRef = ref<HTMLVideoElement | null>(null)
let hlsInstance: { destroy: () => void } | null = null

// ZIP 压缩包目录状态
interface ZipEntryItem { name: string, size: number }
const zipEntries = ref<ZipEntryItem[]>([])
const zipLoading = ref(false)
const zipError = ref('')

const fileExt = computed(() => extOf(props.name))
const isMarkdown = computed(() => fileExt.value === 'md' || fileExt.value === 'markdown')
const renderedMd = computed(() => {
  if (props.kind !== 'text' || !isMarkdown.value || !props.textContent)
    return ''
  return renderMarkdown(props.textContent)
})

const formattedJson = computed(() => {
  if (props.kind !== 'text' || fileExt.value !== 'json' || !props.textContent)
    return ''
  try {
    return JSON.stringify(JSON.parse(props.textContent), null, 2)
  }
  catch {
    return ''
  }
})

const csvRows = computed(() => {
  if (props.kind !== 'text' || (fileExt.value !== 'csv' && fileExt.value !== 'tsv') || !props.textContent)
    return []
  const sep = fileExt.value === 'tsv' ? '\t' : ','
  return props.textContent
    .split(/\r?\n/)
    .filter(l => l.trim().length > 0)
    .slice(0, 200)
    .map(line => line.split(sep).map(cell => cell.replace(/^"|"$/g, '')))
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

function cleanupMedia() {
  if (audioMeta.value.coverUrl && audioMeta.value.coverUrl.startsWith('blob:'))
    URL.revokeObjectURL(audioMeta.value.coverUrl)
  audioMeta.value = { lrcLines: [] }
  audioTime.value = 0
  playbackRate.value = 1
  if (hlsInstance) {
    hlsInstance.destroy()
    hlsInstance = null
  }
  zipEntries.value = []
  zipError.value = ''
}

watch(() => [open.value, props.previewUrl, props.kind, props.name] as const, async ([isOpen, url, kind]) => {
  rawTextMode.value = false
  if (!isOpen) {
    cleanupMedia()
    return
  }
  cleanupMedia()

  // #ifdef H5
  if (kind === 'audio' && url) {
    loadingMeta.value = true
    audioMeta.value = await fetchEmbeddedAudioMeta(url)
    loadingMeta.value = false
  }
  else if (kind === 'video' && url && fileExt.value === 'm3u8') {
    await nextTick()
    const video = videoRef.value
    if (video) {
      const { default: Hls } = await import('hls.js')
      if (Hls.isSupported()) {
        const hls = new Hls()
        hls.loadSource(url)
        hls.attachMedia(video)
        hlsInstance = hls
      }
      else if (video.canPlayType('application/vnd.apple.mpegurl')) {
        video.src = url
      }
    }
  }
  else if (kind === 'archive' && url) {
    zipLoading.value = true
    try {
      const res = await fetch(url)
      if (!res.ok)
        throw new Error(`HTTP ${res.status}`)
      const buf = new Uint8Array(await res.arrayBuffer())
      const { unzipSync } = await import('fflate')
      const files = unzipSync(buf)
      zipEntries.value = Object.entries(files)
        .filter(([k]) => !k.endsWith('/'))
        .slice(0, 300)
        .map(([k, data]) => ({ name: k, size: data.byteLength }))
    }
    catch (e: any) {
      zipError.value = e?.message || '压缩包解析失败'
    }
    finally {
      zipLoading.value = false
    }
  }
  // #endif
})

function setSpeed(rate: number) {
  playbackRate.value = rate
  // #ifdef H5
  if (audioRef.value)
    audioRef.value.playbackRate = rate
  if (videoRef.value)
    videoRef.value.playbackRate = rate
  // #endif
}

function seekAudio(timeSec: number) {
  // #ifdef H5
  if (audioRef.value) {
    audioRef.value.currentTime = timeSec
    audioRef.value.play().catch(() => {})
  }
  // #endif
}

function onAudioTimeUpdate(e: Event) {
  const target = e.target as HTMLAudioElement | null
  if (target)
    audioTime.value = target.currentTime
}

function triggerDownload() {
  if (!props.downloadUrl)
    return
  // #ifdef H5
  triggerDownloadH5(props.downloadUrl, props.name)
  // #endif
  // #ifndef H5
  copyText(props.downloadUrl)
  // #endif
}
</script>

<template>
  <wd-popup
    v-model="open" position="center" :z-index="1000" closable
    custom-style="width: 94vw; max-width: 780px; border-radius: 16px;"
  >
    <view class="ot-dp">
      <view class="flex items-center gap-2 pr-8">
        <text class="min-w-0 flex-1 truncate text-15px text-main font-600">{{ name }}</text>
        <text class="shrink-0 text-12px text-muted">{{ formatBytes(size) }}</text>
      </view>

      <view class="ot-dp__body mt-3">
        <view v-if="loading" class="py-16 text-center text-13px text-muted">
          加载预览中…
        </view>
        <template v-else-if="kind === 'image'">
          <!-- #ifdef H5 -->
          <img :src="previewUrl" :alt="name" class="mx-auto block max-h-[65vh] max-w-full rounded-8px object-contain">
          <!-- #endif -->
          <!-- #ifndef H5 -->
          <image :src="previewUrl" mode="aspectFit" class="h-360px w-full" />
          <!-- #endif -->
        </template>
        <template v-else-if="kind === 'video'">
          <!-- #ifdef H5 -->
          <video
            ref="videoRef"
            :src="fileExt === 'm3u8' ? undefined : previewUrl"
            controls autoplay playsinline
            class="max-h-[62vh] w-full rounded-8px bg-black"
          />
          <view class="mt-2 flex items-center justify-end gap-1.5 text-11px">
            <text class="text-muted">倍速：</text>
            <text
              v-for="r in [1, 1.25, 1.5, 2]" :key="r"
              class="cursor-pointer rounded bg-[var(--ot-fill)] px-2 py-0.5"
              :class="playbackRate === r ? 'text-[var(--wot-color-theme)] font-600' : 'text-sub'"
              @click="setSpeed(r)"
            >
              {{ r }}x
            </text>
          </view>
          <!-- #endif -->
          <!-- #ifndef H5 -->
          <video :src="previewUrl" controls class="h-260px w-full rounded-8px" />
          <!-- #endif -->
        </template>
        <template v-else-if="kind === 'audio'">
          <view class="flex flex-col gap-3 py-2">
            <!-- #ifdef H5 -->
            <view class="flex items-center gap-3 rounded-12px bg-[var(--ot-fill)] p-3">
              <img
                v-if="audioMeta.coverUrl"
                :src="audioMeta.coverUrl"
                class="h-56px w-56px shrink-0 rounded-10px object-cover"
              >
              <view
                v-else
                class="h-56px w-56px flex shrink-0 items-center justify-center rounded-10px bg-emerald-500/15 text-26px text-emerald-500"
              >
                <view class="i-carbon-music" />
              </view>
              <view class="min-w-0 flex-1">
                <view class="truncate text-14px text-main font-600">
                  {{ audioMeta.title || name }}
                </view>
                <view class="mt-0.5 truncate text-12px text-muted">
                  {{ audioMeta.artist || '未知歌手' }}<text v-if="audioMeta.album"> · {{ audioMeta.album }}</text>
                </view>
              </view>
              <view class="flex shrink-0 items-center gap-1 text-11px">
                <text
                  v-for="r in [0.75, 1, 1.25, 1.5]" :key="r"
                  class="cursor-pointer rounded bg-[var(--ot-card)] px-1.5 py-0.5"
                  :class="playbackRate === r ? 'text-[var(--wot-color-theme)] font-600' : 'text-muted'"
                  @click="setSpeed(r)"
                >
                  {{ r }}x
                </text>
              </view>
            </view>

            <component
              :is="AUDIO_TAG"
              ref="audioRef"
              :src="previewUrl"
              controls autoplay
              class="w-full"
              @timeupdate="onAudioTimeUpdate"
            />

            <!-- 内嵌歌词展示 -->
            <view class="max-h-220px overflow-y-auto rounded-10px bg-[var(--ot-fill)] p-3 text-center">
              <view v-if="loadingMeta" class="py-6 text-12px text-muted">
                正在读取内嵌歌词…
              </view>
              <view v-else-if="audioMeta.lrcLines.length" class="flex flex-col gap-1.5">
                <view
                  v-for="(line, i) in audioMeta.lrcLines"
                  :key="i"
                  class="cursor-pointer text-13px transition-all"
                  :class="i === activeLyricIdx ? 'text-[var(--wot-color-theme)] font-600 scale-105' : 'text-muted'"
                  @click="seekAudio(line.time)"
                >
                  {{ line.text }}
                </view>
              </view>
              <text v-else-if="audioMeta.rawLyrics" class="whitespace-pre-wrap text-12px text-sub leading-relaxed">
                {{ audioMeta.rawLyrics }}
              </text>
              <text v-else class="text-12px text-muted">
                该音频文件未内嵌歌词
              </text>
            </view>
            <!-- #endif -->
            <!-- #ifndef H5 -->
            <view class="text-center text-13px text-muted">
              请下载或复制直链后播放音频
            </view>
            <!-- #endif -->
          </view>
        </template>
        <template v-else-if="kind === 'pdf'">
          <!-- #ifdef H5 -->
          <iframe :src="previewUrl" class="h-[65vh] w-full rounded-8px border-none bg-white" />
          <!-- #endif -->
          <!-- #ifndef H5 -->
          <view class="py-10 text-center text-13px text-muted">
            小程序暂不支持内嵌 PDF 预览，请点击下方下载或复制链接。
          </view>
          <!-- #endif -->
        </template>
        <template v-else-if="kind === 'archive'">
          <view v-if="zipLoading" class="py-10 text-center text-13px text-muted">
            正在解析压缩包目录…
          </view>
          <view v-else-if="zipError" class="py-10 text-center text-13px text-red-500">
            {{ zipError }}
          </view>
          <scroll-view v-else scroll-y class="max-h-[60vh] rounded-10px bg-[var(--ot-fill)] p-2">
            <view class="mb-2 px-2 text-11px text-muted">
              共 {{ zipEntries.length }} 个文件（仅预览前 300 项）
            </view>
            <view
              v-for="item in zipEntries" :key="item.name"
              class="flex items-center justify-between gap-2 border-b border-[var(--ot-border)] px-2 py-1.5 text-12px"
            >
              <text class="min-w-0 flex-1 truncate text-main font-mono">{{ item.name }}</text>
              <text class="shrink-0 text-11px text-muted">{{ formatBytes(item.size) }}</text>
            </view>
          </scroll-view>
        </template>
        <template v-else-if="kind === 'text'">
          <view v-if="csvRows.length && !rawTextMode" class="max-h-[60vh] overflow-auto rounded-10px bg-[var(--ot-fill)] p-2">
            <view class="min-w-full text-11px">
              <view
                v-for="(row, rIdx) in csvRows"
                :key="rIdx"
                class="flex border-b border-[var(--ot-border)]"
                :class="rIdx === 0 ? 'font-600 text-main bg-[var(--ot-card)]' : 'text-sub'"
              >
                <text
                  v-for="(cell, cIdx) in row"
                  :key="cIdx"
                  class="min-w-80px flex-1 truncate px-2 py-1.5"
                >
                  {{ cell }}
                </text>
              </view>
            </view>
          </view>
          <!-- Markdown 富文本阅读视图 -->
          <scroll-view
            v-else-if="renderedMd && !rawTextMode"
            scroll-y
            class="max-h-[60vh] rounded-10px bg-[var(--ot-fill)] p-4"
          >
            <!-- #ifdef H5 -->
            <!-- eslint-disable-next-line vue/no-v-html -->
            <div class="ot-md text-main leading-relaxed" :style="{ fontSize: readerFontSize }" v-html="renderedMd" />
            <!-- #endif -->
            <!-- #ifndef H5 -->
            <rich-text class="ot-md text-main leading-relaxed" :nodes="renderedMd" />
            <!-- #endif -->
          </scroll-view>
          <scroll-view v-else scroll-y class="max-h-[60vh] rounded-10px bg-[var(--ot-fill)] p-3">
            <text
              class="ot-mono whitespace-pre-wrap break-all text-main leading-20px"
              :style="{ fontSize: readerFontSize }"
              selectable user-select
            >
              {{ (!rawTextMode && formattedJson) || textContent }}
            </text>
          </scroll-view>
        </template>
        <template v-else>
          <view class="py-10 text-center text-13px text-muted">
            该格式暂不支持在线预览，请下载后查看。
          </view>
        </template>
      </view>

      <view class="mt-4 flex flex-wrap items-center justify-between gap-2">
        <view class="flex items-center gap-2">
          <wd-button v-if="hasPrev" size="small" type="info" plain @click="emit('prev')">
            上一个
          </wd-button>
          <wd-button v-if="hasNext" size="small" type="info" plain @click="emit('next')">
            下一个
          </wd-button>
        </view>
        <view class="flex flex-wrap items-center gap-2">
          <view v-if="kind === 'text'" class="flex items-center gap-1 rounded-8px bg-[var(--ot-fill)] p-0.5 text-11px">
            <text
              v-for="sz in (['12px', '14px', '16px'] as const)" :key="sz"
              class="cursor-pointer rounded px-1.5 py-0.5"
              :class="readerFontSize === sz ? 'bg-[var(--ot-card)] text-main font-600' : 'text-muted'"
              @click="readerFontSize = sz"
            >
              {{ sz === '12px' ? '小' : sz === '14px' ? '中' : '大' }}
            </text>
          </view>
          <wd-button
            v-if="kind === 'text' && (csvRows.length || formattedJson || renderedMd)"
            size="small"
            type="info"
            plain
            @click="rawTextMode = !rawTextMode"
          >
            {{ rawTextMode ? '阅读视图' : '原始文本' }}
          </wd-button>
          <wd-button v-if="kind === 'text' && textContent" size="small" type="info" plain @click="copyText(textContent)">
            复制内容
          </wd-button>
          <wd-button size="small" @click="triggerDownload">
            下载文件
          </wd-button>
        </view>
      </view>
    </view>
  </wd-popup>
</template>

<style lang="scss" scoped>
.ot-dp {
  box-sizing: border-box;
  padding: 18px 20px;
  background: var(--ot-card);
  color: var(--ot-text);
}

.ot-md :deep(h1),
.ot-md :deep(h2),
.ot-md :deep(h3) {
  font-weight: 600;
  margin: 0.8em 0 0.4em;
}

.ot-md :deep(pre) {
  overflow-x: auto;
  padding: 10px;
  border-radius: 8px;
  background: var(--ot-card);
}

.ot-md :deep(code) {
  font-family: ui-monospace, SFMono-Regular, Menlo, monospace;
}
</style>
