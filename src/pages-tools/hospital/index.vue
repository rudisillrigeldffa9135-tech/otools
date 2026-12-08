<script lang="ts" setup>
import type {
  EntryType,
  HospitalAdmission,
  HospitalEntry,
  HospitalMedication,
  HospitalMedLog,
  HospitalPreset,
  IoDirection,
} from './types'
import { deleteAdmission, getHospitalOverview } from '@/api/hospital'
import { copyText, toast } from '@/utils/common'
import {
  buildHandoffMarkdown,
  calcHospitalDays,
  calcPostOpDays,
  extractPendingReminders,
  resolveIoWindow,
  summarizeIoEntries,
  todayYmd,
} from './calc'
import HospAdmissionModal from './components/hosp-admission-modal.vue'
import HospExpensePanel from './components/hosp-expense-panel.vue'
import HospIoPanel from './components/hosp-io-panel.vue'
import HospLabPanel from './components/hosp-lab-panel.vue'
import HospLogsPanel from './components/hosp-logs-panel.vue'
import HospMedPanel from './components/hosp-med-panel.vue'
import HospRecordModal from './components/hosp-record-modal.vue'
import HospVitalsPanel from './components/hosp-vitals-panel.vue'

definePage({
  style: { navigationBarTitleText: '住院记录' },
})

const loading = ref(false)
const admissions = ref<HospitalAdmission[]>([])
const activeAdmissionId = ref<number | null>(null)
const entries = ref<HospitalEntry[]>([])
const medications = ref<HospitalMedication[]>([])
const medLogs = ref<HospitalMedLog[]>([])
const presets = ref<HospitalPreset[]>([])

const activeTab = ref<'io' | 'lab' | 'meds' | 'vitals' | 'logs' | 'expense'>('io')

const showAdmModal = ref(false)
const editingAdm = ref<HospitalAdmission | null>(null)

const showRecordModal = ref(false)
const recordInitType = ref<EntryType>('io')
const recordInitDir = ref<IoDirection>('in')
const editingEntry = ref<HospitalEntry | null>(null)
const copyFromEntry = ref<HospitalEntry | null>(null)

const activeAdm = computed(() => admissions.value.find(a => a.id === activeAdmissionId.value) || null)
const hospDays = computed(() => activeAdm.value ? calcHospitalDays(activeAdm.value.admitDate, activeAdm.value.dischargeDate) : 0)
const postOpDays = computed(() => activeAdm.value ? calcPostOpDays(activeAdm.value.surgeryDate) : null)

const todayIo = computed(() => {
  const now = new Date()
  const anchor = now.getHours() < 7
    ? todayYmd(new Date(now.getFullYear(), now.getMonth(), now.getDate() - 1).getTime())
    : todayYmd(now.getTime())
  const win = resolveIoWindow('clinical7', anchor)
  return summarizeIoEntries(entries.value, win.startSec, win.endSec)
})

const todayMedCheckCount = computed(() => {
  const now = new Date()
  const startSec = Math.floor(new Date(now.getFullYear(), now.getMonth(), now.getDate(), 0, 0, 0).getTime() / 1000)
  return medLogs.value.filter(l => l.takenAt >= startSec).length
})

const pendingReminders = computed(() => extractPendingReminders(entries.value))
const showReminders = ref(true)

function copyHandoffBrief() {
  if (!activeAdm.value)
    return
  const text = buildHandoffMarkdown(activeAdm.value, entries.value, medications.value, medLogs.value)
  copyText(text)
}

const TABS = [
  { id: 'io' as const, label: '出入量', icon: 'i-carbon-rain-drop' },
  { id: 'lab' as const, label: '血象检验', icon: 'i-carbon-microscope' },
  { id: 'meds' as const, label: '用药医嘱', icon: 'i-carbon-medication' },
  { id: 'vitals' as const, label: '生命体征', icon: 'i-carbon-activity' },
  { id: 'logs' as const, label: '查房谈话护理', icon: 'i-carbon-stethoscope' },
  { id: 'expense' as const, label: '费用与小结', icon: 'i-carbon-currency' },
]

async function loadOverview(targetId?: number | null) {
  loading.value = true
  try {
    const res = await getHospitalOverview(targetId ?? activeAdmissionId.value)
    admissions.value = res.admissions
    activeAdmissionId.value = res.activeAdmissionId
    entries.value = res.entries
    medications.value = res.medications
    medLogs.value = res.medLogs
    presets.value = res.presets || []
  }
  catch (e: any) {
    toast(e?.message || '加载失败')
  }
  finally {
    loading.value = false
  }
}

onMounted(() => {
  loadOverview()
})

