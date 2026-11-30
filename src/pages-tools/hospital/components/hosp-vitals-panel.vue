<script lang="ts" setup>
import type { HospitalEntry, VitalEntryPayload } from '../types'
import { deleteHospitalEntry } from '@/api/hospital'
import { toast } from '@/utils/common'
import { formatDateTime } from '../calc'

const props = defineProps<{
  entries: HospitalEntry[]
}>()

const emit = defineEmits<{
  addVital: []
  edit: [entry: HospitalEntry]
  changed: []
}>()

const vitalEntries = computed(() =>
  props.entries
    .filter((e): e is HospitalEntry<'vital'> => e.entryType === 'vital')
    .sort((a, b) => b.recordedAt - a.recordedAt || b.id - a.id),
)

const latest = computed(() => vitalEntries.value[0]?.payload as VitalEntryPayload | undefined)

const trendMetric = ref<'tempC' | 'sbp' | 'hr' | 'spo2'>('tempC')

const TREND_OPTIONS = [
  { key: 'tempC' as const, label: '体温 ℃', unit: '℃', color: '#ef4444' },
  { key: 'sbp' as const, label: '高压 mmHg', unit: '', color: '#4f6ef7' },
  { key: 'hr' as const, label: '心率 次/分', unit: '', color: '#f59e0b' },
  { key: 'spo2' as const, label: '血氧 %', unit: '%', color: '#10b981' },
]

const activeTrendMeta = computed(() => TREND_OPTIONS.find(t => t.key === trendMetric.value)!)

const trendPoints = computed(() => {
  const pts = vitalEntries.value
    .slice()
    .reverse()
    .map(e => ({
      id: e.id,
      time: formatDateTime(e.recordedAt),
      val: (e.payload as VitalEntryPayload)[trendMetric.value],
    }))
    .filter((p): p is { id: number, time: string, val: number } => p.val != null && Number.isFinite(p.val))
  return pts.slice(-20)
})

const maxTrendVal = computed(() => {
  if (trendPoints.value.length === 0)
    return 100
  const max = Math.max(...trendPoints.value.map(p => p.val))
  return max > 0 ? max : 100
})

const minTrendVal = computed(() => {
  if (trendPoints.value.length === 0)
    return 0
  return Math.min(...trendPoints.value.map(p => p.val))
})

function barHeightPx(val: number): number {
  const range = Math.max(1, maxTrendVal.value - minTrendVal.value)
  const ratio = (val - minTrendVal.value) / range
  return Math.round(24 + ratio * 64)
}

