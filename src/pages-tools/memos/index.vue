<script lang="ts" setup>
import type { MemoAttachment, MemoFilter, MemoHeatmapDay, MemoItem, MemoTagStat, MemoVisibility } from './types'
import { createMemo, deleteMemo, exploreMemos, listMemos, updateMemo } from '@/api/memos'
import { toast } from '@/utils/common'
import MemoCard from './components/memo-card.vue'
import MemoEditor from './components/memo-editor.vue'
import MemoHeatmap from './components/memo-heatmap.vue'
import MemoShareModal from './components/memo-share-modal.vue'
import { buildTagTree } from './markdown'

definePage({
  style: { navigationBarTitleText: '随心记' },
})

const loading = ref(true)
const publishing = ref(false)
const mode = ref<'mine' | 'archived' | 'explore'>('mine')
const filter = ref<MemoFilter>('all')
const selectedTag = ref('')
const selectedDay = ref('')
const keyword = ref('')
const showMobileSidebar = ref(false)

const items = ref<MemoItem[]>([])
const tags = ref<MemoTagStat[]>([])
const heatmap = ref<MemoHeatmapDay[]>([])
const stats = ref({ totalActive: 0, totalDays: 0, totalTags: 0 })

const editorRef = ref<InstanceType<typeof MemoEditor> | null>(null)
const shareOpen = ref(false)
const sharingMemo = ref<MemoItem | null>(null)

const tagTree = computed(() => buildTagTree(tags.value))
const existingTagNames = computed(() => tags.value.map(t => t.tag))

async function load() {
  loading.value = true
  try {
    if (mode.value === 'explore') {
      const res = await exploreMemos(keyword.value.trim())
      items.value = res.items
    }
    else {
      const res = await listMemos({
        status: mode.value === 'archived' ? 'archived' : 'active',
        filter: filter.value,
        day: selectedDay.value,
        tag: selectedTag.value,
        q: keyword.value.trim(),
      })
      items.value = res.items
      tags.value = res.tags
      heatmap.value = res.heatmap
      stats.value = res.stats
    }
  }
  catch (e: any) {
    toast(e?.message || '加载失败')
  }
  finally {
    loading.value = false
  }
}

onMounted(() => {
  load()
})

watch([mode, filter, selectedTag, selectedDay], () => {
  load()
})

let searchTimer: ReturnType<typeof setTimeout> | null = null
function onSearchInput() {
  if (searchTimer)
    clearTimeout(searchTimer)
  searchTimer = setTimeout(() => {
    load()
  }, 300)
}

async function handleCreate(payload: { content: string, visibility: MemoVisibility, attachments: MemoAttachment[] }) {
  publishing.value = true
  try {
    await createMemo(payload)
    editorRef.value?.reset()
    toast('已发布', 'success')
    if (mode.value !== 'mine')
      mode.value = 'mine'
    else
      await load()
  }
  catch (e: any) {
    toast(e?.message || '发布失败')
  }
  finally {
    publishing.value = false
  }
}

async function handleUpdate(
  id: number,
  payload: { content?: string, visibility?: MemoVisibility, pinned?: boolean, status?: 'active' | 'archived', attachments?: MemoAttachment[] },
) {
  try {
    const updated = await updateMemo(id, payload)
    if (payload.status && ((mode.value === 'mine' && payload.status === 'archived') || (mode.value === 'archived' && payload.status === 'active'))) {
      items.value = items.value.filter(i => i.id !== id)
      toast(payload.status === 'archived' ? '已归档' : '已恢复到时间流', 'success')
      load()
      return
    }
    const idx = items.value.findIndex(i => i.id === id)
    if (idx !== -1)
      items.value[idx] = updated
    if (payload.content !== undefined || payload.pinned !== undefined)
      load()
  }
  catch (e: any) {
    toast(e?.message || '更新失败')
  }
}

function handleDelete(memo: MemoItem) {
  uni.showModal({
    title: '删除随心记',
    content: '确定删除这条随心记及其关联图片吗？',
    confirmText: '删除',
    confirmColor: '#ef4444',
    success: async (res) => {
      if (!res.confirm)
        return
      await deleteMemo(memo.id)
      items.value = items.value.filter(i => i.id !== memo.id)
      toast('已删除', 'success')
      load()
    },
  })
}

