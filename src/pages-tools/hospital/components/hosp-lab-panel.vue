<script lang="ts" setup>
import type { HospitalEntry, LabEntryPayload } from '../types'
import { deleteHospitalEntry } from '@/api/hospital'
import { toast } from '@/utils/common'
import { extractLabTrends, formatDateTime } from '../calc'
import HospPhotoStrip from './hosp-photo-strip.vue'

const props = defineProps<{
  entries: HospitalEntry[]
}>()

const emit = defineEmits<{
  addLab: []
  edit: [entry: HospitalEntry]
  copy: [entry: HospitalEntry]
  changed: []
}>()

const labEntries = computed(() =>
  props.entries
    .filter((e): e is HospitalEntry<'lab'> => e.entryType === 'lab')
    .sort((a, b) => b.recordedAt - a.recordedAt || b.id - a.id),
)

const trends = computed(() => extractLabTrends(props.entries))
const selectedMetricKey = ref<string>('')

watch(
  trends,
  (list) => {
    if (list.length > 0 && !list.some(t => t.key === selectedMetricKey.value)) {
      selectedMetricKey.value = list[0].key
    }
  },
  { immediate: true },
)

const activeTrend = computed(() => trends.value.find(t => t.key === selectedMetricKey.value) || null)

const maxTrendVal = computed(() => {
  if (!activeTrend.value || activeTrend.value.points.length === 0)
    return 100
  const max = Math.max(...activeTrend.value.points.map(p => Math.abs(p.value)))
  return max > 0 ? max : 100
})

function barHeight(val: number): number {
  return Math.max(12, Math.round((Math.abs(val) / maxTrendVal.value) * 76))
}

const onlyAbnormal = ref(false)
const filteredLabEntries = computed(() =>
  onlyAbnormal.value
    ? labEntries.value.filter(e => (e.payload as LabEntryPayload).abnormalFlag || (e.payload as LabEntryPayload).items?.some(it => it.flag !== 'normal'))
    : labEntries.value,
)
const abnormalCount = computed(() =>
  labEntries.value.filter(e => (e.payload as LabEntryPayload).abnormalFlag || (e.payload as LabEntryPayload).items?.some(it => it.flag !== 'normal')).length,
)

function handleDelete(id: number) {
  uni.showModal({
    title: '删除检验记录',
    content: '确定删除该条血象/检验报告及关联照片吗？',
    success: async (res) => {
      if (!res.confirm)
        return
      await deleteHospitalEntry(id)
      toast('已删除')
      emit('changed')
    },
  })
}
</script>

