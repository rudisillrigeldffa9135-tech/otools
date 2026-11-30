<script lang="ts" setup>
import type {
  EntryType,
  HospitalEntry,
  NursingEntryPayload,
  RoundEntryPayload,
  TalkEntryPayload,
} from '../types'
import { deleteHospitalEntry } from '@/api/hospital'
import { toast } from '@/utils/common'
import { formatDateTime } from '../calc'
import { ENTRY_TYPE_META } from '../presets'
import HospPhotoStrip from './hosp-photo-strip.vue'

const props = defineProps<{
  entries: HospitalEntry[]
}>()

const emit = defineEmits<{
  addLog: [type: EntryType]
  edit: [entry: HospitalEntry]
  copy: [entry: HospitalEntry]
  changed: []
}>()

const filterType = ref<'all' | 'round' | 'talk' | 'nursing'>('all')

const LOG_TYPES: Array<{ id: 'all' | 'round' | 'talk' | 'nursing', label: string }> = [
  { id: 'all', label: '全部纪要' },
  { id: 'round', label: '查房记录' },
  { id: 'talk', label: '医患谈话' },
  { id: 'nursing', label: '护理记录' },
]

const logEntries = computed(() =>
  props.entries
    .filter((e) => {
      if (!['round', 'talk', 'nursing'].includes(e.entryType))
        return false
      return filterType.value === 'all' || e.entryType === filterType.value
    })
    .sort((a, b) => b.recordedAt - a.recordedAt || b.id - a.id),
)

function handleDelete(id: number) {
  uni.showModal({
    title: '删除记录',
    content: '确定删除该条临床记录及关联照片吗？',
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
    <!-- Filter & Add Actions -->
    <view class="flex flex-wrap items-center justify-between gap-2 border border-line rounded-14px bg-card p-3.5">
      <view class="flex flex-wrap gap-1.5">
        <view
          v-for="t in LOG_TYPES"
          :key="t.id"
          class="cursor-pointer rounded-8px px-2.5 py-1 text-12px"
          :style="filterType === t.id
            ? { background: 'var(--wot-color-theme, #4f6ef7)', color: '#ffffff', fontWeight: '600' }
            : { background: 'var(--ot-fill)', color: 'var(--ot-text-2)' }"
          @click="filterType = t.id"
        >
          {{ t.label }}
        </view>
      </view>

      <view
        class="ot-btn-primary"
        @click="emit('addLog', filterType === 'all' ? 'round' : filterType)"
      >
        <view class="i-carbon-add text-15px" />
        <text>记录{{ filterType === 'all' ? '查房/谈话' : ENTRY_TYPE_META[filterType].label }}</text>
      </view>
    </view>

    <view v-if="logEntries.length === 0" class="border border-line rounded-14px border-dashed bg-card py-10 text-center text-12px text-muted">
      暂无查房、谈话或护理记录
    </view>

    <!-- Timeline -->
    <view v-else class="space-y-2.5">
      <view
        v-for="item in logEntries"
        :key="item.id"
        class="border border-line rounded-14px bg-card p-4 space-y-2"
      >
        <view class="flex items-center justify-between gap-2">
          <view class="flex items-center gap-2">
            <view
              class="flex items-center gap-1 rounded-6px px-2 py-0.5 text-11px font-600"
              :style="{
                backgroundColor: `${ENTRY_TYPE_META[item.entryType].color}1f`,
                color: ENTRY_TYPE_META[item.entryType].color,
              }"
            >
              <view :class="ENTRY_TYPE_META[item.entryType].icon" class="text-12px" />
              <text>{{ ENTRY_TYPE_META[item.entryType].label }}</text>
            </view>
            <text class="text-11px text-muted">{{ formatDateTime(item.recordedAt) }}</text>
          </view>

          <view class="flex shrink-0 items-center gap-2.5 text-11px text-muted">
            <text class="cursor-pointer hover:text-primary" @click="emit('copy', item)">复用</text>
            <view class="i-carbon-edit cursor-pointer text-14px hover:text-main" @click="emit('edit', item)" />
            <view class="i-carbon-trash-can cursor-pointer text-14px hover:text-red-500" @click="handleDelete(item.id)" />
          </view>
        </view>

        <!-- Round -->
        <template v-if="item.entryType === 'round'">
          <text v-if="(item.payload as RoundEntryPayload).doctor" class="block text-12px text-primary font-500">
            查房医生：{{ (item.payload as RoundEntryPayload).doctor }}
          </text>
          <text class="block whitespace-pre-wrap text-13px text-main">{{ (item.payload as RoundEntryPayload).summary }}</text>
          <text v-if="(item.payload as RoundEntryPayload).plan" class="block rounded-8px bg-fill px-2.5 py-1.5 text-12px text-muted">
            计划：{{ (item.payload as RoundEntryPayload).plan }}
          </text>
          <view v-if="(item.payload as RoundEntryPayload).todos?.length" class="flex flex-wrap gap-1.5">
            <text
              v-for="(td, i) in (item.payload as RoundEntryPayload).todos"
              :key="i"
              class="rounded-6px px-2 py-0.5 text-11px font-500"
              style="background: rgba(245, 158, 11, 0.14); color: #d97706;"
            >
              待办：{{ td }}
            </text>
          </view>
        </template>

        <!-- Talk -->
        <template v-else-if="item.entryType === 'talk'">
          <view class="flex flex-wrap items-center gap-2">
            <text class="text-13px text-main font-600">{{ (item.payload as TalkEntryPayload).topic }}</text>
            <text v-if="(item.payload as TalkEntryPayload).speaker" class="text-11px text-muted">
              （{{ (item.payload as TalkEntryPayload).speaker }}）
            </text>
            <text
              v-if="(item.payload as TalkEntryPayload).signedDoc"
              class="rounded-6px px-1.5 py-0.5 text-10px font-600"
              style="background: rgba(16, 185, 129, 0.14); color: #059669;"
            >
              已签知情书
            </text>
          </view>
          <text class="block whitespace-pre-wrap text-12px text-main">{{ (item.payload as TalkEntryPayload).keyPoints }}</text>
          <view v-if="(item.payload as TalkEntryPayload).questions?.length" class="border border-line rounded-8px bg-fill p-2.5 space-y-1">
            <text class="block text-11px text-muted font-600">待提问清单：</text>
            <text
              v-for="(q, i) in (item.payload as TalkEntryPayload).questions"
              :key="i"
              class="block text-12px text-main"
            >
              • {{ q }}
            </text>
          </view>
        </template>

        <!-- Nursing -->
        <template v-else-if="item.entryType === 'nursing'">
          <view class="flex items-center gap-2">
            <text class="rounded-6px bg-fill px-2 py-0.5 text-11px text-main font-500">{{ (item.payload as NursingEntryPayload).category }}</text>
            <text
              v-if="(item.payload as NursingEntryPayload).tubeDueDate"
              class="rounded-6px px-2 py-0.5 text-11px font-500"
              style="background: rgba(245, 158, 11, 0.14); color: #d97706;"
            >
              管道更换日：{{ (item.payload as NursingEntryPayload).tubeDueDate }}
            </text>
          </view>
          <text class="block whitespace-pre-wrap text-12px text-main">{{ (item.payload as NursingEntryPayload).detail }}</text>
        </template>

        <HospPhotoStrip :attachments="(item.payload as any).attachments" />
      </view>
    </view>
  </view>
</template>

<style lang="scss" scoped>
.ot-btn-primary {
  display: inline-flex;
  align-items: center;
  justify-content: center;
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
