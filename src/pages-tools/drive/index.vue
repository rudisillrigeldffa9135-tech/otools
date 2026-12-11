<script lang="ts" setup>
import type { IDriveBreadcrumb, IDriveNode, IDriveQuota, IHfVersionItem } from '@/api/drive'
import type { PreviewKind } from './utils'
import dayjs from 'dayjs'
import {
  copyDriveNodes,
  createDriveFolder,
  DRIVE_DIRECT_LIMIT,
  driveUploadUrlMp,
  emptyDriveTrash,
  getDriveLinks,
  listDriveNodes,
  listHfFileVersions,
  moveDriveNodes,
  previewDriveText,
  purgeDriveNodes,
  renameDriveNode,
  restoreDriveNodes,
  restoreHfFileVersion,
  trashDriveNodes,
  uploadDriveFileH5,
} from '@/api/drive'
import { absoluteApiUrl, authHeader } from '@/api/files'
import { confirmDelete, toast } from '@/utils/common'
import { triggerDownloadH5 } from '@/utils/download'
import DrivePreview from './components/drive-preview.vue'
import DriveShareModal from './components/drive-share-modal.vue'
import DriveWebdav from './components/drive-webdav.vue'
import { fileIconOf, formatBytes, previewKindOf } from './utils'

definePage({
  style: { navigationBarTitleText: '轻网盘' },
})

type SortKey = 'name' | 'size' | 'time'
type ViewMode = 'list' | 'grid'

interface UploadTask {
  id: string
  name: string
  size: number
  progress: number
  status: 'uploading' | 'done' | 'error'
  error?: string
  controller?: AbortController
}

const currentFolderId = ref(0)
const trashedMode = ref(false)
const keyword = ref('')
const viewMode = ref<ViewMode>('list')
const sortBy = ref<SortKey>('name')
const sortAsc = ref(true)
const loading = ref(false)

const rawItems = ref<IDriveNode[]>([])
const breadcrumbs = ref<IDriveBreadcrumb[]>([])
const quota = ref<IDriveQuota>({ used: 0, total: 5 * 1024 * 1024 * 1024, count: 0 })
const availableProviders = ref<Array<'r2' | 'hf' | 'tg'>>(['r2'])
const uploadProvider = ref<'' | 'r2' | 'hf' | 'tg'>('')
const selectedIds = reactive(new Set<number>())
const hfHistoryOpen = ref(false)
const hfHistoryLoading = ref(false)
const hfHistoryNode = ref<IDriveNode | null>(null)
const hfVersions = ref<IHfVersionItem[]>([])

async function openHfHistory(node: IDriveNode) {
  hfHistoryNode.value = node
  hfVersions.value = []
  hfHistoryOpen.value = true
  hfHistoryLoading.value = true
  try {
    const res = await listHfFileVersions(node.id)
    hfVersions.value = res.versions
  }
  finally {
    hfHistoryLoading.value = false
  }
}

async function restoreHfVersion(commitId: string) {
  if (!hfHistoryNode.value)
    return
  hfHistoryLoading.value = true
  try {
    await restoreHfFileVersion(hfHistoryNode.value.id, commitId)
    toast('已回滚到选定版本', 'success')
    hfHistoryOpen.value = false
    load()
  }
  finally {
    hfHistoryLoading.value = false
  }
}
const dragging = ref(false)
const uploads = ref<UploadTask[]>([])

const currentFolderName = computed(() =>
  breadcrumbs.value.length ? breadcrumbs.value[breadcrumbs.value.length - 1].name : '根目录',
)

const quotaPercent = computed(() =>
  quota.value.total > 0 ? Math.min(100, Math.round((quota.value.used / quota.value.total) * 100)) : 0,
)

const items = computed(() => {
  const arr = [...rawItems.value]
  arr.sort((a, b) => {
    if (a.isDir !== b.isDir)
      return a.isDir ? -1 : 1
    let cmp = 0
    if (sortBy.value === 'size')
      cmp = a.size - b.size
    else if (sortBy.value === 'time')
      cmp = a.updatedAt - b.updatedAt
    else
      cmp = a.name.localeCompare(b.name, 'zh')
    return sortAsc.value ? cmp : -cmp
  })
  return arr
})

async function load() {
  loading.value = true
  try {
    const res = await listDriveNodes({
      parentId: trashedMode.value || keyword.value.trim() ? 0 : currentFolderId.value,
      trashed: trashedMode.value,
      q: trashedMode.value ? '' : keyword.value.trim(),
    })
    rawItems.value = res.items
    breadcrumbs.value = res.breadcrumbs
    quota.value = res.quota
    if (res.storage?.availableProviders?.length)
      availableProviders.value = res.storage.availableProviders
    selectedIds.clear()
  }
  finally {
    loading.value = false
  }
}

onLoad(() => {
  load()
})

let searchTimer: ReturnType<typeof setTimeout> | null = null
watch(keyword, () => {
  if (searchTimer)
    clearTimeout(searchTimer)
  searchTimer = setTimeout(() => load(), 250)
})

