<script lang="ts" setup>
import type { IImageSummary, LinkFormat } from '@/api/images'
import {
  authHeader,
  deleteImage,
  formatImageLink,
  IMAGE_TTLS,
  imageUploadUrl,
  imageUrl,
  listImages,
  MAX_IMAGE_SIZE,
  MAX_MP_IMAGE_SIZE,
  updateImage,
} from '@/api/images'
import { isLoggedIn, LOGIN_PAGE } from '@/router/auth'
import { confirmDelete, copyText, toast } from '@/utils/common'
// #ifdef H5
import { prepareH5Image } from './compress'
// #endif

definePage({
  style: { navigationBarTitleText: '图床' },
})

const FMT_STORAGE_KEY = 'otools:imgbed:fmt'
const TTL_LABELS: Record<number, string> = {
  0: '永久',
  86400: '1 天',
  604800: '7 天',
  2592000: '30 天',
}
const TTL_OPTIONS = IMAGE_TTLS.map(v => ({ value: v, label: TTL_LABELS[v] }))
const LINK_FORMATS: { value: LinkFormat, label: string }[] = [
  { value: 'url', label: 'URL' },
  { value: 'markdown', label: 'Markdown' },
  { value: 'html', label: 'HTML' },
  { value: 'bbcode', label: 'BBCode' },
]

let MAX_SIZE = MAX_IMAGE_SIZE
// #ifndef H5
MAX_SIZE = MAX_MP_IMAGE_SIZE
// #endif

const loggedIn = ref(isLoggedIn())
const linkFormat = ref<LinkFormat>((uni.getStorageSync(FMT_STORAGE_KEY) as LinkFormat) || 'markdown')
watch(linkFormat, v => uni.setStorageSync(FMT_STORAGE_KEY, v))

const ttl = ref<number>(0)
const autoCompress = ref(true)
// #ifdef H5
const autoWebp = ref(true)
// #endif

function toLogin() {
  uni.navigateTo({ url: `${LOGIN_PAGE}?redirect=${encodeURIComponent('/pages-tools/imgbed/index')}` })
}

function formatBytes(n: number) {
  if (n < 1024)
    return `${n} B`
  if (n < 1024 * 1024)
    return `${(n / 1024).toFixed(1)} KB`
  if (n < 1024 * 1024 * 1024)
    return `${(n / 1024 / 1024).toFixed(1)} MB`
  return `${(n / 1024 / 1024 / 1024).toFixed(2)} GB`
}

