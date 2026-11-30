<script lang="ts" setup>
import type { EventCategory, EventRecord, EventSummary, EventTimeseries } from './types'
import {
  deleteEventCategory,
  exportEventsData,
  getEventsOverview,
  getEventsSummary,
  getEventsTimeseries,
  importEventsData,
  seedEventPresets,
} from '@/api/events'
import { copyText, toast } from '@/utils/common'
import { userKey } from '@/utils/user-storage'
import { filterEventRecords, resolveDateBounds } from './calc'
import EventAnalytics from './components/event-analytics.vue'
import EventCalendar from './components/event-calendar.vue'
import EventCategoryModal from './components/event-category-modal.vue'
import EventDetailDrawer from './components/event-detail-drawer.vue'
import EventList from './components/event-list.vue'
import EventRecordModal from './components/event-record-modal.vue'
import EventTimeline from './components/event-timeline.vue'

definePage({
  style: { navigationBarTitleText: '事件记录分析' },
})

function getWinWidth() {
  // #ifdef H5
  return window.innerWidth
  // #endif
  // #ifndef H5
  try {
    return uni.getWindowInfo().windowWidth
  }
  catch {
    return 375
  }
  // #endif
}

const wide = ref(getWinWidth() >= 900)
// #ifdef H5
function onResize() {
  wide.value = window.innerWidth >= 900
}
onMounted(() => window.addEventListener('resize', onResize))
onUnmounted(() => window.removeEventListener('resize', onResize))
// #endif

const CACHE_KEY = 'ot-events-cache'

const categories = ref<EventCategory[]>([])
const records = ref<EventRecord[]>([])
const summary = ref<EventSummary | null>(null)
const timeseries = ref<EventTimeseries | null>(null)
const loading = ref(false)

const activeView = ref<'timeline' | 'calendar' | 'analytics' | 'list'>('timeline')
const datePreset = ref<'30d' | '90d' | '1y' | 'all'>('1y')
const selectedCategoryIds = ref<number[]>([])
const keyword = ref('')
const selectedTag = ref<string | null>(null)

const showCatModal = ref(false)
const editingCategory = ref<EventCategory | null>(null)
const showRecordModal = ref(false)
const editingRecord = ref<EventRecord | null>(null)
const detailRecordId = ref<number | null>(null)

const VIEW_TABS = [
  { id: 'timeline' as const, label: '时间轴', icon: 'i-carbon-time' },
  { id: 'calendar' as const, label: '日历热力', icon: 'i-carbon-calendar-heat-map' },
  { id: 'analytics' as const, label: '数据分析', icon: 'i-carbon-chart-line' },
  { id: 'list' as const, label: '列表表格', icon: 'i-carbon-list' },
]

const DATE_PRESETS = [
  { id: '30d' as const, label: '近30天' },
  { id: '90d' as const, label: '近90天' },
  { id: '1y' as const, label: '近1年' },
  { id: 'all' as const, label: '全部' },
]

const catMap = computed(() => new Map(categories.value.map(c => [c.id, c])))
const dateBounds = computed(() => resolveDateBounds(datePreset.value))

const filteredRecords = computed(() =>
  filterEventRecords(records.value, {
    selectedCategoryIds: selectedCategoryIds.value,
    from: dateBounds.value.from,
    to: dateBounds.value.to,
    keyword: keyword.value,
    selectedTag: selectedTag.value,
    categoryMap: catMap.value,
  }),
)

const allTags = computed(() => {
  const counts = new Map<string, number>()
  for (const r of records.value) {
    for (const t of r.tags) {
      counts.set(t, (counts.get(t) || 0) + 1)
    }
  }
  return Array.from(counts.entries()).sort((a, b) => b[1] - a[1]).slice(0, 12)
})

async function loadAll() {
  loading.value = true
  try {
    const res = await getEventsOverview()
    categories.value = res.categories
    records.value = res.records
    try {
      uni.setStorageSync(userKey(CACHE_KEY), JSON.stringify(res))
    }
    catch {}
    await loadSummary()
  }
  catch (e: any) {
    toast(e?.message || '加载失败')
  }
  finally {
    loading.value = false
  }
}

async function loadSummary() {
  try {
    summary.value = await getEventsSummary({
      from: dateBounds.value.from,
      to: dateBounds.value.to,
      categoryIds: selectedCategoryIds.value,
    })
  }
  catch {}
}

async function loadTimeseries(categoryId: number, fieldKey: string) {
  try {
    timeseries.value = await getEventsTimeseries({
      categoryId,
      fieldKey,
      from: dateBounds.value.from,
      to: dateBounds.value.to,
    })
  }
  catch {}
}

