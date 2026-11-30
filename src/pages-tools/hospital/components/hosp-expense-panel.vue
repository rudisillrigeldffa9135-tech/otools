<script lang="ts" setup>
import type { ExpenseEntryPayload, HospitalAdmission, HospitalEntry, HospitalMedication } from '../types'
import { deleteHospitalEntry } from '@/api/hospital'
import { copyText, toast } from '@/utils/common'
import { buildHospitalMarkdown, formatDateTime, formatYuan, summarizeExpenses } from '../calc'
import { EXPENSE_KIND_OPTIONS } from '../presets'

const props = defineProps<{
  admission: HospitalAdmission
  entries: HospitalEntry[]
  medications: HospitalMedication[]
}>()

const emit = defineEmits<{
  addExpense: []
  edit: [entry: HospitalEntry]
  changed: []
}>()

const showMdModal = ref(false)
const mdContent = ref('')

const expenseEntries = computed(() =>
  props.entries
    .filter((e): e is HospitalEntry<'expense'> => e.entryType === 'expense')
    .sort((a, b) => b.recordedAt - a.recordedAt || b.id - a.id),
)

const summary = computed(() => summarizeExpenses(props.entries))

function openSummary() {
  mdContent.value = buildHospitalMarkdown(props.admission, props.entries, props.medications)
  showMdModal.value = true
}

function handleCopyMd() {
  copyText(mdContent.value)
}

function handleDelete(id: number) {
  uni.showModal({
    title: '删除费用记录',
    content: '确定删除该条费用或押金记录吗？',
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
    <!-- Balance Summary -->
    <view class="border-base border rounded-xl bg-card p-3.5 space-y-3">
      <view class="flex flex-wrap items-center justify-between gap-2">
        <text class="text-13px text-main font-600">住院费用与押金台账</text>
        <view class="flex items-center gap-2">
          <view
            class="border-base bg-page flex cursor-pointer items-center gap-1 border rounded-lg px-2.5 py-1.5 text-12px text-main"
            @click="openSummary"
          >
            <view class="i-carbon-document-export text-14px text-primary" />
            <text>生成病历小结</text>
          </view>
          <view
            class="flex cursor-pointer items-center gap-1 rounded-lg bg-primary px-3 py-1.5 text-12px text-white font-500"
            @click="emit('addExpense')"
          >
            <view class="i-carbon-add text-15px" />
            <text>记一笔</text>
          </view>
        </view>
      </view>

      <view class="grid grid-cols-3 gap-2.5">
        <view class="border-base bg-page/60 border rounded-lg p-2.5">
          <text class="block text-11px text-muted">预交押金</text>
          <text class="mt-0.5 block text-16px text-main font-700">¥{{ formatYuan(summary.depositCents) }}</text>
        </view>
        <view class="border-base bg-page/60 border rounded-lg p-2.5">
          <text class="block text-11px text-muted">累计费用</text>
          <text class="mt-0.5 block text-16px text-amber-500 font-700">¥{{ formatYuan(summary.chargeCents) }}</text>
        </view>
        <view class="border-base bg-page/60 border rounded-lg p-2.5">
          <text class="block text-11px text-muted">押金结余</text>
          <text
            class="mt-0.5 block text-16px font-700"
            :class="summary.balanceCents >= 0 ? 'text-emerald-500' : 'text-rose-500'"
          >
            ¥{{ formatYuan(summary.balanceCents) }}
          </text>
        </view>
      </view>
    </view>

    <!-- List -->
    <view class="border-base border rounded-xl bg-card p-3.5 space-y-2">
      <text class="block text-12px text-muted font-600">费用明细 ({{ expenseEntries.length }})</text>
      <view v-if="expenseEntries.length === 0" class="py-8 text-center text-12px text-muted">
        暂无押金或费用记录
      </view>
      <view
        v-for="item in expenseEntries"
        :key="item.id"
        class="border-base/60 bg-page/50 flex items-center justify-between gap-2 border rounded-lg px-3 py-2 text-12px"
      >
        <view class="min-w-0 flex-1 cursor-pointer" @click="emit('edit', item)">
          <view class="flex items-center gap-1.5">
            <text class="rounded bg-primary/15 px-1.5 py-0.5 text-10px text-primary font-500">
              {{ EXPENSE_KIND_OPTIONS.find(k => k.value === (item.payload as ExpenseEntryPayload).kind)?.label }}
            </text>
            <text class="text-main font-500">{{ (item.payload as ExpenseEntryPayload).category }}</text>
          </view>
          <text class="mt-0.5 block text-10px text-muted">
            {{ formatDateTime(item.recordedAt) }}{{ (item.payload as ExpenseEntryPayload).note ? ` · ${(item.payload as ExpenseEntryPayload).note}` : '' }}
          </text>
        </view>
        <view class="flex shrink-0 items-center gap-2.5">
          <text
            class="text-13px font-600"
            :class="(item.payload as ExpenseEntryPayload).kind === 'charge' ? 'text-amber-500' : 'text-emerald-500'"
          >
            {{ (item.payload as ExpenseEntryPayload).kind === 'charge' ? '-' : '+' }}¥{{ formatYuan((item.payload as ExpenseEntryPayload).amountCents) }}
          </text>
          <view class="i-carbon-trash-can cursor-pointer text-14px text-muted hover:text-red-500" @click="handleDelete(item.id)" />
        </view>
      </view>
    </view>

    <!-- Markdown Summary Modal -->
    <wd-popup
      :model-value="showMdModal"
      position="center"
      :z-index="1100"
      custom-style="width: min(94vw, 600px); border-radius: 16px; overflow: hidden;"
      @close="showMdModal = false"
    >
      <view class="ot-hosp-modal bg-card text-main">
        <view class="border-base flex shrink-0 items-center justify-between border-b px-4 py-3">
          <text class="text-15px text-main font-600">阶段 / 出院病历摘要 (Markdown)</text>
          <view class="i-carbon-close cursor-pointer p-1 text-18px text-muted hover:text-main" @click="showMdModal = false" />
        </view>
        <scroll-view scroll-y class="ot-hosp-modal__scroll">
          <view class="box-border p-4">
            <text class="border-base bg-page block whitespace-pre-wrap border rounded-lg p-3 text-12px text-main leading-relaxed font-mono">
              {{ mdContent }}
            </text>
          </view>
        </scroll-view>
        <view class="border-base flex shrink-0 items-center justify-end gap-2 border-t px-4 py-3 pb-safe">
          <view class="border-base cursor-pointer border rounded-lg px-4 py-1.5 text-12px text-main" @click="showMdModal = false">
            关闭
          </view>
          <view class="cursor-pointer rounded-lg bg-primary px-4 py-1.5 text-12px text-white font-500" @click="handleCopyMd">
            复制全文
          </view>
        </view>
      </view>
    </wd-popup>
  </view>
</template>

<style lang="scss" scoped>
.ot-hosp-modal {
  display: flex;
  flex-direction: column;
  width: 100%;
  max-height: 88vh;
  box-sizing: border-box;
}

.ot-hosp-modal__scroll {
  width: 100%;
  max-height: calc(88vh - 112px);
  min-height: 0;
  box-sizing: border-box;
}
</style>
