<script lang="ts" setup>
import type { EventCategory, EventSummary, EventTimeseries } from '../types'

const props = defineProps<{
  categories: EventCategory[]
  selectedCategoryIds: number[]
  summary: EventSummary | null
  timeseries: EventTimeseries | null
}>()

const emit = defineEmits<{
  (e: 'selectRecord', id: number): void
  (e: 'loadTimeseries', categoryId: number, fieldKey: string): void
}>()

const numericCategories = computed(() =>
  props.categories.filter(c => c.fieldsSchema.some(f => f.type === 'number' || f.type === 'rating')),
)

const chartCatId = ref<number>(0)
const chartFieldKey = ref('')

watch(
  [numericCategories, () => props.selectedCategoryIds],
  () => {
    const preferred = props.selectedCategoryIds.length === 1
      ? numericCategories.value.find(c => c.id === props.selectedCategoryIds[0])
      : numericCategories.value[0]
    if (preferred && (!chartCatId.value || !numericCategories.value.some(c => c.id === chartCatId.value))) {
      chartCatId.value = preferred.id
    }
  },
  { immediate: true },
)

const activeChartCat = computed(() => props.categories.find(c => c.id === chartCatId.value))
const numericFields = computed(() =>
  (activeChartCat.value?.fieldsSchema || []).filter(f => f.type === 'number' || f.type === 'rating'),
)

watch(
  numericFields,
  (fields) => {
    if (fields.length > 0 && !fields.some(f => f.key === chartFieldKey.value)) {
      chartFieldKey.value = fields[0].key
    }
  },
  { immediate: true },
)

watch(
  [chartCatId, chartFieldKey],
  ([cid, fkey]) => {
    if (cid && fkey)
      emit('loadTimeseries', cid, fkey)
  },
  { immediate: true },
)

const catMap = computed(() => new Map(props.categories.map(c => [c.id, c])))

const countDelta = computed(() =>
  props.summary ? props.summary.totalCount - props.summary.prevTotalCount : 0,
)
const daysDelta = computed(() =>
  props.summary ? props.summary.totalDays - props.summary.prevTotalDays : 0,
)

const maxPointVal = computed(() => {
  const pts = props.timeseries?.points || []
  if (pts.length === 0)
    return 1
  return Math.max(...pts.map(p => Math.abs(p.value)), 1)
})

function metricLabel(fieldKey: string) {
  for (const cat of props.categories) {
    const f = cat.fieldsSchema.find(x => x.key === fieldKey)
    if (f)
      return f.label
  }
  return fieldKey
}
</script>