function openNewAdm() {
  editingAdm.value = null
  showAdmModal.value = true
}

function openEditAdm(adm: HospitalAdmission) {
  editingAdm.value = adm
  showAdmModal.value = true
}

function handleDeleteAdm(adm: HospitalAdmission) {
  uni.showModal({
    title: '删除住院周期',
    content: `确定删除「${adm.patientName}（${adm.admitDate}）」及其所有住院记录与照片吗？`,
    success: async (res) => {
      if (!res.confirm)
        return
      await deleteAdmission(adm.id)
      toast('已删除')
      if (activeAdmissionId.value === adm.id)
        activeAdmissionId.value = null
      await loadOverview(null)
    },
  })
}

function openQuickRecord(type: EntryType, direction: IoDirection = 'in') {
  editingEntry.value = null
  copyFromEntry.value = null
  recordInitType.value = type
  recordInitDir.value = direction
  showRecordModal.value = true
}

function openEditEntry(entry: HospitalEntry) {
  editingEntry.value = entry
  copyFromEntry.value = null
  recordInitType.value = entry.entryType
  showRecordModal.value = true
}

function openCopyEntry(entry: HospitalEntry) {
  editingEntry.value = null
  copyFromEntry.value = entry
  recordInitType.value = entry.entryType
  showRecordModal.value = true
}

function onPickAdmission(e: any) {
  const idx = Number(e.detail?.value ?? 0)
  const picked = admissions.value[idx]
  if (picked && picked.id !== activeAdmissionId.value) {
    activeAdmissionId.value = picked.id
    loadOverview(picked.id)
  }
}
</script>