function openFolder(id: number) {
  trashedMode.value = false
  keyword.value = ''
  currentFolderId.value = id
  load()
}

function toggleTrashMode() {
  trashedMode.value = !trashedMode.value
  keyword.value = ''
  load()
}

function toggleSelect(id: number) {
  if (selectedIds.has(id))
    selectedIds.delete(id)
  else
    selectedIds.add(id)
}

function toggleSelectAll() {
  if (selectedIds.size === items.value.length)
    selectedIds.clear()
  else
    items.value.forEach(i => selectedIds.add(i.id))
}

function setSort(key: SortKey) {
  if (sortBy.value === key) {
    sortAsc.value = !sortAsc.value
  }
  else {
    sortBy.value = key
    sortAsc.value = key === 'name'
  }
}

/* ---------------- 新建文件夹 / 重命名 ---------------- */

const showNamePopup = ref(false)
const nameMode = ref<'create' | 'rename'>('create')
const nameInput = ref('')
const renamingNode = ref<IDriveNode | null>(null)
const savingName = ref(false)

function openNewFolder() {
  nameMode.value = 'create'
  nameInput.value = ''
  renamingNode.value = null
  showNamePopup.value = true
}

function openRename(node: IDriveNode) {
  nameMode.value = 'rename'
  nameInput.value = node.name
  renamingNode.value = node
  showNamePopup.value = true
}

async function submitName() {
  const name = nameInput.value.trim()
  if (!name)
    return toast('请输入名称')
  savingName.value = true
  try {
    if (nameMode.value === 'create')
      await createDriveFolder(currentFolderId.value, name)
    else if (renamingNode.value)
      await renameDriveNode(renamingNode.value.id, name)
    showNamePopup.value = false
    toast(nameMode.value === 'create' ? '已创建' : '已重命名', 'success')
    load()
  }
  finally {
    savingName.value = false
  }
}

/* ---------------- 移动 / 复制目标目录选择 ---------------- */

const showPicker = ref(false)
const pickerAction = ref<'move' | 'copy'>('move')
const pickerIds = ref<number[]>([])
const pickerDirId = ref(0)
const pickerCrumbs = ref<IDriveBreadcrumb[]>([])
const pickerFolders = ref<IDriveNode[]>([])
const pickerBusy = ref(false)

async function loadPickerDir(dirId: number) {
  const res = await listDriveNodes({ parentId: dirId })
  pickerDirId.value = dirId
  pickerCrumbs.value = res.breadcrumbs
  pickerFolders.value = res.items.filter(i => i.isDir && !pickerIds.value.includes(i.id))
}

function openPicker(action: 'move' | 'copy', ids: number[]) {
  if (!ids.length)
    return
  pickerAction.value = action
  pickerIds.value = ids
  showPicker.value = true
  loadPickerDir(0)
}

async function confirmPicker() {
  pickerBusy.value = true
  try {
    if (pickerAction.value === 'move')
      await moveDriveNodes(pickerIds.value, pickerDirId.value)
    else
      await copyDriveNodes(pickerIds.value, pickerDirId.value)
    showPicker.value = false
    toast(pickerAction.value === 'move' ? '已移动' : '已复制', 'success')
    load()
  }
  finally {
    pickerBusy.value = false
  }
}

/* ---------------- 删除 / 回收站 ---------------- */

async function trashSelected(ids: number[]) {
  if (!ids.length)
    return
  await trashDriveNodes(ids)
  toast('已移入回收站', 'success')
  load()
}

async function restoreSelected(ids: number[]) {
  if (!ids.length)
    return
  await restoreDriveNodes(ids)
  toast('已还原', 'success')
  load()
}

function purgeSelected(ids: number[]) {
  if (!ids.length)
    return
  confirmDelete('彻底删除', `彻底删除选中的 ${ids.length} 项？删除后无法恢复。`, async () => {
    await purgeDriveNodes(ids)
    toast('已彻底删除', 'success')
    load()
  })
}

function handleEmptyTrash() {
  if (!items.value.length)
    return
  confirmDelete('清空回收站', '确定清空回收站？所有文件将被永久删除。', async () => {
    await emptyDriveTrash()
    toast('回收站已清空', 'success')
    load()
  }, '清空')
}

/* ---------------- 上传（H5 分片/秒传 + 小程序） ---------------- */

async function enqueueFilesH5(files: FileList | File[]) {
  const arr = Array.from(files)
  if (!arr.length)
    return
  const tasks = arr.map((f) => {
    const controller = new AbortController()
    const task = reactive<UploadTask>({
      id: `${Date.now()}-${Math.random()}`,
      name: f.name,
      size: f.size,
      progress: 0,
      status: 'uploading',
      controller,
    })
    uploads.value.unshift(task)
    return { file: f, task }
  })

  let nextIdx = 0
  const CONCURRENCY = Math.min(3, tasks.length)
  const worker = async () => {
    while (nextIdx < tasks.length) {
      const { file: f, task } = tasks[nextIdx++]
      try {
        await uploadDriveFileH5(
          f,
          currentFolderId.value,
          (pct) => { task.progress = pct },
          task.controller?.signal,
          uploadProvider.value || undefined,
        )
        task.status = 'done'
        task.progress = 100
        load()
      }
      catch (e: any) {
        task.status = 'error'
        task.error = e?.message || '上传失败'
      }
    }
  }
  await Promise.all(Array.from({ length: CONCURRENCY }, () => worker()))
}