<template>
  <view class="space-y-4">
    <!-- KPI Cards -->
    <view class="grid grid-cols-1 gap-3 sm:grid-cols-3">
      <view class="border-base border rounded-xl bg-card p-3.5">
        <view class="flex items-center justify-between text-12px text-muted">
          <text>累计事件总数</text>
          <view class="i-carbon-hashtag text-15px text-primary" />
        </view>
        <view class="mt-2 flex items-baseline gap-1.5">
          <text class="text-22px text-main font-700">{{ summary?.totalCount ?? 0 }}</text>
          <text class="text-12px text-muted">条</text>
        </view>
        <text class="mt-1 block text-11px text-muted">
          较上一周期 {{ countDelta >= 0 ? `+${countDelta}` : countDelta }} 条
        </text>
      </view>

      <view class="border-base border rounded-xl bg-card p-3.5">
        <view class="flex items-center justify-between text-12px text-muted">
          <text>区间事件累计天数</text>
          <view class="i-carbon-calendar text-15px text-emerald-500" />
        </view>
        <view class="mt-2 flex items-baseline gap-1.5">
          <text class="text-22px text-main font-700">{{ summary?.totalDays ?? 0 }}</text>
          <text class="text-12px text-muted">天</text>
        </view>
        <text class="mt-1 block text-11px text-muted">
          较上一周期 {{ daysDelta >= 0 ? `+${daysDelta}` : daysDelta }} 天
        </text>
      </view>

      <view class="border-base border rounded-xl bg-card p-3.5">
        <view class="flex items-center justify-between text-12px text-muted">
          <text>单次区间平均持续</text>
          <view class="i-carbon-chart-bar text-15px text-amber-500" />
        </view>
        <view class="mt-2 flex items-baseline gap-1.5">
          <text class="text-22px text-main font-700">{{ summary?.avgDays ?? 0 }}</text>
          <text class="text-12px text-muted">天 / 次</text>
        </view>
        <text class="mt-1 block text-11px text-muted">
          覆盖 {{ summary?.byCategory.length ?? 0 }} 个记录项目
        </text>
      </view>
    </view>

    <!-- Metric Trend Bar Chart (Cross-platform) -->
    <view class="border-base border rounded-xl bg-card p-3.5 sm:p-4">
      <view class="mb-3 flex flex-wrap items-center justify-between gap-2">
        <view>
          <text class="block text-13px text-main font-600">数值指标时间趋势</text>
          <text class="text-11px text-muted">选择记录项目与数值/评分字段，观察变化趋势</text>
        </view>
        <view v-if="numericCategories.length > 0" class="flex items-center gap-2">
          <picker
            mode="selector"
            :range="numericCategories.map(c => c.name)"
            :value="Math.max(0, numericCategories.findIndex(c => c.id === chartCatId))"
            @change="(e: any) => {
              const cat = numericCategories[Number(e.detail?.value ?? 0)]
              if (cat) chartCatId = cat.id
            }"
          >
            <view class="border-base bg-page flex items-center gap-1 border rounded-lg px-2.5 py-1 text-12px text-main">
              <text>{{ activeChartCat?.name || '选择项目' }}</text>
              <view class="i-carbon-chevron-down text-12px text-muted" />
            </view>
          </picker>

          <picker
            v-if="numericFields.length > 0"
            mode="selector"
            :range="numericFields.map(f => f.label)"
            :value="Math.max(0, numericFields.findIndex(f => f.key === chartFieldKey))"
            @change="(e: any) => {
              const f = numericFields[Number(e.detail?.value ?? 0)]
              if (f) chartFieldKey = f.key
            }"
          >
            <view class="border-base bg-page flex items-center gap-1 border rounded-lg px-2.5 py-1 text-12px text-main">
              <text>{{ numericFields.find(f => f.key === chartFieldKey)?.label || '选择指标' }}</text>
              <view class="i-carbon-chevron-down text-12px text-muted" />
            </view>
          </picker>
        </view>
      </view>

      <view v-if="timeseries && timeseries.points.length > 0" class="space-y-3">
        <scroll-view scroll-x class="w-full whitespace-nowrap">
          <view class="border-base min-h-160px inline-flex items-end gap-2.5 border-b px-2 pb-2 pt-4">
            <view
              v-for="pt in timeseries.points"
              :key="pt.recordId"
              class="w-44px flex shrink-0 flex-col cursor-pointer items-center justify-end gap-1"
              @click="emit('selectRecord', pt.recordId)"
            >
              <text class="text-10px text-main font-500">
                {{ pt.value }}{{ timeseries.unit }}
              </text>
              <view
                class="w-22px rounded-t transition-all"
                :style="{
                  height: `${Math.max(8, Math.round((Math.abs(pt.value) / maxPointVal) * 96))}px`,
                  backgroundColor: activeChartCat?.color || '#3b82f6',
                }"
              />
              <text class="text-10px text-muted">{{ pt.date.slice(5) }}</text>
            </view>
          </view>
        </scroll-view>

        <view v-if="timeseries.overlays.length > 0" class="border-base border-t pt-2.5">
          <text class="mb-1.5 block text-11px text-muted">同期其他事件参照（点击查看）：</text>
          <view class="flex flex-wrap gap-1.5">
            <view
              v-for="ov in timeseries.overlays.slice(0, 12)"
              :key="ov.id"
              class="border-base bg-page inline-flex cursor-pointer items-center gap-1 border rounded-md px-2 py-0.5 text-11px text-main"
              @click="emit('selectRecord', ov.id)"
            >
              <view
                class="h-2 w-2 rounded-full"
                :style="{ backgroundColor: catMap.get(ov.categoryId)?.color || '#3b82f6' }"
              />
              <text>{{ ov.title }}</text>
              <text class="text-muted">({{ ov.startDate }})</text>
            </view>
          </view>
        </view>
      </view>
      <view v-else class="py-10 text-center text-12px text-muted">
        当前选择的指标在时间范围内暂无数值数据
      </view>
    </view>

    <!-- Category Distribution & Metrics Aggregation -->
    <view class="grid grid-cols-1 gap-4 lg:grid-cols-2">
      <view class="border-base border rounded-xl bg-card p-3.5 sm:p-4">
        <text class="mb-3 block text-13px text-main font-600">各记录项目分布</text>
        <view v-if="summary && summary.byCategory.length > 0" class="space-y-2.5">
          <view v-for="item in summary.byCategory" :key="item.categoryId" class="space-y-1">
            <view class="flex justify-between gap-2 text-12px">
              <text class="min-w-0 truncate text-main font-500">{{ catMap.get(item.categoryId)?.name || '未知项目' }}</text>
              <text class="shrink-0 text-muted">
                {{ item.count }} 条 ({{ summary.totalCount ? Math.round((item.count / summary.totalCount) * 100) : 0 }}%)
                {{ item.totalDays > 0 ? ` · ${item.totalDays}天` : '' }}
              </text>
            </view>
            <view class="bg-page h-2 w-full overflow-hidden rounded-full">
              <view
                class="h-full rounded-full"
                :style="{
                  width: `${summary.totalCount ? Math.round((item.count / summary.totalCount) * 100) : 0}%`,
                  backgroundColor: catMap.get(item.categoryId)?.color || '#3b82f6',
                }"
              />
            </view>
          </view>
        </view>
        <view v-else class="py-6 text-center text-12px text-muted">
          暂无数据
        </view>
      </view>

      <view class="border-base border rounded-xl bg-card p-3.5 sm:p-4">
        <text class="mb-3 block text-13px text-main font-600">数值指标汇总统计</text>
        <view v-if="summary && summary.metrics.length > 0" class="space-y-2">
          <view
            v-for="m in summary.metrics"
            :key="m.fieldKey"
            class="border-base/60 flex items-center justify-between gap-3 border-b pb-2 text-12px"
          >
            <view class="min-w-0 flex-1">
              <text class="text-main font-500">{{ metricLabel(m.fieldKey) }}</text>
              <text v-if="m.unit" class="ml-1 text-11px text-muted">({{ m.unit }})</text>
              <text class="block text-11px text-muted">
                {{ m.count }} 次 · 范围 {{ m.min }} ~ {{ m.max }}
              </text>
            </view>
            <view class="shrink-0 text-right">
              <text class="block text-main font-600">总 {{ Number(m.sum.toFixed(2)) }}</text>
              <text class="text-11px text-primary">均值 {{ m.avg }}</text>
            </view>
          </view>
        </view>
        <view v-else class="py-6 text-center text-12px text-muted">
          暂无数值型指标记录
        </view>
      </view>
    </view>
  </view>
</template>