watch([datePreset, selectedCategoryIds], () => {
  loadSummary()
})

onMounted(() => {
  try {
    const cached = uni.getStorageSync(userKey(CACHE_KEY))
    if (cached) {
      const parsed = JSON.parse(cached)
      if (Array.isArray(parsed.categories))
        categories.value = parsed.categories
      if (Array.isArray(parsed.records))
        records.value = parsed.records
    }
  }
  catch {}
  loadAll()
})

function toggleCategoryFilter(id: number) {
  if (selectedCategoryIds.value.includes(id)) {
    selectedCategoryIds.value = selectedCategoryIds.value.filter(x => x !== id)
  }
  else {
    selectedCategoryIds.value = [...selectedCategoryIds.value, id]
  }
}

async function handleSeedPresets() {
  try {
    const res = await seedEventPresets()
    toast(res.created.length > 0 ? `已导入 ${res.created.length} 个预设项目` : '预设项目已存在')
    await loadAll()
  }
  catch (e: any) {
    toast(e?.message || '导入失败')
  }
}

function openNewCategory() {
  editingCategory.value = null
  showCatModal.value = true
}

function openEditCategory(cat: EventCategory) {
  editingCategory.value = cat
  showCatModal.value = true
}

function handleDeleteCategory(cat: EventCategory) {
  uni.showModal({
    title: '删除记录项目',
    content: `确定删除「${cat.name}」及其所有事件记录吗？`,
    success: async (res) => {
      if (!res.confirm)
        return
      await deleteEventCategory(cat.id)
      selectedCategoryIds.value = selectedCategoryIds.value.filter(id => id !== cat.id)
      toast('已删除')
      await loadAll()
    },
  })
}

function openNewRecord() {
  editingRecord.value = null
  showRecordModal.value = true
}

function openEditRecord(rec: EventRecord) {
  editingRecord.value = rec
  showRecordModal.value = true
}

async function handleExport() {
  try {
    const data = await exportEventsData()
    const json = JSON.stringify(data, null, 2)
    // #ifdef H5
    const blob = new Blob([json], { type: 'application/json' })
    const url = URL.createObjectURL(blob)
    const a = document.createElement('a')
    a.href = url
    a.download = `otools-events-${data.exportedAt}.json`
    a.click()
    URL.revokeObjectURL(url)
    // #endif
    // #ifndef H5
    copyText(json)
    // #endif
  }
  catch (e: any) {
    toast(e?.message || '导出失败')
  }
}

function handleImportPrompt() {
  // #ifdef H5
  const input = document.createElement('input')
  input.type = 'file'
  input.accept = '.json,application/json'
  input.onchange = async () => {
    const file = input.files?.[0]
    if (!file)
      return
    try {
      const parsed = JSON.parse(await file.text())
      const res = await importEventsData(parsed)
      toast(`导入成功：${res.importedCats} 个项目，${res.importedRecs} 条记录`)
      await loadAll()
    }
    catch (e: any) {
      toast(e?.message || '导入失败')
    }
  }
  input.click()
  // #endif
  // #ifndef H5
  toast('请在 H5 端使用 JSON 文件导入')
  // #endif
}
</script>