function cancelUpload(task: UploadTask) {
  task.controller?.abort()
}

function clearFinishedUploads() {
  uploads.value = uploads.value.filter(u => u.status === 'uploading')
}

function pickAndUpload() {
  // #ifdef H5
  const input = document.createElement('input')
  input.type = 'file'
  input.multiple = true
  input.onchange = () => {
    if (input.files?.length)
      enqueueFilesH5(input.files)
  }
  input.click()
  // #endif
  // #ifndef H5
  // #ifdef MP-WEIXIN
  uni.chooseMessageFile({
    count: 9,
    type: 'all',
    success: async ({ tempFiles }) => {
      for (const f of tempFiles) {
        if (f.size > DRIVE_DIRECT_LIMIT) {
          toast(`小程序单文件上限 ${formatBytes(DRIVE_DIRECT_LIMIT)}，大文件请使用网页版或 WebDAV`)
          continue
        }
        await uploadMpFile(f.path, f.name)
      }
      load()
    },
  })
  // #endif
  // #ifndef MP-WEIXIN
  uni.chooseImage({
    count: 9,
    success: async ({ tempFilePaths }) => {
      const paths = Array.isArray(tempFilePaths) ? tempFilePaths : [tempFilePaths]
      for (const p of paths)
        await uploadMpFile(p, p.split('/').pop() || 'file')
      load()
    },
  })
  // #endif
  // #endif
}

// #ifndef H5
function uploadMpFile(filePath: string, name: string) {
  return new Promise<void>((resolve) => {
    uni.uploadFile({
      url: driveUploadUrlMp(currentFolderId.value),
      filePath,
      name: 'file',
      header: authHeader(),
      formData: { name },
      success: (res) => {
        try {
          const data = JSON.parse(res.data || '{}')
          if (data.code && data.code !== 200)
            toast(data.message || '上传失败')
        }
        catch {}
        resolve()
      },
      fail: () => {
        toast(`上传 ${name} 失败`)
        resolve()
      },
    })
  })
}
// #endif

function onDrop(e: DragEvent) {
  dragging.value = false
  const files = e.dataTransfer?.files
  if (files?.length)
    enqueueFilesH5(files)
}

/* ---------------- 预览与下载 ---------------- */

const thumbErrors = ref<Set<number>>(new Set())
function markThumbError(id: number) {
  const next = new Set(thumbErrors.value)
  next.add(id)
  thumbErrors.value = next
}

const previewOpen = ref(false)
const previewNodeId = ref<number>(0)
const previewState = reactive({
  name: '',
  size: 0,
  kind: 'none' as PreviewKind,
  previewUrl: '',
  downloadUrl: '',
  textContent: '',
  loading: false,
})

const previewableItems = computed(() =>
  items.value.filter(n => !n.isDir && previewKindOf(n.name, n.mime) !== 'none'),
)
const previewIndex = computed(() => previewableItems.value.findIndex(n => n.id === previewNodeId.value))
const hasPrevPreview = computed(() => previewIndex.value > 0)
const hasNextPreview = computed(() => previewIndex.value >= 0 && previewIndex.value < previewableItems.value.length - 1)

function stepPreview(delta: number) {
  const next = previewableItems.value[previewIndex.value + delta]
  if (next)
    openNode(next)
}

async function openNode(node: IDriveNode) {
  if (trashedMode.value)
    return
  if (node.isDir)
    return openFolder(node.id)

  const kind = previewKindOf(node.name, node.mime)
  previewNodeId.value = node.id
  previewState.name = node.name
  previewState.size = node.size
  previewState.kind = kind
  previewState.previewUrl = node.previewPath ? absoluteApiUrl(node.previewPath) : ''
  previewState.downloadUrl = node.downloadPath ? absoluteApiUrl(node.downloadPath) : ''
  previewState.textContent = ''
  previewState.loading = !previewState.previewUrl || kind === 'text'
  previewOpen.value = true

  try {
    if (!previewState.previewUrl || !previewState.downloadUrl) {
      const links = await getDriveLinks(node.id)
      previewState.downloadUrl = absoluteApiUrl(links.downloadPath)
      previewState.previewUrl = absoluteApiUrl(links.previewPath)
    }
    if (kind === 'text') {
      try {
        const res = await previewDriveText(node.id)
        previewState.textContent = res.text
      }
      catch {
        previewState.kind = 'none'
      }
    }
  }
  finally {
    previewState.loading = false
  }
}

async function downloadNode(node: IDriveNode) {
  if (node.isDir)
    return
  // 优先使用列表预签名的下载链接，同步触发以保留 Safari 用户手势
  const path = node.downloadPath || (await getDriveLinks(node.id)).downloadPath
  const url = absoluteApiUrl(path)
  // #ifdef H5
  triggerDownloadH5(url, node.name)
  // #endif
  // #ifndef H5
  uni.setClipboardData({ data: url })
  // #endif
}