<template>
  <view class="space-y-3">
    <!-- Header -->
    <view class="flex flex-wrap items-center justify-between gap-2 border border-line rounded-14px bg-card p-4">
      <view>
        <text class="block text-14px text-main font-600">血象指标与检验报告</text>
        <text class="text-11px text-muted">结构化记录血常规、CRP、肝肾功、凝血、心肌/心衰等指标，支持跨日期趋势对比</text>
      </view>
      <view class="flex items-center gap-2">
        <view
          v-if="abnormalCount > 0"
          class="cursor-pointer rounded-8px px-2.5 py-1.5 text-11px font-600"
          :style="onlyAbnormal
            ? { background: 'rgba(239, 68, 68, 0.14)', color: '#ef4444' }
            : { background: 'var(--ot-fill)', color: 'var(--ot-text-2)' }"
          @click="onlyAbnormal = !onlyAbnormal"
        >
          {{ onlyAbnormal ? `仅看异常 (${abnormalCount})` : `异常报告 (${abnormalCount})` }}
        </view>
        <view
          class="ot-btn-primary"
          @click="emit('addLab')"
        >
          <view class="i-carbon-add text-15px" />
          <text>录入检验</text>
        </view>
      </view>
    </view>

    <!-- Cross-date Trend Chart -->
    <view v-if="trends.length > 0" class="border border-line rounded-14px bg-card p-4 space-y-3">
      <view class="flex flex-wrap items-center justify-between gap-2">
        <text class="text-13px text-main font-600">指标变化趋势</text>
        <picker
          mode="selector"
          :range="trends.map(t => `${t.name}${t.unit ? ` (${t.unit})` : ''}`)"
          :value="Math.max(0, trends.findIndex(t => t.key === selectedMetricKey))"
          @change="(e: any) => {
            const picked = trends[Number(e.detail?.value ?? 0)]
            if (picked) selectedMetricKey = picked.key
          }"
        >
          <view class="flex cursor-pointer items-center gap-1.5 border border-line rounded-8px bg-fill px-2.5 py-1 text-12px text-main">
            <text>{{ activeTrend?.name || '选择指标' }}</text>
            <view class="i-carbon-chevron-down text-13px text-muted" />
          </view>
        </picker>
      </view>

      <scroll-view v-if="activeTrend" scroll-x class="w-full whitespace-nowrap">
        <view class="min-h-140px inline-flex items-end gap-3 border-b border-line px-2 pb-2 pt-4">
          <view
            v-for="pt in activeTrend.points"
            :key="`${pt.entryId}-${pt.recordedAt}`"
            class="w-52px flex shrink-0 flex-col items-center justify-end gap-1"
          >
            <text
              class="text-10px font-600"
              :style="{ color: pt.flag === 'high' ? '#ef4444' : (pt.flag === 'low' ? '#3b82f6' : 'var(--ot-text)') }"
            >
              {{ pt.raw }}{{ pt.flag === 'high' ? '↑' : (pt.flag === 'low' ? '↓' : '') }}
            </text>
            <view
              class="w-20px rounded-t"
              :style="{
                height: `${barHeight(pt.value)}px`,
                backgroundColor: pt.flag === 'high' ? '#ef4444' : (pt.flag === 'low' ? '#3b82f6' : '#4f6ef7'),
              }"
            />
            <text class="text-10px text-muted">{{ formatDateTime(pt.recordedAt).slice(0, 5) }}</text>
          </view>
        </view>
      </scroll-view>
    </view>

    <!-- Reports List -->
    <view v-if="labEntries.length === 0" class="border border-line rounded-14px border-dashed bg-card py-10 text-center text-12px text-muted">
      暂无血象或检验报告记录，点击右上角「录入检验」快速套用模板
    </view>

    <view v-else class="space-y-2.5">
      <view
        v-for="item in filteredLabEntries"
        :key="item.id"
        class="border border-line rounded-14px bg-card p-4 space-y-2.5"
      >
        <view class="flex items-start justify-between gap-2">
          <view class="min-w-0 flex-1">
            <view class="flex flex-wrap items-center gap-2">
              <text class="text-14px text-main font-600">{{ (item.payload as LabEntryPayload).itemName }}</text>
              <text
                v-if="(item.payload as LabEntryPayload).abnormalFlag"
                class="rounded-md px-1.5 py-0.5 text-10px font-600"
                style="background: rgba(239, 68, 68, 0.12); color: #ef4444;"
              >
                异常关注
              </text>
            </view>
            <text class="mt-0.5 block text-11px text-muted">{{ formatDateTime(item.recordedAt) }}</text>
          </view>
          <view class="flex shrink-0 items-center gap-2.5 text-11px text-muted">
            <text class="cursor-pointer hover:text-primary" @click="emit('copy', item)">复用</text>
            <view class="i-carbon-edit cursor-pointer text-14px hover:text-main" @click="emit('edit', item)" />
            <view class="i-carbon-trash-can cursor-pointer text-14px hover:text-red-500" @click="handleDelete(item.id)" />
          </view>
        </view>

        <text v-if="(item.payload as LabEntryPayload).summary" class="block whitespace-pre-wrap text-12px text-main">
          {{ (item.payload as LabEntryPayload).summary }}
        </text>

        <!-- Structured Metrics Grid -->
        <view
          v-if="(item.payload as LabEntryPayload).items?.some(it => it.value)"
          class="grid grid-cols-2 gap-2 sm:grid-cols-3"
        >
          <view
            v-for="m in (item.payload as LabEntryPayload).items?.filter(it => it.value)"
            :key="m.key"
            class="rounded-8px bg-fill px-2.5 py-1.5"
          >
            <text class="block truncate text-10px text-muted">{{ m.name }}</text>
            <view class="mt-0.5 flex items-baseline gap-1">
              <text
                class="text-13px font-600"
                :style="{ color: m.flag === 'high' ? '#ef4444' : (m.flag === 'low' ? '#3b82f6' : 'var(--ot-text)') }"
              >
                {{ m.value }}{{ m.flag === 'high' ? ' ↑' : (m.flag === 'low' ? ' ↓' : '') }}
              </text>
              <text v-if="m.unit" class="text-10px text-muted">{{ m.unit }}</text>
            </view>
          </view>
        </view>

        <text v-if="(item.payload as LabEntryPayload).metricsText" class="block rounded-8px bg-fill px-2.5 py-1.5 text-11px text-muted">
          补充指标：{{ (item.payload as LabEntryPayload).metricsText }}
        </text>

        <HospPhotoStrip :attachments="(item.payload as LabEntryPayload).attachments" />
      </view>
    </view>
  </view>
</template>

<style lang="scss" scoped>
.ot-btn-primary {
  display: inline-flex;
  align-items: center;
  gap: 4px;
  padding: 6px 12px;
  border-radius: 10px;
  background: var(--wot-color-theme, #4f6ef7);
  color: #ffffff;
  font-size: 12px;
  font-weight: 500;
  cursor: pointer;
  flex-shrink: 0;
}
</style>