<template>
  <ot-tool-layout :max-width="1200">
    <view class="flex flex-col gap-4" :class="wide ? 'lg:flex-row' : ''">
      <!-- Left Sidebar (Desktop) -->
      <view v-if="wide" class="border-base w-240px shrink-0 self-start border rounded-xl bg-card p-3 space-y-3">
        <view class="flex items-center justify-between">
          <text class="text-12px text-muted font-600">记录项目</text>
          <view
            class="bg-page flex cursor-pointer items-center gap-1 rounded-md px-2 py-1 text-11px text-primary"
            @click="openNewCategory"
          >
            <view class="i-carbon-add text-13px" />
            <text>新建项目</text>
          </view>
        </view>

        <view class="space-y-1">
          <view
            class="flex cursor-pointer items-center justify-between rounded-lg px-2.5 py-2 text-12px"
            :class="selectedCategoryIds.length === 0 ? 'bg-primary/15 text-primary font-600' : 'text-main hover:bg-page'"
            @click="selectedCategoryIds = []"
          >
            <text>全部项目</text>
            <text class="text-11px text-muted">{{ records.length }}</text>
          </view>

          <view
            v-for="cat in categories"
            :key="cat.id"
            class="group flex cursor-pointer items-center justify-between rounded-lg px-2.5 py-2 text-12px"
            :class="selectedCategoryIds.includes(cat.id) ? 'bg-primary/15 text-primary font-600' : 'text-main hover:bg-page'"
            @click="toggleCategoryFilter(cat.id)"
          >
            <view class="min-w-0 flex items-center gap-2">
              <view :class="cat.icon" class="shrink-0 text-15px" :style="{ color: cat.color }" />
              <text class="truncate">{{ cat.name }}</text>
            </view>
            <view class="flex shrink-0 items-center gap-1">
              <text class="text-11px text-muted group-hover:hidden">
                {{ records.filter(r => r.categoryId === cat.id).length }}
              </text>
              <view
                class="i-carbon-settings hidden text-13px text-muted group-hover:inline-block hover:text-main"
                @click.stop="openEditCategory(cat)"
              />
              <view
                class="i-carbon-trash-can hidden text-13px text-muted group-hover:inline-block hover:text-red-500"
                @click.stop="handleDeleteCategory(cat)"
              />
            </view>
          </view>
        </view>

        <view
          v-if="categories.length < 4"
          class="flex cursor-pointer items-center justify-center gap-1.5 border border-primary/50 rounded-lg border-dashed bg-primary/5 py-2 text-12px text-primary"
          @click="handleSeedPresets"
        >
          <view class="i-carbon-magic-wand text-14px" />
          <text>导入预设模板</text>
        </view>

        <view v-if="allTags.length > 0" class="border-base border-t pt-3">
          <view class="mb-2 flex items-center justify-between text-11px text-muted">
            <text>常用标签</text>
            <text v-if="selectedTag" class="cursor-pointer text-primary" @click="selectedTag = null">清除</text>
          </view>
          <view class="flex flex-wrap gap-1.5">
            <text
              v-for="[tag, count] in allTags"
              :key="tag"
              class="cursor-pointer border rounded px-1.5 py-0.5 text-11px"
              :class="selectedTag === tag ? 'border-primary bg-primary text-white' : 'border-base bg-page text-muted'"
              @click="selectedTag = selectedTag === tag ? null : tag"
            >
              #{{ tag }} ({{ count }})
            </text>
          </view>
        </view>

        <view class="border-base flex gap-2 border-t pt-3">
          <view
            class="border-base bg-page flex flex-1 cursor-pointer items-center justify-center gap-1 border rounded-lg py-1.5 text-11px text-muted hover:text-main"
            @click="handleExport"
          >
            <view class="i-carbon-download text-13px" />
            <text>导出</text>
          </view>
          <view
            class="border-base bg-page flex flex-1 cursor-pointer items-center justify-center gap-1 border rounded-lg py-1.5 text-11px text-muted hover:text-main"
            @click="handleImportPrompt"
          >
            <view class="i-carbon-upload text-13px" />
            <text>导入</text>
          </view>
        </view>
      </view>

      <!-- Main Workspace -->
      <view class="min-w-0 flex-1 space-y-3">
        <!-- Toolbar -->
        <view class="flex flex-wrap items-center justify-between gap-2">
          <view class="border-base max-w-full flex flex-wrap items-center border rounded-xl bg-card p-1">
            <view
              v-for="tab in VIEW_TABS"
              :key="tab.id"
              class="flex shrink-0 cursor-pointer items-center gap-1.5 whitespace-nowrap rounded-lg px-2.5 py-1.5 text-12px"
              :class="activeView === tab.id ? 'bg-primary text-white font-600' : 'text-muted hover:text-main'"
              @click="activeView = tab.id"
            >
              <view :class="tab.icon" class="text-14px" />
              <text>{{ tab.label }}</text>
            </view>
          </view>

          <view class="max-w-full flex flex-1 flex-wrap items-center justify-end gap-2 sm:flex-initial">
            <view class="border-base flex shrink-0 border rounded-lg bg-card p-0.5 text-11px">
              <view
                v-for="dp in DATE_PRESETS"
                :key="dp.id"
                class="cursor-pointer whitespace-nowrap rounded-md px-2 py-1"
                :class="datePreset === dp.id ? 'bg-page text-main font-600' : 'text-muted'"
                @click="datePreset = dp.id"
              >
                {{ dp.label }}
              </view>
            </view>

            <view class="border-base min-w-120px flex flex-1 items-center gap-1.5 border rounded-lg bg-card px-2.5 py-1.5 sm:flex-initial">
              <view class="i-carbon-search shrink-0 text-14px text-muted" />
              <input
                v-model="keyword"
                class="min-w-0 w-full text-12px text-main sm:w-160px"
                placeholder="搜索标题、地点、字段..."
                placeholder-class="text-muted"
              >
            </view>

            <view
              class="flex shrink-0 cursor-pointer items-center gap-1 whitespace-nowrap rounded-lg bg-primary px-3 py-1.5 text-12px text-white font-500"
              :class="{ 'opacity-40': categories.length === 0 }"
              @click="categories.length > 0 && openNewRecord()"
            >
              <view class="i-carbon-add text-15px" />
              <text>新增记录</text>
            </view>
          </view>
        </view>

        <!-- Mobile Category Pills -->
        <scroll-view v-if="!wide" scroll-x class="w-full whitespace-nowrap">
          <view class="inline-flex items-center gap-1.5 pb-1">
            <view
              class="border-base cursor-pointer border rounded-lg bg-card px-2.5 py-1 text-12px text-primary"
              @click="openNewCategory"
            >
              + 项目
            </view>
            <view
              class="cursor-pointer rounded-lg px-2.5 py-1 text-12px"
              :class="selectedCategoryIds.length === 0 ? 'bg-primary text-white' : 'bg-card text-muted'"
              @click="selectedCategoryIds = []"
            >
              全部
            </view>
            <view
              v-for="cat in categories"
              :key="cat.id"
              class="cursor-pointer border rounded-lg px-2.5 py-1 text-12px"
              :class="selectedCategoryIds.includes(cat.id) ? 'border-primary bg-primary/15 text-primary' : 'border-base bg-card text-muted'"
              @click="toggleCategoryFilter(cat.id)"
            >
              {{ cat.name }}
            </view>
          </view>
        </scroll-view>

        <!-- Onboarding Empty State -->
        <view
          v-if="categories.length === 0 && !loading"
          class="border-base flex flex-col items-center justify-center gap-4 border rounded-xl border-dashed bg-card/50 p-8 text-center"
        >
          <view class="rounded-full bg-primary/15 p-4 text-primary">
            <view class="i-carbon-calendar-heat-map text-32px" />
          </view>
          <view class="max-w-420px space-y-1.5">
            <text class="block text-15px text-main font-600">开始使用事件记录与多视角分析</text>
            <text class="block text-12px text-muted">
              可一键导入预设模板（健康记录、住院记录、旅游记录、通用里程碑），或手动创建自定义记录项目与专属字段。
            </text>
          </view>
          <view class="flex flex-wrap justify-center gap-3">
            <view
              class="flex cursor-pointer items-center gap-1.5 rounded-lg bg-primary px-4 py-2 text-12px text-white font-500"
              @click="handleSeedPresets"
            >
              <view class="i-carbon-magic-wand text-15px" />
              <text>一键导入预设模板</text>
            </view>
            <view
              class="border-base flex cursor-pointer items-center gap-1.5 border rounded-lg bg-card px-4 py-2 text-12px text-main"
              @click="openNewCategory"
            >
              <view class="i-carbon-add text-15px" />
              <text>手动新建项目</text>
            </view>
          </view>
        </view>

        <!-- Perspective Views -->
        <template v-else>
          <EventTimeline
            v-if="activeView === 'timeline'"
            :categories="categories"
            :records="filteredRecords"
            @select="id => (detailRecordId = id)"
          />
          <EventCalendar
            v-else-if="activeView === 'calendar'"
            :categories="categories"
            :records="filteredRecords"
            @select="id => (detailRecordId = id)"
          />
          <EventAnalytics
            v-else-if="activeView === 'analytics'"
            :categories="categories"
            :selected-category-ids="selectedCategoryIds"
            :summary="summary"
            :timeseries="timeseries"
            @select-record="id => (detailRecordId = id)"
            @load-timeseries="loadTimeseries"
          />
          <EventList
            v-else-if="activeView === 'list'"
            :categories="categories"
            :records="filteredRecords"
            :selected-category-ids="selectedCategoryIds"
            @select="id => (detailRecordId = id)"
          />
        </template>
      </view>
    </view>

    <!-- Modals & Drawers -->
    <EventCategoryModal
      :visible="showCatModal"
      :editing-category="editingCategory"
      @close="showCatModal = false"
      @saved="loadAll"
    />

    <EventRecordModal
      :visible="showRecordModal"
      :categories="categories"
      :editing-record="editingRecord"
      :default-category-id="selectedCategoryIds[0]"
      @close="showRecordModal = false"
      @saved="loadAll"
    />

    <EventDetailDrawer
      :record-id="detailRecordId"
      :categories="categories"
      :records="records"
      @close="detailRecordId = null"
      @edit="openEditRecord"
      @select-record="id => (detailRecordId = id)"
      @changed="loadAll"
    />
  </ot-tool-layout>
</template>