/* ---------------- 分享与 WebDAV 弹窗 ---------------- */

const shareOpen = ref(false)
const shareTarget = ref<IDriveNode | null>(null)
const shareTargets = ref<IDriveNode[]>([])
const webdavOpen = ref(false)

function openShare(node: IDriveNode | null) {
  shareTargets.value = []
  shareTarget.value = node
  shareOpen.value = true
}

function openBatchShare() {
  const list = items.value.filter(i => selectedIds.has(i.id))
  if (!list.length)
    return
  shareTarget.value = null
  shareTargets.value = list
  shareOpen.value = true
}

async function batchDownload() {
  const list = items.value.filter(i => selectedIds.has(i.id) && !i.isDir)
  if (!list.length)
    return toast('请选择至少一个文件（不支持直接批量下载文件夹）')
  let idx = 0
  const CONCURRENCY = Math.min(3, list.length)
  const worker = async () => {
    while (idx < list.length) {
      const node = list[idx++]
      await downloadNode(node).catch(() => {})
    }
  }
  await Promise.all(Array.from({ length: CONCURRENCY }, () => worker()))
}

function openNodeActions(node: IDriveNode) {
  if (trashedMode.value) {
    uni.showActionSheet({
      itemList: ['还原', '彻底删除'],
      success: ({ tapIndex }) => {
        if (tapIndex === 0)
          restoreSelected([node.id])
        else if (tapIndex === 1)
          purgeSelected([node.id])
      },
    })
    return
  }

  const actions: Array<{ label: string, run: () => void }> = []
  if (!node.isDir && previewKindOf(node.name, node.mime) !== 'none')
    actions.push({ label: '预览', run: () => openNode(node) })
  if (!node.isDir)
    actions.push({ label: '下载', run: () => downloadNode(node) })
  if (!node.isDir && node.storageProvider === 'hf')
    actions.push({ label: 'HF 历史版本', run: () => openHfHistory(node) })
  actions.push({ label: '分享', run: () => openShare(node) })
  actions.push({ label: '重命名', run: () => openRename(node) })
  actions.push({ label: '移动到…', run: () => openPicker('move', [node.id]) })
  actions.push({ label: '删除', run: () => trashSelected([node.id]) })

  uni.showActionSheet({
    itemList: actions.map(a => a.label),
    success: ({ tapIndex }) => {
      actions[tapIndex]?.run()
    },
  })
}
</script>