function formatTime(ts: number) {
  const d = new Date(ts * 1000)
  const pad = (n: number) => String(n).padStart(2, '0')
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())} ${pad(d.getHours())}:${pad(d.getMinutes())}`
}

function copyAs(img: IImageSummary, fmt = linkFormat.value) {
  const url = imageUrl(img.urlPath)
  copyText(formatImageLink(url, img.name, fmt))
}

/* ---------------- 上传队列 ---------------- */

interface UploadTask {
  id: number
  name: string
  size: number
  progress: number
  status: 'waiting' | 'uploading' | 'done' | 'error'
  error?: string
  result?: IImageSummary
  file?: File
  path?: string
  width?: number
  height?: number
}

const tasks = ref<UploadTask[]>([])
let seq = 0
const latestResult = ref<IImageSummary | null>(null)
const uploading = computed(() => tasks.value.some(t => t.status === 'waiting' || t.status === 'uploading'))

// #ifdef H5
const dragging = ref(false)

function pickH5Files() {
  if (!loggedIn.value)
    return toLogin()
  const input = document.createElement('input')
  input.type = 'file'
  input.accept = 'image/jpeg,image/png,image/webp,image/gif,image/avif'
  input.multiple = true
  input.onchange = () => {
    if (input.files?.length)
      enqueueH5Files(Array.from(input.files))
  }
  input.click()
}

function onDrop(e: DragEvent) {
  dragging.value = false
  if (!loggedIn.value)
    return toLogin()
  const files = Array.from(e.dataTransfer?.files || []).filter(f => f.type.startsWith('image/'))
  if (!files.length)
    return toast('请拖入图片文件')
  enqueueH5Files(files)
}

function onPaste(e: ClipboardEvent) {
  if (!loggedIn.value)
    return
  const active = document.activeElement?.tagName
  if (active === 'INPUT' || active === 'TEXTAREA')
    return
  const items = Array.from(e.clipboardData?.items || [])
  const files: File[] = []
  for (const item of items) {
    if (item.kind === 'file' && item.type.startsWith('image/')) {
      const f = item.getAsFile()
      if (f) {
        const ext = f.type.split('/')[1] || 'png'
        const name = f.name && f.name !== 'image.png' ? f.name : `paste-${Date.now()}.${ext}`
        files.push(new File([f], name, { type: f.type }))
      }
    }
  }
  if (files.length) {
    e.preventDefault()
    enqueueH5Files(files)
  }
}

onMounted(() => window.addEventListener('paste', onPaste))
onBeforeUnmount(() => window.removeEventListener('paste', onPaste))

function enqueueH5Files(files: File[]) {
  if (!loggedIn.value)
    return toLogin()
  const valid = files.filter(f => f.type.startsWith('image/') || /\.(?:jpe?g|png|webp|gif|avif)$/i.test(f.name))
  if (!valid.length)
    return toast('请选择 JPG、PNG、WebP、GIF 或 AVIF 图片')
  for (const f of valid.slice(0, 10)) {
    const task: UploadTask = {
      id: ++seq,
      name: f.name || 'image',
      size: f.size,
      progress: 0,
      status: 'waiting',
      file: f,
    }
    if (!f.size) {
      task.status = 'error'
      task.error = '空文件'
    }
    else if (f.size > MAX_SIZE && !autoCompress.value) {
      task.status = 'error'
      task.error = `超过 ${formatBytes(MAX_SIZE)} 上限`
    }
    tasks.value.unshift(task)
  }
  if (valid.length > 10)
    toast('一次最多上传 10 张图片')
  runQueue()
}
// #endif

// #ifndef H5
function pickMpImages() {
  if (!loggedIn.value)
    return toLogin()
  uni.chooseImage({
    count: 9,
    sizeType: autoCompress.value ? ['compressed'] : ['original'],
    success: (res) => {
      const files = res.tempFiles as Array<{ path: string, size: number }> | undefined
      const paths = res.tempFilePaths as string[]
      paths.forEach((p, idx) => {
        const size = files?.[idx]?.size || 0
        const name = p.split('/').pop() || `image-${Date.now()}.jpg`
        const task: UploadTask = {
          id: ++seq,
          name,
          size,
          progress: 0,
          status: 'waiting',
          path: p,
        }
        if (size > MAX_SIZE) {
          task.status = 'error'
          task.error = `超过 ${formatBytes(MAX_SIZE)} 上限`
        }
        tasks.value.unshift(task)
      })
      runQueue()
    },
  })
}
// #endif

let queueRunning = false
async function runQueue() {
  if (queueRunning)
    return
  queueRunning = true
  try {
    let next: UploadTask | undefined
    // eslint-disable-next-line no-cond-assign
    while ((next = tasks.value.find(t => t.status === 'waiting'))) {
      const task = next
      task.status = 'uploading'
      try {
        const res = await uploadOne(task, p => (task.progress = p))
        task.result = res
        task.status = 'done'
        task.progress = 1
        latestResult.value = res
      }
      catch (e: any) {
        task.status = 'error'
        task.error = e?.message || '上传失败'
      }
    }
  }
  finally {
    queueRunning = false
  }
  loadGallery()
}

async function uploadOne(task: UploadTask, onProgress: (p: number) => void): Promise<IImageSummary> {
  // #ifdef H5
  const prepared = await prepareH5Image(task.file!, {
    compress: autoCompress.value,
    toWebp: autoWebp.value,
  })
  if (prepared.blob.size > MAX_SIZE)
    throw new Error(`压缩后仍超过 ${formatBytes(MAX_SIZE)} 上限`)
  task.name = prepared.name
  task.size = prepared.blob.size

  return new Promise((resolve, reject) => {
    const xhr = new XMLHttpRequest()
    xhr.open('POST', imageUploadUrl({
      expiresIn: ttl.value,
      width: prepared.width,
      height: prepared.height,
    }))
    for (const [k, v] of Object.entries(authHeader()))
      xhr.setRequestHeader(k, v)
    xhr.setRequestHeader('X-File-Name', encodeURIComponent(prepared.name))
    xhr.setRequestHeader('Content-Type', prepared.mime || 'application/octet-stream')
    xhr.upload.onprogress = e => e.lengthComputable && onProgress(e.loaded / e.total)
    xhr.onload = () => {
      try {
        const body = JSON.parse(xhr.responseText)
        if (xhr.status === 200 && body.code === 200)
          resolve(body.data)
        else
          reject(new Error(body.message || `上传失败（${xhr.status}）`))
      }
      catch {
        reject(new Error(xhr.status === 413 ? '图片太大' : `上传失败（${xhr.status}）`))
      }
    }
    xhr.onerror = () => reject(new Error('网络错误，上传失败'))
    xhr.send(prepared.blob)
  })
  // #endif

  // #ifndef H5
  return new Promise((resolve, reject) => {
    const req = uni.uploadFile({
      url: `/images?expiresIn=${ttl.value}`,
      filePath: task.path!,
      name: 'file',
      formData: { expiresIn: String(ttl.value), name: task.name },
      success: (res) => {
        try {
          const body = JSON.parse(res.data as string)
          if (res.statusCode === 200 && body.code === 200)
            resolve(body.data)
          else
            reject(new Error(body.message || `上传失败（${res.statusCode}）`))
        }
        catch {
          reject(new Error(`上传失败（${res.statusCode}）`))
        }
      },
      fail: () => reject(new Error('网络错误，上传失败')),
    })
    req.onProgressUpdate(p => onProgress(p.progress / 100))
  })
  // #endif
}

/* ---------------- 我的图库 ---------------- */

const gallery = ref<IImageSummary[]>([])
const loadingGallery = ref(false)
const keyword = ref('')
const usedCount = ref(0)
const usedBytes = ref(0)
const maxCount = ref(500)
const maxBytes = ref(1024 * 1024 * 1024)

const usagePercent = computed(() => maxBytes.value > 0 ? Math.min(100, Math.round((usedBytes.value / maxBytes.value) * 100)) : 0)

async function loadGallery() {
  if (!loggedIn.value)
    return
  loadingGallery.value = true
  try {
    const res = await listImages({ q: keyword.value.trim() || undefined, limit: 60 })
    gallery.value = res.items
    usedCount.value = res.usedCount
    usedBytes.value = res.usedBytes
    maxCount.value = res.maxCount
    maxBytes.value = res.maxBytes
  }
  finally {
    loadingGallery.value = false
  }
}

function preview(item: IImageSummary) {
  const urls = gallery.value.map(i => imageUrl(i.urlPath))
  uni.previewImage({
    current: imageUrl(item.urlPath),
    urls,
  })
}

async function renameItem(item: IImageSummary) {
  uni.showModal({
    title: '重命名图片',
    editable: true,
    content: item.name,
    success: async (res) => {
      if (!res.confirm || !res.content?.trim())
        return
      const updated = await updateImage(item.code, { name: res.content.trim() })
      const idx = gallery.value.findIndex(i => i.code === item.code)
      if (idx >= 0)
        gallery.value[idx] = updated
      if (latestResult.value?.code === item.code)
        latestResult.value = updated
      toast('已重命名')
    },
  })
}

function removeItem(item: IImageSummary) {
  confirmDelete('删除图片', `确定删除图片「${item.name}」吗？删除后外链将立即失效。`, async () => {
    await deleteImage(item.code)
    gallery.value = gallery.value.filter(i => i.code !== item.code)
    if (latestResult.value?.code === item.code)
      latestResult.value = null
    toast('已删除')
    loadGallery()
  })
}

onShow(() => {
  loggedIn.value = isLoggedIn()
  if (loggedIn.value)
    loadGallery()
})
</script>

<template>
  <ot-tool-layout>
    <!-- 未登录提示 -->
    <ot-panel v-if="!loggedIn" title="请先登录">
      <view class="flex flex-col gap-3">
        <text class="text-sm text-gray-500">
          图床需要登录后上传和管理您的图片；生成的图片外链（/i/...）支持公开免登录访问。
        </text>
        <wd-button type="primary" @click="toLogin">
          去登录
        </wd-button>
      </view>
    </ot-panel>

    <template v-else>
      <!-- 上传区 -->
      <ot-panel title="上传图片">
        <template #extra>
          <text class="text-xs text-gray-400">
            单张上限 {{ formatBytes(MAX_SIZE) }}
          </text>
        </template>

        <view class="flex flex-col gap-3">
          <!-- #ifdef H5 -->
          <view
            class="flex flex-col cursor-pointer items-center justify-center gap-2 border-2 rounded-xl border-dashed p-6 text-center transition-colors"
            :class="dragging ? 'border-pink-500 bg-pink-50/60' : 'border-gray-300 bg-gray-50/70 hover:border-pink-400'"
            @click="pickH5Files"
            @dragover.prevent="dragging = true"
            @dragleave.prevent="dragging = false"
            @drop.prevent="onDrop"
          >
            <view class="i-carbon-cloud-upload text-3xl text-pink-500" />
            <text class="text-sm text-gray-700 font-medium">
              点击选择、拖拽图片到此处，或直接 Ctrl+V 粘贴截图
            </text>
            <text class="text-xs text-gray-400">
              支持 JPG / PNG / WebP / GIF / AVIF，同图自动秒传去重
            </text>
          </view>
          <!-- #endif -->

          <!-- #ifndef H5 -->
          <wd-button type="primary" block :loading="uploading" @click="pickMpImages">
            选择图片上传
          </wd-button>
          <!-- #endif -->

          <!-- 预处理与有效期设置 -->
          <view class="flex flex-wrap items-center justify-between gap-3 rounded-lg bg-gray-50 p-3">
            <view class="flex items-center gap-2">
              <text class="text-xs text-gray-600">
                自动压缩
              </text>
              <wd-switch v-model="autoCompress" size="20px" />
            </view>

            <!-- #ifdef H5 -->
            <view class="flex items-center gap-2">
              <text class="text-xs text-gray-600">
                转 WebP
              </text>
              <wd-switch v-model="autoWebp" size="20px" />
            </view>
            <!-- #endif -->

            <view class="flex items-center gap-2">
              <text class="text-xs text-gray-600">
                有效期
              </text>
              <ot-segmented v-model="ttl" :options="TTL_OPTIONS" size="small" />
            </view>
          </view>

          <!-- 最近上传进度 -->
          <view v-if="tasks.length" class="flex flex-col gap-1.5">
            <view
              v-for="t in tasks.slice(0, 4)"
              :key="t.id"
              class="flex items-center justify-between gap-2 rounded-lg bg-gray-50 px-3 py-2 text-xs"
            >
              <text class="flex-1 truncate text-gray-700">
                {{ t.name }}
              </text>
              <text v-if="t.status === 'uploading'" class="text-pink-500">
                {{ Math.round(t.progress * 100) }}%
              </text>
              <text v-else-if="t.status === 'done'" class="text-emerald-600">
                {{ t.result?.deduplicated ? '秒传复用' : '已上传' }}
              </text>
              <text v-else-if="t.status === 'error'" class="text-red-500">
                {{ t.error }}
              </text>
              <text v-else class="text-gray-400">
                等待中
              </text>
            </view>
          </view>
        </view>
      </ot-panel>

      <!-- 最新上传结果卡片 -->
      <ot-panel v-if="latestResult" title="外链结果">
        <template #extra>
          <ot-segmented v-model="linkFormat" :options="LINK_FORMATS" size="small" />
        </template>

        <view class="flex flex-col gap-3">
          <view class="flex items-center gap-3">
            <image
              :src="imageUrl(latestResult.urlPath)"
              mode="aspectFill"
              class="h-16 w-16 shrink-0 rounded-lg bg-gray-100"
              @click="preview(latestResult)"
            />
            <view class="min-w-0 flex-1 flex-col gap-1">
              <text class="block truncate text-sm text-gray-800 font-medium">
                {{ latestResult.name }}
              </text>
              <text class="block text-xs text-gray-400">
                {{ latestResult.ext.toUpperCase() }} · {{ formatBytes(latestResult.size) }}
                <template v-if="latestResult.width">
                  · {{ latestResult.width }}×{{ latestResult.height }}
                </template>
              </text>
            </view>
            <wd-button size="small" type="primary" @click="copyAs(latestResult)">
              复制链接
            </wd-button>
          </view>

          <view class="break-all rounded-lg bg-gray-100 px-3 py-2 text-xs text-gray-700 font-mono">
            {{ formatImageLink(imageUrl(latestResult.urlPath), latestResult.name, linkFormat) }}
          </view>
        </view>
      </ot-panel>

      <!-- 我的图库 -->
      <ot-panel title="我的图库">
        <template #extra>
          <text class="text-xs text-gray-400">
            {{ usedCount }}/{{ maxCount > 0 ? maxCount : '不限' }} 张 · {{ formatBytes(usedBytes) }}/{{ maxBytes > 0 ? formatBytes(maxBytes) : '不限' }}<text v-if="maxBytes > 0"> ({{ usagePercent }}%)</text>
          </text>
        </template>

        <view class="flex flex-col gap-3">
          <view class="flex items-center gap-2">
            <wd-input
              v-model="keyword"
              placeholder="搜索图片名称..."
              clearable
              class="flex-1"
              @confirm="loadGallery"
              @clear="loadGallery"
            />
            <wd-button size="small" :loading="loadingGallery" @click="loadGallery">
              刷新
            </wd-button>
          </view>

          <view class="flex items-center justify-between gap-2">
            <text class="text-xs text-gray-500">
              默认复制格式
            </text>
            <ot-segmented v-model="linkFormat" :options="LINK_FORMATS" size="small" />
          </view>

          <view v-if="!gallery.length && !loadingGallery" class="py-8 text-center text-xs text-gray-400">
            暂无图片，上传一张试试吧
          </view>

          <view class="grid grid-cols-3 gap-2 sm:grid-cols-4 sm:gap-3">
            <view
              v-for="item in gallery"
              :key="item.code"
              class="flex flex-col overflow-hidden border border-gray-200 rounded-xl bg-white"
            >
              <view class="relative aspect-square w-full bg-gray-100" @click="preview(item)">
                <image :src="imageUrl(item.urlPath)" mode="aspectFill" class="h-full w-full" lazy-load />
                <view class="absolute bottom-1.5 right-1.5 rounded bg-black/60 px-1.5 py-0.5 text-[10px] text-white">
                  {{ item.ext.toUpperCase() }}
                </view>
              </view>

              <view class="flex flex-col gap-1.5 p-2.5">
                <text class="truncate text-xs text-gray-800 font-medium">
                  {{ item.name }}
                </text>
                <text class="text-[11px] text-gray-400">
                  {{ formatBytes(item.size) }} · {{ item.views }} 次访问
                </text>
                <text class="text-[11px] text-gray-400">
                  {{ item.expiresAt ? `至 ${formatTime(item.expiresAt)}` : '永久有效' }}
                </text>
                <view class="mt-1 flex items-center justify-between gap-1">
                  <wd-button size="small" type="primary" @click="copyAs(item)">
                    复制
                  </wd-button>
                  <view class="flex items-center gap-1">
                    <view class="cursor-pointer rounded p-1 text-gray-500 hover:bg-gray-100" @click="renameItem(item)">
                      <view class="i-carbon-edit text-sm" />
                    </view>
                    <view class="cursor-pointer rounded p-1 text-red-500 hover:bg-red-50" @click="removeItem(item)">
                      <view class="i-carbon-trash-can text-sm" />
                    </view>
                  </view>
                </view>
              </view>
            </view>
          </view>
        </view>
      </ot-panel>
    </template>
  </ot-tool-layout>
</template>
