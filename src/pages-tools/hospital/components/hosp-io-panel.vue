<script lang="ts" setup>
import type { HospitalEntry, HospitalPreset, IoDirection, IoEntryPayload } from '../types'
import { createHospitalEntry, deleteHospitalEntry } from '@/api/hospital'
import { toast } from '@/utils/common'
import { formatDateTime, resolveIoWindow, summarizeIoEntries, todayYmd } from '../calc'
import { IO_QUICK_PRESETS } from '../presets'
import HospPhotoStrip from './hosp-photo-strip.vue'

const props = defineProps<{
  admissionId: number
  entries: HospitalEntry[]
  presets?: HospitalPreset[]
}>()

const emit = defineEmits<{
  changed: []
  addCustom: [direction: IoDirection]
  edit: [entry: HospitalEntry]
  copy: [entry: HospitalEntry]
}>()

const windowMode = ref<'clinical7' | 'calendar'>('clinical7')

function defaultAnchorYmd() {
  const now = new Date()
  if (now.getHours() < 7) {
    const prev = new Date(now.getFullYear(), now.getMonth(), now.getDate() - 1)
    return todayYmd(prev.getTime())
  }
  return todayYmd(now.getTime())
}

const anchorYmd = ref(defaultAnchorYmd())

const win = computed(() => resolveIoWindow(windowMode.value, anchorYmd.value))
const summary = computed(() => summarizeIoEntries(props.entries, win.value.startSec, win.value.endSec))
const userIoPresets = computed(() => (props.presets || []).filter(p => p.entryType === 'io'))

function shiftDay(delta: number) {
  const [y, m, d] = anchorYmd.value.split('-').map(Number)
  const dt = new Date(y, m - 1, d + delta)
  anchorYmd.value = todayYmd(dt.getTime())
}

async function quickAdd(preset: { label: string, direction: IoDirection, category: string, volumeMl: number }) {
  try {
    await createHospitalEntry({
      admissionId: props.admissionId,
      entryType: 'io',
      recordedAt: Math.floor(Date.now() / 1000),
      payload: {
        direction: preset.direction,
        category: preset.category,
        volumeMl: preset.volumeMl,
      },
    })
    toast(`已记录：${preset.label}`)
    emit('changed')
  }
  catch (e: any) {
    toast(e?.message || '录入失败')
  }
}

async function quickAddUserPreset(pr: HospitalPreset) {
  const p = pr.payload as Partial<IoEntryPayload>
  if (!p.volumeMl || p.volumeMl <= 0) {
    toast('该预设未设置默认毫升数，请在录入弹窗中套用')
    return
  }
  await quickAdd({
    label: pr.name,
    direction: p.direction || 'in',
    category: p.category || '饮水',
    volumeMl: p.volumeMl,
  })
}