<template>
  <ot-tool-layout>
    <!-- 顶部配额与快捷工具栏 -->
    <ot-panel>
      <view class="flex flex-wrap items-center justify-between gap-2 sm:gap-3">
        <view class="min-w-180px flex-1">
          <view class="flex items-center justify-between text-11px sm:text-12px">
            <text class="text-main font-600">存储空间</text>
            <text class="ot-mono text-muted">
              {{ formatBytes(quota.used) }} / {{ quota.total > 0 ? formatBytes(quota.total) : '不限' }}（{{ quota.count }}）
            </text>
          </view>
          <view class="mt-1 h-5px overflow-hidden rounded-full bg-[var(--ot-fill)] sm:mt-1.5 sm:h-6px">
            <view
              class="h-full rounded-full transition-all"
              :style="{ width: `${quota.total > 0 ? quotaPercent : 0}%`, background: quotaPercent > 90 ? '#ef4444' : 'var(--wot-color-theme)' }"
            />
          </view>
        </view>
        <view class="flex flex-wrap items-center gap-1.5 sm:gap-2">
          <wd-button size="small" type="info" plain @click="webdavOpen = true">
            WebDAV
          </wd-button>
          <wd-button size="small" type="info" plain @click="openShare(null)">
            分享
          </wd-button>
          <wd-button
            size="small" :type="trashedMode ? 'warning' : 'info'" :plain="!trashedMode"
            @click="toggleTrashMode"
          >
            {{ trashedMode ? '返回' : '回收站' }}
          </wd-button>
        </view>
      </view>
    </ot-panel>

    <!-- 主工作区 -->
    <view
      class="ot-drive" :class="{ 'is-dragging': dragging }"
      @dragover.prevent="dragging = true"
      @dragleave.prevent="dragging = false"
      @drop.prevent="onDrop"
    >
      <ot-panel>
        <!-- 操作栏 -->
        <view class="flex flex-wrap items-center gap-2">
          <template v-if="!trashedMode">
            <wd-button size="small" @click="pickAndUpload">
              上传文件
            </wd-button>
            <wd-button size="small" type="info" plain @click="openNewFolder">
              新建文件夹
            </wd-button>
            <view v-if="availableProviders.length > 1" class="flex items-center gap-1 rounded-8px bg-[var(--ot-fill)] p-0.5 text-11px">
              <text
                class="cursor-pointer rounded-6px px-2 py-1"
                :class="!uploadProvider ? 'bg-[var(--ot-surface)] text-main font-600 shadow-xs' : 'text-muted'"
                @click="uploadProvider = ''"
              >
                自动
              </text>
              <text
                v-for="p in availableProviders"
                :key="p"
                class="cursor-pointer rounded-6px px-2 py-1 uppercase"
                :class="uploadProvider === p ? 'bg-[var(--ot-surface)] text-main font-600 shadow-xs' : 'text-muted'"
                @click="uploadProvider = p"
              >
                {{ p }}
              </text>
            </view>
          </template>
          <template v-else>
            <wd-button size="small" type="error" plain :disabled="!items.length" @click="handleEmptyTrash">
              清空回收站
            </wd-button>
          </template>

          <view class="min-w-120px flex-1">
            <input
              v-model="keyword" class="ot-input h-30px text-12px sm:h-34px sm:text-13px"
              placeholder="搜索文件名…" :maxlength="100"
            >
          </view>

          <view class="flex items-center gap-0.5 rounded-8px bg-[var(--ot-fill)] p-0.5 text-11px sm:gap-1 sm:p-1 sm:text-12px">
            <text class="ot-drive__sort" :class="{ 'is-on': sortBy === 'name' }" @click="setSort('name')">名称</text>
            <text class="ot-drive__sort" :class="{ 'is-on': sortBy === 'size' }" @click="setSort('size')">大小</text>
            <text class="ot-drive__sort" :class="{ 'is-on': sortBy === 'time' }" @click="setSort('time')">时间</text>
          </view>

          <view
            class="cursor-pointer rounded-8px bg-[var(--ot-fill)] p-1.5 text-15px text-main sm:p-2 sm:text-16px"
            :class="viewMode === 'list' ? 'i-carbon-grid' : 'i-carbon-list'"
            title="切换视图"
            @click="viewMode = viewMode === 'list' ? 'grid' : 'list'"
          />
        </view>

        <!-- 面包屑导航 -->
        <view v-if="!trashedMode && !keyword.trim()" class="mt-2 flex flex-wrap items-center gap-1 text-12px sm:mt-3 sm:text-13px">
          <text
            class="cursor-pointer text-[var(--wot-color-theme)] font-500"
            @click="openFolder(0)"
          >
            全部文件
          </text>
          <template v-for="c in breadcrumbs" :key="c.id">
            <text class="text-muted">/</text>
            <text
              class="max-w-140px cursor-pointer truncate text-main hover:text-[var(--wot-color-theme)]"
              @click="openFolder(c.id)"
            >
              {{ c.name }}
            </text>
          </template>
        </view>
        <view v-else-if="trashedMode" class="mt-3 text-12px text-muted">
          回收站中的文件将在 30 天后自动彻底清理。
        </view>

        <!-- 批量选择操作栏 -->
        <view v-if="selectedIds.size" class="mt-3 flex flex-wrap items-center gap-2 rounded-10px bg-[var(--ot-fill)] px-3 py-2 text-12px">
          <text class="text-main font-500">已选 {{ selectedIds.size }} 项</text>
          <text class="cursor-pointer text-[var(--wot-color-theme)]" @click="toggleSelectAll">
            {{ selectedIds.size === items.length ? '取消全选' : '全选' }}
          </text>
          <view class="flex-1" />
          <template v-if="!trashedMode">
            <wd-button size="small" type="info" plain @click="batchDownload">
              批量下载
            </wd-button>
            <wd-button size="small" type="info" plain @click="openBatchShare">
              批量分享
            </wd-button>
            <wd-button size="small" type="info" plain @click="openPicker('move', [...selectedIds])">
              移动
            </wd-button>
            <wd-button size="small" type="info" plain @click="openPicker('copy', [...selectedIds])">
              复制
            </wd-button>
            <wd-button size="small" type="error" plain @click="trashSelected([...selectedIds])">
              删除
            </wd-button>
          </template>
          <template v-else>
            <wd-button size="small" type="success" plain @click="restoreSelected([...selectedIds])">
              还原
            </wd-button>
            <wd-button size="small" type="error" plain @click="purgeSelected([...selectedIds])">
              彻底删除
            </wd-button>
          </template>
        </view>

        <!-- 文件列表 / 网格 -->
        <view v-if="loading && !items.length" class="py-14 text-center text-13px text-muted">
          加载中…
        </view>
        <view v-else-if="!items.length" class="py-14 text-center">
          <view class="i-carbon-folder-open mx-auto text-44px text-muted" />
          <view class="mt-2 text-14px text-main">
            {{ trashedMode ? '回收站为空' : keyword.trim() ? '没有匹配的文件' : '当前目录为空' }}
          </view>
          <view v-if="!trashedMode && !keyword.trim()" class="mt-1 text-12px text-muted">
            点击「上传文件」或直接将文件拖拽到此区域即可上传
          </view>
        </view>

        <!-- 列表视图 -->
        <view v-else-if="viewMode === 'list'" class="mt-2 sm:mt-3 divide-y divide-[var(--ot-border)]">
          <view
            v-for="node in items" :key="node.id"
            class="ot-drive__row" :class="{ 'is-selected': selectedIds.has(node.id) }"
          >
            <view
              class="ot-drive__check" :class="{ 'is-checked': selectedIds.has(node.id) }"
              @click.stop="toggleSelect(node.id)"
            >
              <view v-if="selectedIds.has(node.id)" class="i-carbon-checkmark text-11px text-white sm:text-12px" />
            </view>

            <view
              v-if="!node.isDir && previewKindOf(node.name, node.mime) === 'image' && node.previewPath && !thumbErrors.has(node.id)"
              class="h-28px w-28px shrink-0 cursor-pointer overflow-hidden rounded-6px bg-[var(--ot-fill)] sm:h-36px sm:w-36px sm:rounded-8px"
              @click="openNode(node)"
            >
              <!-- #ifdef H5 -->
              <img
                :src="absoluteApiUrl(node.previewPath)"
                :alt="node.name"
                loading="lazy"
                class="h-full w-full object-cover"
                @error="markThumbError(node.id)"
              >
              <!-- #endif -->
              <!-- #ifndef H5 -->
              <image :src="absoluteApiUrl(node.previewPath)" mode="aspectFill" class="h-full w-full" @error="markThumbError(node.id)" />
              <!-- #endif -->
            </view>
            <view
              v-else
              class="shrink-0 text-18px sm:text-22px" :class="fileIconOf(node.isDir, node.name, node.mime).icon"
              :style="{ color: fileIconOf(node.isDir, node.name, node.mime).color }"
              @click="openNode(node)"
            />

            <view class="min-w-0 flex-1 cursor-pointer" @click="openNode(node)">
              <view class="truncate text-13px text-main font-500 sm:text-14px">
                {{ node.name }}
              </view>
              <view class="mt-0.5 flex items-center gap-1 text-10px text-muted sm:gap-1.5 sm:text-11px">
                <text class="truncate">{{ node.isDir ? '目录' : formatBytes(node.size) }} · {{ dayjs(node.updatedAt * 1000).format('MM-DD HH:mm') }}</text>
                <text
                  v-if="!node.isDir && node.storageProvider"
                  class="shrink-0 rounded bg-[var(--ot-fill)] px-1 py-0.2 text-[9px] font-600 uppercase sm:text-[10px]"
                >
                  {{ node.storageProvider }}
                </text>
              </view>
            </view>

            <!-- 手机竖屏紧凑操作：下载 + 更多菜单 -->
            <view class="flex shrink-0 items-center gap-0.5 sm:hidden">
              <view v-if="!trashedMode && !node.isDir" class="i-carbon-download ot-drive__act" title="下载" @click="downloadNode(node)" />
              <view class="i-carbon-overflow-menu-vertical ot-drive__act" title="更多操作" @click="openNodeActions(node)" />
            </view>

            <!-- 桌面端完整内联操作 -->
            <view class="hidden shrink-0 items-center gap-1 sm:flex">
              <template v-if="!trashedMode">
                <view
                  v-if="!node.isDir && previewKindOf(node.name, node.mime) !== 'none'"
                  class="i-carbon-view ot-drive__act"
                  title="预览"
                  @click="openNode(node)"
                />
                <view v-if="!node.isDir" class="i-carbon-download ot-drive__act" title="下载" @click="downloadNode(node)" />
                <view
                  v-if="!node.isDir && node.storageProvider === 'hf'"
                  class="i-carbon-recently-viewed ot-drive__act"
                  title="HF 历史版本"
                  @click="openHfHistory(node)"
                />
                <view class="i-carbon-share ot-drive__act" title="分享" @click="openShare(node)" />
                <view class="i-carbon-edit ot-drive__act" title="重命名" @click="openRename(node)" />
                <view class="i-carbon-folder-move-to ot-drive__act" title="移动" @click="openPicker('move', [node.id])" />
                <view class="i-carbon-trash-can ot-drive__act hover:text-red-500" title="删除" @click="trashSelected([node.id])" />
              </template>
              <template v-else>
                <view class="i-carbon-reset ot-drive__act text-emerald-500" title="还原" @click="restoreSelected([node.id])" />
                <view class="i-carbon-trash-can ot-drive__act text-red-500" title="彻底删除" @click="purgeSelected([node.id])" />
              </template>
            </view>
          </view>
        </view>

        <!-- 网格视图 -->
        <view v-else class="grid grid-cols-3 mt-2 gap-2 lg:grid-cols-5 sm:mt-3 sm:gap-3">
          <view
            v-for="node in items" :key="node.id"
            class="ot-drive__card" :class="{ 'is-selected': selectedIds.has(node.id) }"
            @click="openNode(node)"
          >
            <view
              class="ot-drive__check is-card" :class="{ 'is-checked': selectedIds.has(node.id) }"
              @click.stop="toggleSelect(node.id)"
            >
              <view v-if="selectedIds.has(node.id)" class="i-carbon-checkmark text-11px text-white sm:text-12px" />
            </view>
            <view
              v-if="!node.isDir && previewKindOf(node.name, node.mime) === 'image' && node.previewPath && !thumbErrors.has(node.id)"
              class="mb-1.5 h-56px w-full overflow-hidden rounded-6px bg-[var(--ot-fill)] sm:mb-2 sm:h-84px sm:rounded-8px"
            >
              <!-- #ifdef H5 -->
              <img
                :src="absoluteApiUrl(node.previewPath)"
                :alt="node.name"
                loading="lazy"
                class="h-full w-full object-cover"
                @error="markThumbError(node.id)"
              >
              <!-- #endif -->
              <!-- #ifndef H5 -->
              <image :src="absoluteApiUrl(node.previewPath)" mode="aspectFill" class="h-full w-full" @error="markThumbError(node.id)" />
              <!-- #endif -->
            </view>
            <view
              v-else
              class="mx-auto my-1 text-28px sm:my-2 sm:text-38px" :class="fileIconOf(node.isDir, node.name, node.mime).icon"
              :style="{ color: fileIconOf(node.isDir, node.name, node.mime).color }"
            />
            <view class="truncate text-center text-11px text-main font-500 sm:text-13px">
              {{ node.name }}
            </view>
            <view class="mt-0.5 text-center text-11px text-muted">
              {{ node.isDir ? '文件夹' : formatBytes(node.size) }}
            </view>
          </view>
        </view>
      </ot-panel>
    </view>

    <!-- 上传队列 -->
    <ot-panel v-if="uploads.length" title="上传任务">
      <template #extra>
        <text class="cursor-pointer text-12px text-muted" @click="clearFinishedUploads">清除已完成</text>
      </template>
      <view v-for="u in uploads" :key="u.id" class="border-b border-[var(--ot-border)] py-2 last:border-none">
        <view class="flex items-center justify-between gap-2 text-13px">
          <text class="min-w-0 flex-1 truncate text-main">{{ u.name }}</text>
          <text class="shrink-0 text-12px text-muted">{{ formatBytes(u.size) }}</text>
          <text
            class="shrink-0 text-12px"
            :class="u.status === 'done' ? 'text-emerald-500' : u.status === 'error' ? 'text-red-500' : 'text-[var(--wot-color-theme)]'"
          >
            {{ u.status === 'done' ? '完成' : u.status === 'error' ? '失败' : `${u.progress}%` }}
          </text>
          <text v-if="u.status === 'uploading'" class="shrink-0 cursor-pointer text-12px text-red-500" @click="cancelUpload(u)">
            取消
          </text>
        </view>
        <view class="mt-1 h-4px overflow-hidden rounded-full bg-[var(--ot-fill)]">
          <view
            class="h-full transition-all"
            :style="{ width: `${u.progress}%`, background: u.status === 'error' ? '#ef4444' : 'var(--wot-color-theme)' }"
          />
        </view>
        <view v-if="u.status === 'error' && u.error" class="mt-1 break-all text-11px text-red-500 leading-relaxed">
          {{ u.error }}
        </view>
      </view>
    </ot-panel>

    <!-- 新建文件夹 / 重命名弹窗 -->
    <wd-popup
      v-model="showNamePopup" position="center" :z-index="1000" closable
      custom-style="width: 90vw; max-width: 380px; border-radius: 16px;"
    >
      <view class="bg-[var(--ot-card)] p-5 text-[var(--ot-text)]">
        <view class="text-16px font-600">
          {{ nameMode === 'create' ? '新建文件夹' : '重命名' }}
        </view>
        <input
          v-model="nameInput" class="ot-input mt-3" :placeholder="nameMode === 'create' ? '文件夹名称' : '新名称'"
          :maxlength="200" confirm-type="done" @confirm="submitName"
        >
        <view class="mt-4 flex justify-end gap-2">
          <wd-button size="small" type="info" plain @click="showNamePopup = false">
            取消
          </wd-button>
          <wd-button size="small" :loading="savingName" @click="submitName">
            确定
          </wd-button>
        </view>
      </view>
    </wd-popup>

    <!-- 移动 / 复制目标目录选择弹窗 -->
    <wd-popup
      v-model="showPicker" position="center" :z-index="1000" closable
      custom-style="width: 92vw; max-width: 440px; border-radius: 16px;"
    >
      <view class="bg-[var(--ot-card)] p-5 text-[var(--ot-text)]">
        <view class="text-16px font-600">
          {{ pickerAction === 'move' ? '移动到' : '复制到' }}
        </view>
        <view class="mt-2 flex flex-wrap items-center gap-1 text-12px">
          <text class="cursor-pointer text-[var(--wot-color-theme)]" @click="loadPickerDir(0)">根目录</text>
          <template v-for="c in pickerCrumbs" :key="c.id">
            <text class="text-muted">/</text>
            <text class="cursor-pointer text-main" @click="loadPickerDir(c.id)">{{ c.name }}</text>
          </template>
        </view>
        <scroll-view scroll-y class="mt-3 max-h-220px border border-[var(--ot-border)] rounded-10px p-2">
          <view v-if="!pickerFolders.length" class="py-6 text-center text-12px text-muted">
            无子文件夹
          </view>
          <view
            v-for="f in pickerFolders" :key="f.id"
            class="flex cursor-pointer items-center gap-2 rounded-8px px-2.5 py-2 hover:bg-[var(--ot-fill)]"
            @click="loadPickerDir(f.id)"
          >
            <view class="i-carbon-folder text-18px text-amber-500" />
            <text class="min-w-0 flex-1 truncate text-13px">{{ f.name }}</text>
            <view class="i-carbon-chevron-right text-14px text-muted" />
          </view>
        </scroll-view>
        <view class="mt-4 flex justify-end gap-2">
          <wd-button size="small" type="info" plain @click="showPicker = false">
            取消
          </wd-button>
          <wd-button size="small" :loading="pickerBusy" @click="confirmPicker">
            {{ pickerAction === 'move' ? '移动到此处' : '复制到此处' }}
          </wd-button>
        </view>
      </view>
    </wd-popup>

    <drive-preview
      v-model="previewOpen"
      :name="previewState.name"
      :size="previewState.size"
      :kind="previewState.kind"
      :preview-url="previewState.previewUrl"
      :download-url="previewState.downloadUrl"
      :text-content="previewState.textContent"
      :loading="previewState.loading"
      :has-prev="hasPrevPreview"
      :has-next="hasNextPreview"
      @prev="stepPreview(-1)"
      @next="stepPreview(1)"
    />

    <drive-share-modal v-model="shareOpen" :target="shareTarget" :targets="shareTargets" />

    <drive-webdav
      v-model="webdavOpen"
      :current-folder-id="currentFolderId"
      :current-folder-name="currentFolderName"
    />

    <!-- HF 历史版本弹窗 -->
    <wd-popup v-model="hfHistoryOpen" position="center" custom-style="width: 90%; max-width: 520px; border-radius: 16px; padding: 16px;">
      <view class="flex flex-col gap-3">
        <view class="flex items-center justify-between">
          <text class="text-15px text-main font-600">
            HF 历史版本 · {{ hfHistoryNode?.name }}
          </text>
          <view class="i-carbon-close cursor-pointer text-18px text-muted" @click="hfHistoryOpen = false" />
        </view>
        <view v-if="hfHistoryLoading" class="py-6 text-center text-12px text-muted">
          加载提交历史中…
        </view>
        <view v-else-if="!hfVersions.length" class="py-6 text-center text-12px text-muted">
          暂无历史版本记录
        </view>
        <view v-else class="max-h-320px flex flex-col gap-2 overflow-y-auto">
          <view
            v-for="v in hfVersions"
            :key="v.id"
            class="flex items-center justify-between gap-2 border border-[var(--ot-border)] rounded-10px p-2.5"
          >
            <view class="min-w-0 flex-1">
              <view class="truncate text-12px text-main font-500">
                {{ v.title }}
              </view>
              <view class="text-11px text-muted font-mono">
                {{ v.id.slice(0, 8) }} · {{ v.date ? dayjs(v.date).format('YYYY-MM-DD HH:mm') : '' }}
              </view>
            </view>
            <wd-button size="small" plain @click="restoreHfVersion(v.id)">
              回滚此版
            </wd-button>
          </view>
        </view>
      </view>
    </wd-popup>
  </ot-tool-layout>
