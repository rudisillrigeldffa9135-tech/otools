<script lang="ts" setup>
import type {
  EntryType,
  HospitalEntry,
  LabEntryPayload,
  NursingEntryPayload,
  RoundEntryPayload,
  TalkEntryPayload,
} from '../types'
import { deleteHospitalEntry } from '@/api/hospital'
import { toast } from '@/utils/common'
import { formatDateTime } from '../calc'
import { ENTRY_TYPE_META } from '../presets'

const props = defineProps<{
  entries: HospitalEntry[]
}>()

const emit = defineEmits<{
  addLog: [type: EntryType]
  edit: [entry: HospitalEntry]
  changed: []
}>()

const filterType = ref<'all' | 'round' | 'talk' | 'nursing' | 'lab'>('all')

const LOG_TYPES: Array<{ id: 'all' | 'round' | 'talk' | 'nursing' | 'lab', label: string }> = [
  { id: 'all', label: '全部纪要' },
  { id: 'round', label: '查房记录' },
  { id: 'talk', label: '医患谈话' },
  { id: 'nursing', label: '护理记录' },
  { id: 'lab', label: '检查检验' },
]

const logEntries = computed(() =>
  props.entries
    .filter((e) => {
      if (!['round', 'talk', 'nursing', 'lab'].includes(e.entryType))
        return false
      return filterType.value === 'all' || e.entryType === filterType.value
    })
    .sort((a, b) => b.recordedAt - a.recordedAt || b.id - a.id),
)

function handleDelete(id: number) {
  uni.showModal({
    title: '删除记录',
    content: '确定删除该条临床记录吗？',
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
    <view class="flex flex-wrap items-center justify-between gap-2 border border-line rounded-xl bg-card p-3">
      <view class="flex flex-wrap gap-1.5">
        <view
          v-for="t in LOG_TYPES"
          :key="t.id"
          class="cursor-pointer rounded-lg px-2.5 py-1 text-12px"
          :class="filterType === t.id ? 'bg-primary text-white font-600' : 'bg-fill text-muted'"
          @click="filterType = t.id"
        >
          {{ t.label }}
        </view>
      </view>

      <view class="flex flex-wrap items-center gap-1.5">
        <view
          class="cursor-pointer rounded-lg bg-primary/15 px-2.5 py-1 text-11px text-primary font-500"
          @click="emit('addLog', filterType === 'all' ? 'round' : filterType)"
        >
          + 记录{{ filterType === 'all' ? '查房/谈话' : ENTRY_TYPE_META[filterType].label }}
        </view>
      </view>
    </view>

    <view v-if="logEntries.length === 0" class="border border-line rounded-xl border-dashed bg-card/50 py-10 text-center text-12px text-muted">
      暂无查房、谈话、护理或检查记录
    </view>

    <!-- Timeline -->
    <view v-else class="space-y-2.5">
      <view
        v-for="item in logEntries"
        :key="item.id"
        class="border border-line rounded-xl bg-card p-3.5 space-y-2"
      >
        <view class="flex items-center justify-between gap-2">
          <view class="flex items-center gap-2">
            <view
              class="flex items-center gap-1 rounded px-2 py-0.5 text-11px font-600"
              :style="{
                backgroundColor: `${ENTRY_TYPE_META[item.entryType].color}20`,
                color: ENTRY_TYPE_META[item.entryType].color,
              }"
            >
              <view :class="ENTRY_TYPE_META[item.entryType].icon" class="text-12px" />
              <text>{{ ENTRY_TYPE_META[item.entryType].label }}</text>
            </view>
            <text class="text-11px text-muted">{{ formatDateTime(item.recordedAt) }}</text>
          </view>

          <view class="flex shrink-0 items-center gap-2.5 text-muted">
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
          <text v-if="(item.payload as RoundEntryPayload).plan" class="block rounded-lg bg-fill px-2.5 py-1.5 text-12px text-muted">
            计划：{{ (item.payload as RoundEntryPayload).plan }}
          </text>
          <view v-if="(item.payload as RoundEntryPayload).todos?.length" class="flex flex-wrap gap-1.5">
            <text
              v-for="(td, i) in (item.payload as RoundEntryPayload).todos"
              :key="i"
              class="rounded bg-amber-500/15 px-2 py-0.5 text-11px text-amber-500"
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
            <text v-if="(item.payload as TalkEntryPayload).signedDoc" class="rounded bg-emerald-500/15 px-1.5 py-0.5 text-10px text-emerald-500">
              已签知情书
            </text>
          </view>
          <text class="block whitespace-pre-wrap text-12px text-main">{{ (item.payload as TalkEntryPayload).keyPoints }}</text>
          <view v-if="(item.payload as TalkEntryPayload).questions?.length" class="border border-line rounded-lg bg-fill/60 p-2 space-y-1">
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
            <text class="rounded bg-fill px-2 py-0.5 text-11px text-main font-500">{{ (item.payload as NursingEntryPayload).category }}</text>
            <text v-if="(item.payload as NursingEntryPayload).tubeDueDate" class="rounded bg-amber-500/15 px-2 py-0.5 text-11px text-amber-500">
              管道更换日：{{ (item.payload as NursingEntryPayload).tubeDueDate }}
            </text>
          </view>
          <text class="block whitespace-pre-wrap text-12px text-main">{{ (item.payload as NursingEntryPayload).detail }}</text>
        </template>

        <!-- Lab -->
        <template v-else-if="item.entryType === 'lab'">
          <view class="flex items-center gap-2">
            <text class="text-13px text-main font-600">{{ (item.payload as LabEntryPayload).itemName }}</text>
            <text v-if="(item.payload as LabEntryPayload).abnormalFlag" class="rounded bg-rose-500/15 px-1.5 py-0.5 text-10px text-rose-500 font-600">
              异常关注
            </text>
          </view>
          <text class="block whitespace-pre-wrap text-12px text-main">{{ (item.payload as LabEntryPayload).summary }}</text>
          <text v-if="(item.payload as LabEntryPayload).metricsText" class="block rounded bg-fill px-2.5 py-1 text-11px text-muted">
            指标：{{ (item.payload as LabEntryPayload).metricsText }}
          </text>
        </template>
      </view>
    </view>
  </view>
</template>