function handleDelete(id: number) {
  uni.showModal({
    title: '删除体征记录',
    content: '确定删除该条生命体征记录吗？',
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
    <!-- Latest Summary -->
    <view class="border-base border rounded-xl bg-card p-3.5 space-y-3">
      <view class="flex items-center justify-between">
        <text class="text-13px text-main font-600">最近生命体征</text>
        <view
          class="flex cursor-pointer items-center gap-1 rounded-lg bg-primary px-3 py-1.5 text-12px text-white font-500"
          @click="emit('addVital')"
        >
          <view class="i-carbon-add text-15px" />
          <text>记录体征</text>
        </view>
      </view>

      <view class="grid grid-cols-2 gap-2.5 sm:grid-cols-4">
        <view class="border-base bg-page/60 border rounded-lg p-2.5">
          <text class="block text-11px text-muted">体温</text>
          <text class="mt-0.5 block text-17px font-700" :class="(latest?.tempC ?? 0) >= 37.3 ? 'text-rose-500' : 'text-main'">
            {{ latest?.tempC != null ? `${latest.tempC} ℃` : '-' }}
          </text>
        </view>
        <view class="border-base bg-page/60 border rounded-lg p-2.5">
          <text class="block text-11px text-muted">血压</text>
          <text class="mt-0.5 block text-17px text-main font-700">
            {{ latest?.sbp != null && latest?.dbp != null ? `${latest.sbp}/${latest.dbp}` : '-' }}
          </text>
        </view>
        <view class="border-base bg-page/60 border rounded-lg p-2.5">
          <text class="block text-11px text-muted">心率</text>
          <text class="mt-0.5 block text-17px text-main font-700">
            {{ latest?.hr != null ? `${latest.hr} 次/分` : '-' }}
          </text>
        </view>
        <view class="border-base bg-page/60 border rounded-lg p-2.5">
          <text class="block text-11px text-muted">血氧 SpO2</text>
          <text class="mt-0.5 block text-17px font-700" :class="(latest?.spo2 ?? 100) < 95 ? 'text-amber-500' : 'text-emerald-500'">
            {{ latest?.spo2 != null ? `${latest.spo2}%` : '-' }}
          </text>
        </view>
      </view>
    </view>

    <!-- Trend Chart -->
    <view class="border-base border rounded-xl bg-card p-3.5 space-y-2.5">
      <view class="flex flex-wrap items-center justify-between gap-2">
        <text class="text-12px text-main font-600">变化趋势</text>
        <view class="border-base bg-page flex flex-wrap border rounded-lg p-0.5 text-11px">
          <view
            v-for="opt in TREND_OPTIONS"
            :key="opt.key"
            class="cursor-pointer rounded-md px-2 py-1"
            :class="trendMetric === opt.key ? 'bg-primary text-white font-600' : 'text-muted'"
            @click="trendMetric = opt.key"
          >
            {{ opt.label }}
          </view>
        </view>
      </view>

      <scroll-view v-if="trendPoints.length > 0" scroll-x class="w-full whitespace-nowrap">
        <view class="border-base min-h-145px inline-flex items-end gap-3 border-b px-2 pb-2 pt-4">
          <view
            v-for="pt in trendPoints"
            :key="pt.id"
            class="w-48px flex shrink-0 flex-col items-center justify-end gap-1"
          >
            <text class="text-10px text-main font-600">{{ pt.val }}{{ activeTrendMeta.unit }}</text>
            <view
              class="w-20px rounded-t"
              :style="{ height: `${barHeightPx(pt.val)}px`, backgroundColor: activeTrendMeta.color }"
            />
            <text class="text-10px text-muted">{{ pt.time.slice(6) }}</text>
          </view>
        </view>
      </scroll-view>
      <view v-else class="py-8 text-center text-12px text-muted">
        暂无该指标的历史趋势数据
      </view>
    </view>

    <!-- History List -->
    <view class="border-base border rounded-xl bg-card p-3.5 space-y-2">
      <text class="block text-12px text-muted font-600">体征明细 ({{ vitalEntries.length }})</text>
      <view v-if="vitalEntries.length === 0" class="py-6 text-center text-12px text-muted">
        暂无体征记录
      </view>
      <view
        v-for="item in vitalEntries"
        :key="item.id"
        class="border-base/60 bg-page/50 flex items-center justify-between gap-2 border rounded-lg px-3 py-2 text-12px"
      >
        <view class="min-w-0 flex-1 cursor-pointer" @click="emit('edit', item)">
          <text class="block text-11px text-muted">{{ formatDateTime(item.recordedAt) }}</text>
          <view class="mt-0.5 flex flex-wrap gap-x-3 gap-y-0.5 text-main font-500">
            <text v-if="item.payload.tempC != null">体温 {{ item.payload.tempC }}℃</text>
            <text v-if="item.payload.sbp != null && item.payload.dbp != null">血压 {{ item.payload.sbp }}/{{ item.payload.dbp }}</text>
            <text v-if="item.payload.hr != null">心率 {{ item.payload.hr }}</text>
            <text v-if="item.payload.spo2 != null">血氧 {{ item.payload.spo2 }}%</text>
            <text v-if="item.payload.glucose != null">血糖 {{ item.payload.glucose }}</text>
            <text v-if="item.payload.painScore != null">疼痛 {{ item.payload.painScore }}/10</text>
          </view>
          <text v-if="item.payload.note" class="mt-0.5 block text-11px text-muted">{{ item.payload.note }}</text>
        </view>
        <view class="i-carbon-trash-can shrink-0 cursor-pointer text-14px text-muted hover:text-red-500" @click="handleDelete(item.id)" />
      </view>
    </view>
  </view>
</template>