</template>

<style lang="scss" scoped>
.ot-drive.is-dragging {
  outline: 2px dashed var(--wot-color-theme);
  border-radius: 16px;
}

.ot-drive__sort {
  padding: 4px 10px;
  border-radius: 6px;
  color: var(--ot-text-2);
  cursor: pointer;

  &.is-on {
    background: var(--ot-card);
    color: var(--ot-text);
    font-weight: 600;
  }
}

.ot-drive__row {
  display: flex;
  align-items: center;
  gap: 8px;
  padding: 6px 4px;
  border-radius: 8px;
  transition: background-color 0.15s;

  @media (min-width: 640px) {
    gap: 10px;
    padding: 10px 6px;
  }

  &:hover,
  &.is-selected {
    background: var(--ot-fill);
  }
}

.ot-drive__card {
  position: relative;
  padding: 8px 6px;
  border-radius: 10px;
  border: 1px solid var(--ot-border);
  background: var(--ot-card);
  cursor: pointer;

  @media (min-width: 640px) {
    padding: 14px 10px;
    border-radius: 12px;
  }

  &.is-selected {
    border-color: var(--wot-color-theme);
    background: var(--ot-fill);
  }
}

.ot-drive__check {
  width: 18px;
  height: 18px;
  flex-shrink: 0;
  border-radius: 5px;
  border: 1.5px solid var(--ot-border);
  display: flex;
  align-items: center;
  justify-content: center;
  cursor: pointer;

  &.is-checked {
    background: var(--wot-color-theme);
    border-color: var(--wot-color-theme);
  }

  &.is-card {
    position: absolute;
    top: 8px;
    left: 8px;
  }
}

.ot-drive__act {
  padding: 6px;
  font-size: 16px;
  color: var(--ot-text-3);
  cursor: pointer;
  border-radius: 6px;

  &:hover {
    background: var(--ot-card);
    color: var(--ot-text);
  }
}
</style>