function handleDelete(id: number) {
  uni.showModal({
    title: '删除出入量记录',
    content: '确定删除该条出入量记录吗？',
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
    <!-- Window Bar & Summary Cards -->
    <view class="border border-line rounded-14px bg-card p-4 space-y-3.5">
      <view class="flex flex-wrap items-center justify-between gap-2">
        <view class="flex items-center gap-1.5">
          <view class="cursor-pointer border border-line rounded-8px bg-fill p-1 text-muted hover:text-main" @click="shiftDay(-1)">
            <view class="i-carbon-chevron-left text-14px" />
          </view>
          <text class="text-12px text-main font-600">{{ win.label }}</text>
          <view class="cursor-pointer border border-line rounded-8px bg-fill p-1 text-muted hover:text-main" @click="shiftDay(1)">
            <view class="i-carbon-chevron-right text-14px" />
          </view>
        </view>

        <view class="flex shrink-0 border border-line rounded-8px bg-fill p-0.5 text-11px">
          <view
            class="cursor-pointer rounded-6px px-2.5 py-1"
            :style="windowMode === 'clinical7' ? { background: 'var(--ot-card)', color: 'var(--wot-color-theme, #4f6ef7)', fontWeight: '600' } : { color: 'var(--ot-text-3)' }"
            @click="windowMode = 'clinical7'"
          >
            07:00 班次
          </view>
          <view
            class="cursor-pointer rounded-6px px-2.5 py-1"
            :style="windowMode === 'calendar' ? { background: 'var(--ot-card)', color: 'var(--wot-color-theme, #4f6ef7)', fontWeight: '600' } : { color: 'var(--ot-text-3)' }"
            @click="windowMode = 'calendar'"
          >
            自然日
          </view>
        </view>
      </view>

      <view class="grid grid-cols-3 gap-2.5">
        <view class="rounded-10px bg-fill p-3">
          <text class="block text-11px text-muted">总入量</text>
          <text class="mt-0.5 block text-18px font-700" style="color: #0ea5e9;">{{ summary.inTotalMl }}</text>
          <text class="text-10px text-muted">ml</text>
        </view>
        <view class="rounded-10px bg-fill p-3">
          <text class="block text-11px text-muted">总出量</text>
          <text class="mt-0.5 block text-18px font-700" style="color: #f59e0b;">{{ summary.outTotalMl }}</text>
          <text class="text-10px text-muted">ml</text>
        </view>
        <view class="rounded-10px bg-fill p-3">
          <text class="block text-11px text-muted">净平衡 (入-出)</text>
          <text
            class="mt-0.5 block text-18px font-700"
            :style="{ color: summary.netMl >= 0 ? '#10b981' : '#ef4444' }"
          >
            {{ summary.netMl >= 0 ? `+${summary.netMl}` : summary.netMl }}
          </text>
          <text class="text-10px text-muted">ml</text>
        </view>
      </view>

      <view v-if="summary.inByCategory.length > 0 || summary.outByCategory.length > 0" class="flex flex-wrap gap-2 border-t border-line pt-2.5 text-11px">
        <text
          v-for="c in summary.inByCategory"
          :key="`in-${c.category}`"
          class="rounded-6px px-2 py-0.5 font-500"
          style="background: rgba(14, 165, 233, 0.12); color: #0284c7;"
        >
          入·{{ c.category }} {{ c.ml }}ml
        </text>
        <text
          v-for="c in summary.outByCategory"
          :key="`out-${c.category}`"
          class="rounded-6px px-2 py-0.5 font-500"
          style="background: rgba(245, 158, 11, 0.12); color: #d97706;"
        >
          出·{{ c.category }} {{ c.ml }}ml
        </text>
      </view>
    </view>

    <!-- Quick Presets -->
    <view class="border border-line rounded-14px bg-card p-4 space-y-2.5">
      <view class="flex flex-wrap items-center justify-between gap-2">
        <text class="text-13px text-main font-600">床旁快捷录入</text>
        <view class="flex items-center gap-2">
          <view
            class="cursor-pointer rounded-8px px-2.5 py-1 text-11px font-600"
            style="background: rgba(14, 165, 233, 0.12); color: #0284c7;"
            @click="emit('addCustom', 'in')"
          >
            + 自定义入量
          </view>
          <view
            class="cursor-pointer rounded-8px px-2.5 py-1 text-11px font-600"
            style="background: rgba(245, 158, 11, 0.12); color: #d97706;"
            @click="emit('addCustom', 'out')"
          >
            + 自定义出量
          </view>
        </view>
      </view>

      <view class="flex flex-wrap gap-1.5">
        <view
          v-for="p in IO_QUICK_PRESETS"
          :key="p.label"
          class="cursor-pointer border border-line rounded-8px bg-fill px-2.5 py-1.5 text-12px text-main hover:border-primary"
          @click="quickAdd(p)"
        >
          {{ p.label }}
        </view>
        <view
          v-for="pr in userIoPresets"
          :key="pr.id"
          class="cursor-pointer border border-primary/40 rounded-8px bg-fill px-2.5 py-1.5 text-12px text-primary font-500"
          @click="quickAddUserPreset(pr)"
        >
          {{ pr.name }}
        </view>
      </view>
    </view>

    <!-- Details List -->
    <view class="border border-line rounded-14px bg-card p-4">
      <text class="mb-2.5 block text-12px text-muted font-600">本时段出入量明细 ({{ summary.items.length }})</text>
      <view v-if="summary.items.length === 0" class="py-8 text-center text-12px text-muted">
        当前统计窗口暂无出入量记录
      </view>
      <view v-else class="space-y-2">
        <view
          v-for="item in summary.items"
          :key="item.id"
          class="rounded-10px bg-fill px-3 py-2.5 text-12px space-y-1.5"
        >
          <view class="flex items-center justify-between gap-2">
            <view class="min-w-0 flex flex-1 cursor-pointer items-center gap-2.5" @click="emit('edit', item)">
              <view
                class="shrink-0 rounded-md px-1.5 py-0.5 text-10px font-600"
                :style="item.payload.direction === 'in'
                  ? { background: 'rgba(14, 165, 233, 0.14)', color: '#0284c7' }
                  : { background: 'rgba(245, 158, 11, 0.14)', color: '#d97706' }"
              >
                {{ item.payload.direction === 'in' ? '入量' : '出量' }}
              </view>
              <view class="min-w-0 flex-1">
                <text class="text-main font-500">{{ item.payload.category }}</text>
                <text v-if="item.payload.note" class="ml-1.5 text-11px text-muted">· {{ item.payload.note }}</text>
                <text class="block text-10px text-muted">{{ formatDateTime(item.recordedAt) }}</text>
              </view>
            </view>
            <view class="flex shrink-0 items-center gap-2.5">
              <text
                class="text-13px font-600"
                :style="{ color: item.payload.direction === 'in' ? '#0284c7' : '#d97706' }"
              >
                {{ item.payload.direction === 'in' ? '+' : '-' }}{{ item.payload.volumeMl }} ml
              </text>
              <text class="cursor-pointer text-11px text-muted hover:text-primary" @click="emit('copy', item)">复用</text>
              <view class="i-carbon-trash-can cursor-pointer text-14px text-muted hover:text-red-500" @click="handleDelete(item.id)" />
            </view>
          </view>
          <HospPhotoStrip :attachments="item.payload.attachments" />
        </view>
      </view>
    </view>
  </view>
</template>