function handleShare(memo: MemoItem) {
  sharingMemo.value = memo
  shareOpen.value = true
}

function selectTag(tag: string) {
  selectedTag.value = selectedTag.value === tag ? '' : tag
  if (mode.value === 'explore')
    mode.value = 'mine'
}

function clearFilters() {
  selectedTag.value = ''
  selectedDay.value = ''
  filter.value = 'all'
  keyword.value = ''
  load()
}
</script>

<template>
  <ot-tool-layout :max-width="1040">
    <view class="box-border w-full overflow-x-hidden">
      <!-- 顶部视图切换 + 手机端热力图折叠开关 -->
      <view class="mb-3 flex flex-wrap items-center justify-between gap-2">
        <view class="box-border w-full flex rounded-12px bg-[var(--ot-fill)] p-1 sm:w-auto">
          <view
            v-for="m in ([
              { id: 'mine', label: `我的 (${stats.totalActive})` },
              { id: 'archived', label: '已归档' },
              { id: 'explore', label: '探索' },
            ] as const)"
            :key="m.id"
            class="flex-1 cursor-pointer truncate rounded-9px px-3 py-1.5 text-center text-12px transition sm:flex-none"
            :class="mode === m.id ? 'bg-[var(--ot-card)] text-main font-600 shadow-sm' : 'text-sub'"
            @click="mode = m.id"
          >
            {{ m.label }}
          </view>
        </view>

        <view class="flex items-center gap-2">
          <view
            class="cursor-pointer border border-[var(--ot-border)] rounded-10px bg-[var(--ot-card)] px-2.5 py-1 text-11px text-sub lg:hidden"
            @click="showMobileSidebar = !showMobileSidebar"
          >
            {{ showMobileSidebar ? '收起热力图/标签' : '热力图 / 标签' }}
          </view>
        </view>
      </view>

      <view class="grid grid-cols-1 gap-4 lg:grid-cols-[260px_minmax(0,1fr)]">
        <!-- 侧栏：统计 + 热力图 + 标签树（桌面常驻，手机端折叠） -->
        <view class="min-w-0 space-y-3" :class="showMobileSidebar ? 'block' : 'hidden lg:block'">
          <!-- 统计卡片 -->
          <view class="grid grid-cols-3 gap-2 border border-[var(--ot-border)] rounded-16px bg-[var(--ot-card)] p-3 text-center shadow-sm">
            <view>
              <view class="text-18px text-main font-700">
                {{ stats.totalActive }}
              </view>
              <view class="text-10px text-muted">
                随心记
              </view>
            </view>
            <view>
              <view class="text-18px text-emerald-600 font-700">
                {{ stats.totalDays }}
              </view>
              <view class="text-10px text-muted">
                活跃天数
              </view>
            </view>
            <view>
              <view class="text-18px text-sky-600 font-700">
                {{ stats.totalTags }}
              </view>
              <view class="text-10px text-muted">
                标签数
              </view>
            </view>
          </view>

          <!-- 12 周热力图 -->
          <view class="border border-[var(--ot-border)] rounded-16px bg-[var(--ot-card)] p-3.5 shadow-sm">
            <MemoHeatmap :heatmap="heatmap" :selected-day="selectedDay" @select="d => selectedDay = d" />
          </view>

          <!-- 多级标签树 -->
          <view class="border border-[var(--ot-border)] rounded-16px bg-[var(--ot-card)] p-3.5 shadow-sm">
            <view class="mb-2 flex items-center justify-between">
              <text class="text-12px text-main font-600">全部标签</text>
              <text v-if="selectedTag" class="cursor-pointer text-11px text-emerald-600" @click="selectedTag = ''">
                清除
              </text>
            </view>
            <view v-if="!tagTree.length" class="py-3 text-center text-11px text-muted">
              正文输入 #标签 自动生成分类
            </view>
            <view v-else class="space-y-1">
              <template v-for="node in tagTree" :key="node.fullTag">
                <view
                  class="flex cursor-pointer items-center justify-between rounded-8px px-2 py-1 text-12px transition"
                  :class="selectedTag === node.fullTag ? 'bg-emerald-500/15 text-emerald-700 font-600 dark:text-emerald-300' : 'text-sub hover:bg-[var(--ot-fill)]'"
                  @click="selectTag(node.fullTag)"
                >
                  <text class="truncate">#{{ node.name }}</text>
                  <text class="text-10px text-muted">{{ node.count }}</text>
                </view>
                <view
                  v-for="child in node.children"
                  :key="child.fullTag"
                  class="ml-3 flex cursor-pointer items-center justify-between rounded-8px px-2 py-0.5 text-11px transition"
                  :class="selectedTag === child.fullTag ? 'bg-emerald-500/15 text-emerald-700 font-600 dark:text-emerald-300' : 'text-muted hover:bg-[var(--ot-fill)]'"
                  @click="selectTag(child.fullTag)"
                >
                  <text class="truncate">└ #{{ child.name }}</text>
                  <text class="text-10px">{{ child.count }}</text>
                </view>
              </template>
            </view>
          </view>
        </view>

        <!-- 主列：发布器 + 检索筛选 + 时间流 -->
        <view class="min-w-0 space-y-3">
          <MemoEditor
            v-if="mode === 'mine'"
            ref="editorRef"
            :existing-tags="existingTagNames"
            :loading="publishing"
            @submit="handleCreate"
          />

          <!-- 搜索与快捷筛选 -->
          <view class="flex flex-wrap items-center gap-2">
            <input
              v-model="keyword"
              class="ot-input min-w-0 flex-1 !h-36px !text-12px"
              placeholder="搜索内容或 #标签…"
              @input="onSearchInput"
            >
            <view v-if="mode !== 'explore'" class="flex flex-wrap items-center gap-1">
              <view
                v-for="f in ([
                  { id: 'all', label: '全部' },
                  { id: 'pinned', label: '置顶' },
                  { id: 'media', label: '含图' },
                  { id: 'todo', label: '待办' },
                ] as const)"
                :key="f.id"
                class="cursor-pointer rounded-8px px-2.5 py-1 text-11px transition"
                :style="filter === f.id
                  ? { backgroundColor: '#059669', color: '#ffffff', fontWeight: '600' }
                  : { backgroundColor: 'var(--ot-fill)', color: 'var(--ot-text-2)' }"
                @click="filter = f.id"
              >
                {{ f.label }}
              </view>
            </view>
          </view>

          <!-- 当前筛选提示条 -->
          <view
            v-if="selectedTag || selectedDay || keyword || filter !== 'all'"
            class="flex flex-wrap items-center gap-1.5 text-11px text-sub"
          >
            <text>当前筛选：</text>
            <text v-if="selectedTag" class="rounded-full bg-emerald-500/12 px-2 py-0.5 text-emerald-700 dark:text-emerald-300">
              #{{ selectedTag }}
            </text>
            <text v-if="selectedDay" class="rounded-full bg-sky-500/12 px-2 py-0.5 text-sky-700 dark:text-sky-300">
              {{ selectedDay }}
            </text>
            <text class="cursor-pointer text-emerald-600 font-500" @click="clearFilters">
              重置
            </text>
          </view>

          <!-- 列表 -->
          <view v-if="loading" class="rounded-16px bg-[var(--ot-card)] py-10 text-center text-13px text-muted">
            加载中…
          </view>
          <view v-else-if="!items.length" class="border border-[var(--ot-border)] rounded-16px bg-[var(--ot-card)] py-12 text-center text-13px text-muted">
            {{ mode === 'explore' ? '暂无站内公开的随心记' : '还没有随心记，在上方写下第一条灵感吧' }}
          </view>
          <view v-else class="space-y-2.5">
            <MemoCard
              v-for="memo in items"
              :key="memo.id"
              :memo="memo"
              :existing-tags="existingTagNames"
              :readonly="mode === 'explore'"
              @tag-click="selectTag"
              @update="handleUpdate"
              @share="handleShare"
              @delete="handleDelete"
            />
          </view>
        </view>
      </view>

      <MemoShareModal v-model="shareOpen" :memo="sharingMemo" @changed="load" />
    </view>
  </ot-tool-layout>
</template>
