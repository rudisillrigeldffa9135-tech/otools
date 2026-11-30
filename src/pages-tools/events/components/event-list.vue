<script lang="ts" setup>
import type { ChecklistItem, EventCategory, EventFieldDefinition, EventRecord } from '../types'
import { calcDurationDays } from '../calc'

const props = defineProps<{
  categories: EventCategory[]
  records: EventRecord[]
  selectedCategoryIds: number[]
}>()

const emit = defineEmits<{
  (e: 'select', id: number): void
}>()

const layout = ref<'cards' | 'table'>('table')
const catMap = computed(() => new Map(props.categories.map(c => [c.id, c])))

const singleCat = computed(() =>
  props.selectedCategoryIds.length === 1 ? catMap.value.get(props.selectedCategoryIds[0]) : undefined,
)
const dynamicCols = computed(() =>
  singleCat.value ? singleCat.value.fieldsSchema.filter(f => f.showInTable !== false).slice(0, 4) : [],
)

function formatFieldValue(field: EventFieldDefinition, val: unknown): string {
  if (val === null || val === undefined || val === '')
    return '-'
  if (field.type === 'number')
    return `${val}${field.unit || ''}`
  if (field.type === 'boolean')
    return val ? '是' : '否'
  if (field.type === 'rating')
    return `${val}/${field.max || 5}`
  if (field.type === 'select') {
    const opt = (field.options || []).find(o => o.value === val)
    return opt?.label || String(val)
  }
  if (field.type === 'multi_select') {
    const vals = Array.isArray(val) ? (val as string[]) : []
    return vals.map(v => (field.options || []).find(o => o.value === v)?.label || v).join(', ') || '-'
  }
  if (field.type === 'checklist') {
    const items = Array.isArray(val) ? (val as ChecklistItem[]) : []
    return `${items.filter(i => i.done).length}/${items.length}`
  }
  return String(val)
}
</script>

<template>
  <view class="space-y-3">
    <view class="flex items-center justify-between">
      <text class="text-12px text-muted">
        共 <text class="text-main font-600">{{ records.length }}</text> 条记录
        {{ singleCat ? ` · 已展开「${singleCat.name}」专属字段` : '' }}
      </text>
      <view class="border-base flex border rounded-lg bg-card p-0.5 text-11px">
        <view
          class="cursor-pointer rounded-md px-2.5 py-1"
          :class="layout === 'table' ? 'bg-primary text-white font-600' : 'text-muted'"
          @click="layout = 'table'"
        >
          表格
        </view>
        <view
          class="cursor-pointer rounded-md px-2.5 py-1"
          :class="layout === 'cards' ? 'bg-primary text-white font-600' : 'text-muted'"
          @click="layout = 'cards'"
        >
          卡片
        </view>
      </view>
    </view>

    <view v-if="records.length === 0" class="border-base border rounded-xl border-dashed bg-card/50 py-12 text-center text-12px text-muted">
      暂无匹配的事件记录
    </view>

    <!-- Table View -->
    <scroll-view v-else-if="layout === 'table'" scroll-x class="border-base w-full border rounded-xl bg-card">
      <view class="min-w-full w-max">
        <view class="border-base bg-page/50 flex border-b px-3 py-2.5 text-11px text-muted font-600">
          <view v-if="!singleCat" class="w-24 shrink-0">
            项目
          </view>
          <view class="min-w-140px flex-1">
            标题
          </view>
          <view class="w-36 shrink-0">
            日期
          </view>
          <view class="w-16 shrink-0">
            持续
          </view>
          <view v-for="col in dynamicCols" :key="col.key" class="w-26 shrink-0 truncate pr-2">
            {{ col.label }}
          </view>
          <view class="w-32 shrink-0">
            地点 / 标签
          </view>
        </view>

        <view
          v-for="rec in records"
          :key="rec.id"
          class="border-base/60 hover:bg-page/40 flex cursor-pointer items-center border-b px-3 py-2.5 text-12px"
          @click="emit('select', rec.id)"
        >
          <view v-if="!singleCat" class="w-24 shrink-0 pr-2">
            <text
              class="inline-block truncate rounded px-1.5 py-0.5 text-10px font-500"
              :style="{
                backgroundColor: `${catMap.get(rec.categoryId)?.color || '#3b82f6'}20`,
                color: catMap.get(rec.categoryId)?.color || '#3b82f6',
              }"
            >
              {{ catMap.get(rec.categoryId)?.name || '-' }}
            </text>
          </view>
          <view class="min-w-140px flex-1 truncate pr-2 text-main font-500">
            {{ rec.title }}
          </view>
          <view class="w-36 shrink-0 text-11px text-muted">
            {{ rec.startDate }}{{ rec.endDate ? ` ~ ${rec.endDate}` : '' }}
          </view>
          <view class="w-16 shrink-0 text-11px text-muted">
            {{ calcDurationDays(rec.startDate, rec.endDate) ? `${calcDurationDays(rec.startDate, rec.endDate)}天` : '单点' }}
          </view>
          <view v-for="col in dynamicCols" :key="col.key" class="w-26 shrink-0 truncate pr-2 text-11px text-main">
            {{ formatFieldValue(col, rec.payload[col.key]) }}
          </view>
          <view class="w-32 flex shrink-0 flex-wrap gap-1">
            <text v-if="rec.location" class="text-11px text-muted">{{ rec.location }}</text>
            <text v-for="t in rec.tags.slice(0, 2)" :key="t" class="bg-page rounded px-1 py-0.5 text-10px text-muted">
              #{{ t }}
            </text>
          </view>
        </view>
      </view>
    </scroll-view>

    <!-- Cards View -->
    <view v-else class="grid grid-cols-1 gap-3 lg:grid-cols-3 md:grid-cols-2">
      <view
        v-for="rec in records"
        :key="rec.id"
        class="border-base flex flex-col cursor-pointer justify-between border rounded-xl bg-card p-3.5"
        @click="emit('select', rec.id)"
      >
        <view>
          <view class="mb-2 flex items-center justify-between gap-2">
            <text
              class="rounded px-2 py-0.5 text-11px font-500"
              :style="{
                backgroundColor: `${catMap.get(rec.categoryId)?.color || '#3b82f6'}20`,
                color: catMap.get(rec.categoryId)?.color || '#3b82f6',
              }"
            >
              {{ catMap.get(rec.categoryId)?.name || '事件' }}
            </text>
            <text class="text-11px text-muted">
              {{ rec.startDate }}
              {{ calcDurationDays(rec.startDate, rec.endDate) ? `· ${calcDurationDays(rec.startDate, rec.endDate)}天` : '' }}
            </text>
          </view>
          <text class="block text-14px text-main font-600">{{ rec.title }}</text>
          <text v-if="rec.notes" class="line-clamp-2 mt-1 block text-12px text-muted">{{ rec.notes }}</text>
        </view>

        <view class="border-base/60 mt-3 flex flex-wrap items-center gap-1 border-t pt-2">
          <text v-if="rec.location" class="mr-1 text-11px text-muted">{{ rec.location }}</text>
          <text
            v-for="t in rec.tags"
            :key="t"
            class="bg-page rounded px-1.5 py-0.5 text-10px text-muted"
          >
            #{{ t }}
          </text>
        </view>
      </view>
    </view>
  </view>
</template>
