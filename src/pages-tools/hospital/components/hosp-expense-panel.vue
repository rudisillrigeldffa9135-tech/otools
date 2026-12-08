<script lang="ts" setup>
import type { ExpenseEntryPayload, HospitalAdmission, HospitalEntry, HospitalMedication } from '../types'
import { deleteHospitalEntry, purgeAdmissionImages } from '@/api/hospital'
import { copyText, toast } from '@/utils/common'
import { downloadBlobH5 } from '@/utils/download'
import { buildHospitalMarkdown, calcHospitalDays, formatDateTime, formatYuan, summarizeExpenses, summarizeExpensesByCategory } from '../calc'
import { EXPENSE_KIND_OPTIONS } from '../presets'
import HospPhotoStrip from './hosp-photo-strip.vue'

const props = defineProps<{
  admission: HospitalAdmission
  entries: HospitalEntry[]
  medications: HospitalMedication[]
}>()

const emit = defineEmits<{
  addExpense: []
  edit: [entry: HospitalEntry]
  copy: [entry: HospitalEntry]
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
const categoryBreakdown = computed(() => summarizeExpensesByCategory(props.entries))
const hospDays = computed(() => Math.max(1, calcHospitalDays(props.admission.admitDate, props.admission.dischargeDate)))
const dailyAvgCents = computed(() => Math.round(summary.value.chargeCents / hospDays.value))
const totalPhotoCount = computed(() => props.entries.reduce((acc, e) => acc + ((e.payload as any)?.attachments?.length || 0), 0))

function openSummary() {
  mdContent.value = buildHospitalMarkdown(props.admission, props.entries, props.medications)
  showMdModal.value = true
}

function handleCopyMd() {
  copyText(mdContent.value)
}

function handleDownloadMd() {
  // #ifdef H5
  const safeName = (props.admission.patientName || '住院记录').replace(/[\\/:*?"<>|]/g, '_')
  downloadBlobH5(
    new Blob([mdContent.value], { type: 'text/markdown;charset=utf-8' }),
    `${safeName}-${props.admission.admitDate}.md`,
  )
  // #endif
  // #ifndef H5
  copyText(mdContent.value)
  // #endif
}

function handlePurgePhotos() {
  uni.showModal({
    title: '清理本周期照片释放 R2',
    content: `确定清理本住院周期的全部 ${totalPhotoCount.value} 张照片附件吗？（文字、数值与检验指标均会保留）`,
    success: async (res) => {
      if (!res.confirm)
        return
      const r = await purgeAdmissionImages(props.admission.id)
      toast(`已清理 ${r.purged} 张照片`)
      emit('changed')
    },
  })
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
    <view class="border border-line rounded-14px bg-card p-4 space-y-3">
      <view class="flex flex-wrap items-center justify-between gap-2">
        <text class="text-14px text-main font-600">住院费用与押金台账</text>
        <view class="flex flex-wrap items-center gap-2">
          <view
            v-if="totalPhotoCount > 0"
            class="cursor-pointer border border-line rounded-10px bg-fill px-2.5 py-1.5 text-11px text-muted hover:text-red-500"
            @click="handlePurgePhotos"
          >
            清理照片 ({{ totalPhotoCount }})
          </view>
          <view
            class="flex cursor-pointer items-center gap-1 border border-line rounded-10px bg-fill px-2.5 py-1.5 text-12px text-main"
            @click="openSummary"
          >
            <view class="i-carbon-document-export text-14px text-primary" />
            <text>生成病历小结</text>
          </view>
          <view class="ot-btn-primary" @click="emit('addExpense')">
            <view class="i-carbon-add text-15px" />
            <text>记一笔</text>
          </view>
        </view>
      </view>

      <view class="grid grid-cols-3 gap-2.5">
        <view class="rounded-10px bg-fill p-3">
          <text class="block text-11px text-muted">预交押金</text>
          <text class="mt-0.5 block text-16px text-main font-700">¥{{ formatYuan(summary.depositCents) }}</text>
        </view>
        <view class="rounded-10px bg-fill p-3">
          <text class="block text-11px text-muted">累计费用</text>
          <text class="mt-0.5 block text-16px font-700" style="color: #f59e0b;">¥{{ formatYuan(summary.chargeCents) }}</text>
        </view>
        <view class="rounded-10px bg-fill p-3">
          <text class="block text-11px text-muted">押金结余</text>
          <text
            class="mt-0.5 block text-16px font-700"
            :style="{ color: summary.balanceCents >= 0 ? '#10b981' : '#ef4444' }"
          >
            ¥{{ formatYuan(summary.balanceCents) }}
          </text>
        </view>
      </view>

      <view v-if="categoryBreakdown.length > 0" class="border-t border-line/60 pt-3 space-y-2">
        <view class="flex items-center justify-between text-11px text-muted">
          <text class="font-600">费用分类构成</text>
          <text>日均约 ¥{{ formatYuan(dailyAvgCents) }}/天（按 {{ hospDays }} 天）</text>
        </view>
        <view class="grid grid-cols-1 gap-1.5 sm:grid-cols-2">
          <view v-for="cat in categoryBreakdown" :key="cat.category" class="rounded-8px bg-fill px-2.5 py-1.5 text-11px">
            <view class="flex items-center justify-between">
              <text class="text-main font-500">{{ cat.category }}</text>
              <text class="text-muted">¥{{ formatYuan(cat.cents) }} ({{ cat.ratio }}%)</text>
            </view>
            <view class="mt-1 h-3px overflow-hidden rounded-full bg-card">
              <view class="h-full rounded-full" style="background: var(--wot-color-theme, #4f6ef7);" :style="{ width: `${cat.ratio}%` }" />
            </view>
          </view>
        </view>
      </view>
    </view>

    <!-- List -->
    <view class="border border-line rounded-14px bg-card p-4 space-y-2">
      <text class="block text-12px text-muted font-600">费用明细 ({{ expenseEntries.length }})</text>
      <view v-if="expenseEntries.length === 0" class="py-8 text-center text-12px text-muted">
        暂无押金或费用记录
      </view>
      <view
        v-for="item in expenseEntries"
        :key="item.id"
        class="rounded-10px bg-fill px-3 py-2.5 text-12px space-y-1.5"
      >
        <view class="flex items-center justify-between gap-2">
          <view class="min-w-0 flex flex-1 cursor-pointer" @click="emit('edit', item)">
            <view class="flex items-center gap-1.5">
              <text
                class="rounded-md px-1.5 py-0.5 text-10px font-600"
                style="background: rgba(79, 110, 247, 0.12); color: var(--wot-color-theme, #4f6ef7);"
              >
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
              :style="{ color: (item.payload as ExpenseEntryPayload).kind === 'charge' ? '#d97706' : '#059669' }"
            >
              {{ (item.payload as ExpenseEntryPayload).kind === 'charge' ? '-' : '+' }}¥{{ formatYuan((item.payload as ExpenseEntryPayload).amountCents) }}
            </text>
            <text class="cursor-pointer text-11px text-muted hover:text-primary" @click="emit('copy', item)">复用</text>
            <view class="i-carbon-trash-can cursor-pointer text-14px text-muted hover:text-red-500" @click="handleDelete(item.id)" />
          </view>
        </view>
        <HospPhotoStrip :attachments="(item.payload as ExpenseEntryPayload).attachments" />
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
        <view class="flex shrink-0 items-center justify-between border-b border-line px-4 py-3.5">
          <text class="text-15px text-main font-600">阶段 / 出院病历摘要 (Markdown)</text>
          <view class="i-carbon-close cursor-pointer p-1 text-18px text-muted hover:text-main" @click="showMdModal = false" />
        </view>
        <scroll-view scroll-y class="ot-hosp-modal__scroll">
          <view class="box-border p-4">
            <text class="block whitespace-pre-wrap border border-line rounded-10px bg-fill p-3 text-12px text-main leading-relaxed font-mono">
              {{ mdContent }}
            </text>
          </view>
        </scroll-view>
        <view class="flex shrink-0 items-center justify-end gap-2 border-t border-line px-4 py-3 pb-safe">
          <view class="cursor-pointer border border-line rounded-10px px-4 py-1.5 text-12px text-main" @click="showMdModal = false">
            关闭
          </view>
          <!-- #ifdef H5 -->
          <view class="cursor-pointer border border-line rounded-10px bg-fill px-4 py-1.5 text-12px text-main" @click="handleDownloadMd">
            导出 .md
          </view>
          <!-- #endif -->
          <view class="ot-btn-primary px-4! py-1.5!" @click="handleCopyMd">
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
  max-height: calc(88vh - 116px);
  min-height: 0;
  box-sizing: border-box;
}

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