<template>
  <ot-tool-layout :max-width="1040">
    <!-- Empty State -->
    <view
      v-if="admissions.length === 0 && !loading"
      class="flex flex-col items-center justify-center gap-4 border border-line rounded-14px border-dashed bg-card p-10 text-center"
    >
      <view class="rounded-full p-4" style="background: rgba(79, 110, 247, 0.12); color: var(--wot-color-theme, #4f6ef7);">
        <view class="i-carbon-hospital-bed text-32px" />
      </view>
      <view class="max-w-420px space-y-1.5">
        <text class="block text-15px text-main font-600">开始记录住院陪护全周期</text>
        <text class="block text-12px text-muted">
          支持住院/术后天数计算、24小时出入量平衡、血象检验趋势、用药打卡、查房谈话护理纪要及拍照压缩归档。
        </text>
      </view>
      <view class="ot-btn-primary px-4! py-2!" @click="openNewAdm">
        <view class="i-carbon-add text-15px" />
        <text>新建住院周期</text>
      </view>
    </view>

    <!-- Main Workspace -->
    <view v-else-if="activeAdm" class="space-y-3">
      <!-- Admission Header Card -->
      <view class="border border-line rounded-14px bg-card p-4 space-y-3">
        <view class="flex flex-wrap items-center justify-between gap-2">
          <view class="min-w-0 flex flex-wrap items-center gap-2">
            <picker
              mode="selector"
              :range="admissions.map(a => `${a.patientName} · ${a.admitDate} (${a.status === 'admitted' ? '住院中' : '已出院'})`)"
              :value="Math.max(0, admissions.findIndex(a => a.id === activeAdm?.id))"
              @change="onPickAdmission"
            >
              <view class="flex cursor-pointer items-center gap-1.5 border border-line rounded-10px bg-fill px-3 py-1.5 text-13px text-main font-600">
                <text class="truncate">{{ activeAdm.patientName }}</text>
                <view class="i-carbon-chevron-down shrink-0 text-14px text-muted" />
              </view>
            </picker>

            <text
              class="rounded-md px-2 py-0.5 text-11px font-600"
              :style="activeAdm.status === 'admitted'
                ? { background: 'rgba(16, 185, 129, 0.14)', color: '#059669' }
                : { background: 'var(--ot-fill)', color: 'var(--ot-text-3)' }"
            >
              {{ activeAdm.status === 'admitted' ? `住院第 ${hospDays} 天` : `已出院 · 共 ${hospDays} 天` }}
            </text>

            <text
              v-if="postOpDays !== null"
              class="rounded-md px-2 py-0.5 text-11px font-600"
              style="background: rgba(245, 158, 11, 0.14); color: #d97706;"
            >
              术后第 {{ postOpDays }} 天
            </text>
          </view>

          <view class="flex shrink-0 items-center gap-2 text-12px">
            <view
              class="cursor-pointer border border-line rounded-8px bg-fill px-2.5 py-1 text-primary font-500"
              @click="openNewAdm"
            >
              + 新周期
            </view>
            <view class="i-carbon-edit cursor-pointer p-1 text-16px text-muted hover:text-main" @click="openEditAdm(activeAdm)" />
            <view class="i-carbon-trash-can cursor-pointer p-1 text-16px text-muted hover:text-red-500" @click="handleDeleteAdm(activeAdm)" />
          </view>
        </view>

        <view class="flex flex-wrap gap-x-4 gap-y-1 text-12px text-muted">
          <text v-if="activeAdm.hospital || activeAdm.department">
            {{ activeAdm.hospital }}{{ activeAdm.department ? ` · ${activeAdm.department}` : '' }}{{ activeAdm.bedNo ? ` · ${activeAdm.bedNo}` : '' }}
          </text>
          <text v-if="activeAdm.doctor">主治：{{ activeAdm.doctor }}</text>
          <text>入院：{{ activeAdm.admitDate }}{{ activeAdm.dischargeDate ? ` ~ ${activeAdm.dischargeDate}` : '' }}</text>
          <text v-if="activeAdm.diagnosis" class="text-main font-500">诊断：{{ activeAdm.diagnosis }}</text>
        </view>

        <!-- Bedside Quick Actions -->
        <view class="grid grid-cols-2 gap-2 pt-1 sm:grid-cols-5">
          <view
            class="flex cursor-pointer items-center justify-center gap-1.5 border border-line rounded-10px bg-fill py-2 text-12px text-main font-500 hover:border-sky-500/50"
            @click="openQuickRecord('io', 'in')"
          >
            <view class="h-2 w-2 rounded-full" style="background: #0ea5e9;" />
            <text>记入量</text>
          </view>
          <view
            class="flex cursor-pointer items-center justify-center gap-1.5 border border-line rounded-10px bg-fill py-2 text-12px text-main font-500 hover:border-amber-500/50"
            @click="openQuickRecord('io', 'out')"
          >
            <view class="h-2 w-2 rounded-full" style="background: #f59e0b;" />
            <text>记出量</text>
          </view>
          <view
            class="flex cursor-pointer items-center justify-center gap-1.5 border border-line rounded-10px bg-fill py-2 text-12px text-main font-500 hover:border-amber-500/50"
            @click="openQuickRecord('lab')"
          >
            <view class="h-2 w-2 rounded-full" style="background: #f97316;" />
            <text>记血象检验</text>
          </view>
          <view
            class="flex cursor-pointer items-center justify-center gap-1.5 border border-line rounded-10px bg-fill py-2 text-12px text-main font-500 hover:border-rose-500/50"
            @click="openQuickRecord('vital')"
          >
            <view class="h-2 w-2 rounded-full" style="background: #ef4444;" />
            <text>记体征</text>
          </view>
          <view
            class="col-span-2 flex cursor-pointer items-center justify-center gap-1.5 border border-line rounded-10px bg-fill py-2 text-12px text-main font-500 sm:col-span-1 hover:border-primary/50"
            @click="openQuickRecord('round')"
          >
            <view class="h-2 w-2 rounded-full" style="background: var(--wot-color-theme, #4f6ef7);" />
            <text>记查房/谈话</text>
          </view>
        </view>
        <!-- Today Bedside Strip -->
        <view class="flex flex-wrap items-center justify-between gap-2 rounded-10px bg-fill px-3 py-2 text-11px">
          <view class="flex flex-wrap items-center gap-x-3 gap-y-1 text-muted">
            <text>
              班次出入量：<text class="text-main font-600">+{{ todayIo.inTotalMl }} / -{{ todayIo.outTotalMl }}ml</text>
              （净 <text :style="{ color: todayIo.netMl >= 0 ? '#0ea5e9' : '#f59e0b' }">{{ todayIo.netMl >= 0 ? '+' : '' }}{{ todayIo.netMl }}</text>ml）
            </text>
            <text v-if="medications.some(m => m.active)">
              今日用药打卡：<text class="text-main font-600">{{ todayMedCheckCount }} 次</text>
            </text>
          </view>
          <view
            class="flex shrink-0 cursor-pointer items-center gap-1 rounded-6px bg-card px-2 py-1 text-primary font-600"
            @click="copyHandoffBrief"
          >
            <view class="i-carbon-copy text-12px" />
            <text>复制交接简报</text>
          </view>
        </view>
      </view>

      <!-- Pending Reminders Banner -->
      <view
        v-if="pendingReminders.length > 0"
        class="border border-amber-500/30 rounded-12px bg-amber-500/8 px-3.5 py-2.5"
      >
        <view class="flex items-center justify-between gap-2">
          <view class="flex items-center gap-1.5 text-12px font-600" style="color: #d97706;">
            <view class="i-carbon-warning-alt text-14px" />
            <text>陪护提醒与待办 ({{ pendingReminders.length }})</text>
          </view>
          <text class="cursor-pointer text-11px text-muted" @click="showReminders = !showReminders">
            {{ showReminders ? '收起' : '展开' }}
          </text>
        </view>
        <view v-if="showReminders" class="mt-2 space-y-1">
          <view
            v-for="rem in pendingReminders.slice(0, 5)"
            :key="rem.id"
            class="flex cursor-pointer items-center justify-between gap-2 rounded-8px bg-card/80 px-2.5 py-1.5 text-11px"
            @click="activeTab = 'logs'"
          >
            <view class="min-w-0 flex items-center gap-1.5">
              <text
                class="shrink-0 rounded px-1.5 py-0.5 text-10px font-600"
                :style="rem.urgent
                  ? { background: 'rgba(239, 68, 68, 0.14)', color: '#ef4444' }
                  : { background: 'rgba(245, 158, 11, 0.14)', color: '#d97706' }"
              >
                {{ rem.kind === 'tube' ? (rem.daysLeft! <= 0 ? '已到期' : `${rem.daysLeft}天后到期`) : (rem.kind === 'todo' ? '待办' : '待提问') }}
              </text>
              <text class="truncate text-main font-500">{{ rem.title }}</text>
            </view>
            <text class="shrink-0 text-10px text-muted">{{ rem.detail }}</text>
          </view>
        </view>
      </view>

      <!-- Tabs -->
      <view class="max-w-full flex flex-wrap items-center gap-1 border border-line rounded-12px bg-card p-1">
        <view
          v-for="tab in TABS"
          :key="tab.id"
          class="flex shrink-0 cursor-pointer items-center gap-1.5 whitespace-nowrap rounded-8px px-3 py-1.5 text-12px transition-colors"
          :style="activeTab === tab.id
            ? { background: 'var(--wot-color-theme, #4f6ef7)', color: '#ffffff', fontWeight: '600' }
            : { color: 'var(--ot-text-2)' }"
          @click="activeTab = tab.id"
        >
          <view :class="tab.icon" class="text-14px" />
          <text>{{ tab.label }}</text>
        </view>
      </view>

      <!-- Tab Panels -->
      <HospIoPanel
        v-if="activeTab === 'io'"
        :admission-id="activeAdm.id"
        :entries="entries"
        :presets="presets"
        @changed="loadOverview()"
        @add-custom="dir => openQuickRecord('io', dir)"
        @edit="openEditEntry"
        @copy="openCopyEntry"
      />
      <HospLabPanel
        v-else-if="activeTab === 'lab'"
        :entries="entries"
        @add-lab="openQuickRecord('lab')"
        @edit="openEditEntry"
        @copy="openCopyEntry"
        @changed="loadOverview()"
      />
      <HospMedPanel
        v-else-if="activeTab === 'meds'"
        :admission-id="activeAdm.id"
        :medications="medications"
        :med-logs="medLogs"
        @changed="loadOverview()"
      />
      <HospVitalsPanel
        v-else-if="activeTab === 'vitals'"
        :entries="entries"
        @add-vital="openQuickRecord('vital')"
        @edit="openEditEntry"
        @copy="openCopyEntry"
        @changed="loadOverview()"
      />
      <HospLogsPanel
        v-else-if="activeTab === 'logs'"
        :entries="entries"
        @add-log="t => openQuickRecord(t)"
        @edit="openEditEntry"
        @copy="openCopyEntry"
        @changed="loadOverview()"
      />
      <HospExpensePanel
        v-else-if="activeTab === 'expense'"
        :admission="activeAdm"
        :entries="entries"
        :medications="medications"
        @add-expense="openQuickRecord('expense')"
        @edit="openEditEntry"
        @copy="openCopyEntry"
        @changed="loadOverview()"
      />
    </view>

    <!-- Modals -->
    <HospAdmissionModal
      :visible="showAdmModal"
      :editing="editingAdm"
      @close="showAdmModal = false"
      @saved="id => loadOverview(id)"
    />

    <HospRecordModal
      v-if="activeAdm"
      :visible="showRecordModal"
      :admission-id="activeAdm.id"
      :initial-type="recordInitType"
      :initial-direction="recordInitDir"
      :editing-entry="editingEntry"
      :copy-from-entry="copyFromEntry"
      :presets="presets"
      @close="showRecordModal = false"
      @saved="loadOverview()"
      @preset-changed="loadOverview()"
    />
  </ot-tool-layout>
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
