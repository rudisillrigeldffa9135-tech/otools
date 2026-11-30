<script lang="ts" setup>
import type {
  EntryType,
  ExpenseEntryPayload,
  ExpenseKind,
  HospitalEntry,
  IoDirection,
  IoEntryPayload,
  LabEntryPayload,
  NursingEntryPayload,
  RoundEntryPayload,
  TalkEntryPayload,
  VitalEntryPayload,
} from '../types'
import { createHospitalEntry, updateHospitalEntry } from '@/api/hospital'
import { toast } from '@/utils/common'
import { todayYmd } from '../calc'
import {
  ENTRY_TYPE_META,
  EXPENSE_CATEGORIES,
  EXPENSE_KIND_OPTIONS,
  IO_IN_CATEGORIES,
  IO_OUT_CATEGORIES,
  NURSING_CATEGORIES,
} from '../presets'

const props = defineProps<{
  visible: boolean
  admissionId: number
  initialType?: EntryType
  initialDirection?: IoDirection
  editingEntry?: HospitalEntry | null
}>()

const emit = defineEmits<{
  close: []
  saved: []
}>()

const entryType = ref<EntryType>('io')
const recDate = ref(todayYmd())
const recTime = ref('08:00')
const saving = ref(false)

// IO fields
const ioDir = ref<IoDirection>('in')
const ioCat = ref('饮水')
const ioMl = ref('')
const ioNote = ref('')

// Vital fields
const tempC = ref('')
const sbp = ref('')
const dbp = ref('')
const hr = ref('')
const spo2 = ref('')
const glucose = ref('')
const painScore = ref('')
const vitalNote = ref('')

// Round fields
const roundDoctor = ref('')
const roundSummary = ref('')
const roundPlan = ref('')
const roundTodos = ref('')

// Talk fields
const talkSpeaker = ref('')
const talkTopic = ref('')
const talkKeyPoints = ref('')
const talkQuestions = ref('')
const talkSigned = ref(false)

// Nursing fields
const nursingCat = ref('翻身拍背')
const nursingDetail = ref('')
const nursingTubeDue = ref('')

// Lab fields
const labItem = ref('')
const labSummary = ref('')
const labAbnormal = ref(false)
const labMetrics = ref('')

// Expense fields
const expKind = ref<ExpenseKind>('charge')
const expYuan = ref('')
const expCat = ref('每日清单')
const expNote = ref('')

function pad2(n: number) {
  return String(n).padStart(2, '0')
}

function setTimeFromUnix(tsSec: number) {
  const d = new Date(tsSec * 1000)
  recDate.value = `${d.getFullYear()}-${pad2(d.getMonth() + 1)}-${pad2(d.getDate())}`
  recTime.value = `${pad2(d.getHours())}:${pad2(d.getMinutes())}`
}

function resetFields() {
  ioDir.value = props.initialDirection || 'in'
  ioCat.value = ioDir.value === 'in' ? '饮水' : '尿量'
  ioMl.value = ''
  ioNote.value = ''

  tempC.value = ''
  sbp.value = ''
  dbp.value = ''
  hr.value = ''
  spo2.value = ''
  glucose.value = ''
  painScore.value = ''
  vitalNote.value = ''

  roundDoctor.value = ''
  roundSummary.value = ''
  roundPlan.value = ''
  roundTodos.value = ''

  talkSpeaker.value = ''
  talkTopic.value = ''
  talkKeyPoints.value = ''
  talkQuestions.value = ''
  talkSigned.value = false

  nursingCat.value = '翻身拍背'
  nursingDetail.value = ''
  nursingTubeDue.value = ''

  labItem.value = ''
  labSummary.value = ''
  labAbnormal.value = false
  labMetrics.value = ''

  expKind.value = 'charge'
  expYuan.value = ''
  expCat.value = '每日清单'
  expNote.value = ''
}

watch(
  () => [props.visible, props.editingEntry, props.initialType, props.initialDirection] as const,
  ([vis, ed, initType]) => {
    if (!vis)
      return
    resetFields()
    if (ed) {
      entryType.value = ed.entryType
      setTimeFromUnix(ed.recordedAt)
      if (ed.entryType === 'io') {
        const p = ed.payload as IoEntryPayload
        ioDir.value = p.direction
        ioCat.value = p.category
        ioMl.value = String(p.volumeMl)
        ioNote.value = p.note || ''
      }
      else if (ed.entryType === 'vital') {
        const p = ed.payload as VitalEntryPayload
        tempC.value = p.tempC != null ? String(p.tempC) : ''
        sbp.value = p.sbp != null ? String(p.sbp) : ''
        dbp.value = p.dbp != null ? String(p.dbp) : ''
        hr.value = p.hr != null ? String(p.hr) : ''
        spo2.value = p.spo2 != null ? String(p.spo2) : ''
        glucose.value = p.glucose != null ? String(p.glucose) : ''
        painScore.value = p.painScore != null ? String(p.painScore) : ''
        vitalNote.value = p.note || ''
      }
      else if (ed.entryType === 'round') {
        const p = ed.payload as RoundEntryPayload
        roundDoctor.value = p.doctor || ''
        roundSummary.value = p.summary || ''
        roundPlan.value = p.plan || ''
        roundTodos.value = (p.todos || []).join('\n')
      }
      else if (ed.entryType === 'talk') {
        const p = ed.payload as TalkEntryPayload
        talkSpeaker.value = p.speaker || ''
        talkTopic.value = p.topic || ''
        talkKeyPoints.value = p.keyPoints || ''
        talkQuestions.value = (p.questions || []).join('\n')
        talkSigned.value = Boolean(p.signedDoc)
      }
      else if (ed.entryType === 'nursing') {
        const p = ed.payload as NursingEntryPayload
        nursingCat.value = p.category || '翻身拍背'
        nursingDetail.value = p.detail || ''
        nursingTubeDue.value = p.tubeDueDate || ''
      }
      else if (ed.entryType === 'lab') {
        const p = ed.payload as LabEntryPayload
        labItem.value = p.itemName || ''
        labSummary.value = p.summary || ''
        labAbnormal.value = Boolean(p.abnormalFlag)
        labMetrics.value = p.metricsText || ''
      }
      else if (ed.entryType === 'expense') {
        const p = ed.payload as ExpenseEntryPayload
        expKind.value = p.kind
        expYuan.value = (p.amountCents / 100).toFixed(2)
        expCat.value = p.category || '每日清单'
        expNote.value = p.note || ''
      }
    }
    else {
      entryType.value = initType || 'io'
      setTimeFromUnix(Math.floor(Date.now() / 1000))
    }
  },
  { immediate: true },
)

function parseNum(s: string): number | null {
  const t = s.trim()
  if (!t)
    return null
  const n = Number(t)
  return Number.isFinite(n) ? n : null
}

function resolveRecordedAt(): number {
  const [y, m, d] = recDate.value.split('-').map(Number)
  const [hh, mm] = recTime.value.split(':').map(Number)
  return Math.floor(new Date(y, m - 1, d, hh || 0, mm || 0, 0).getTime() / 1000)
}

function buildPayload(): any | null {
  if (entryType.value === 'io') {
    const ml = Math.round(Number(ioMl.value) || 0)
    if (ml <= 0) {
      toast('请输入大于 0 的毫升数')
      return null
    }
    return {
      direction: ioDir.value,
      category: ioCat.value,
      volumeMl: ml,
      note: ioNote.value.trim() || undefined,
    } satisfies IoEntryPayload
  }
  if (entryType.value === 'vital') {
    const p: VitalEntryPayload = {
      tempC: parseNum(tempC.value),
      sbp: parseNum(sbp.value),
      dbp: parseNum(dbp.value),
      hr: parseNum(hr.value),
      spo2: parseNum(spo2.value),
      glucose: parseNum(glucose.value),
      painScore: parseNum(painScore.value),
      note: vitalNote.value.trim() || undefined,
    }
    const hasAny = p.tempC != null || p.sbp != null || p.dbp != null || p.hr != null || p.spo2 != null || p.glucose != null || p.painScore != null
    if (!hasAny) {
      toast('请至少填写一项生命体征指标')
      return null
    }
    return p
  }
  if (entryType.value === 'round') {
    if (!roundSummary.value.trim()) {
      toast('请填写查房结论或医嘱调整摘要')
      return null
    }
    return {
      doctor: roundDoctor.value.trim(),
      summary: roundSummary.value.trim(),
      plan: roundPlan.value.trim() || undefined,
      todos: roundTodos.value.split('\n').map(s => s.trim()).filter(Boolean),
    } satisfies RoundEntryPayload
  }
  if (entryType.value === 'talk') {
    if (!talkTopic.value.trim() || !talkKeyPoints.value.trim()) {
      toast('请填写谈话主题与核心要点')
      return null
    }
    return {
      speaker: talkSpeaker.value.trim(),
      topic: talkTopic.value.trim(),
      keyPoints: talkKeyPoints.value.trim(),
      questions: talkQuestions.value.split('\n').map(s => s.trim()).filter(Boolean),
      signedDoc: talkSigned.value,
    } satisfies TalkEntryPayload
  }
  if (entryType.value === 'nursing') {
    if (!nursingDetail.value.trim()) {
      toast('请填写护理操作或观察详情')
      return null
    }
    return {
      category: nursingCat.value,
      detail: nursingDetail.value.trim(),
      tubeDueDate: nursingTubeDue.value || undefined,
    } satisfies NursingEntryPayload
  }
  if (entryType.value === 'lab') {
    if (!labItem.value.trim() || !labSummary.value.trim()) {
      toast('请填写检查项目与结果摘要')
      return null
    }
    return {
      itemName: labItem.value.trim(),
      summary: labSummary.value.trim(),
      abnormalFlag: labAbnormal.value,
      metricsText: labMetrics.value.trim() || undefined,
    } satisfies LabEntryPayload
  }
  const yuan = Number(expYuan.value)
  if (!Number.isFinite(yuan) || yuan <= 0) {
    toast('请输入有效金额')
    return null
  }
  return {
    kind: expKind.value,
    amountCents: Math.round(yuan * 100),
    category: expCat.value,
    note: expNote.value.trim() || undefined,
  } satisfies ExpenseEntryPayload
}

async function handleSave() {
  const payload = buildPayload()
  if (!payload)
    return
  saving.value = true
  try {
    const recordedAt = resolveRecordedAt()
    if (props.editingEntry) {
      await updateHospitalEntry(props.editingEntry.id, { recordedAt, payload })
      toast('已更新记录')
    }
    else {
      await createHospitalEntry({
        admissionId: props.admissionId,
        entryType: entryType.value,
        recordedAt,
        payload,
      })
      toast('已保存记录')
    }
    emit('saved')
    emit('close')
  }
  catch (e: any) {
    toast(e?.message || '保存失败')
  }
  finally {
    saving.value = false
  }
}

const ALL_TYPES = Object.entries(ENTRY_TYPE_META) as Array<[EntryType, { label: string, icon: string, color: string }]>
</script>

<template>
  <wd-popup
    :model-value="visible"
    position="center"
    :z-index="1100"
    custom-style="width: min(94vw, 560px); border-radius: 16px; overflow: hidden;"
    @close="emit('close')"
  >
    <view class="ot-hosp-modal bg-card text-main">
      <view class="flex shrink-0 items-center justify-between border-b border-line px-4 py-3.5">
        <text class="text-15px text-main font-600">
          {{ editingEntry ? '编辑临床记录' : '新增临床记录' }}
        </text>
        <view class="i-carbon-close cursor-pointer p-1 text-18px text-muted hover:text-main" @click="emit('close')" />
      </view>

      <scroll-view scroll-y class="ot-hosp-modal__scroll">
        <view class="box-border p-4 space-y-3.5">
          <!-- Type Selector -->
          <view v-if="!editingEntry" class="flex flex-wrap gap-1.5">
            <view
              v-for="[tKey, tMeta] in ALL_TYPES"
              :key="tKey"
              class="flex cursor-pointer items-center gap-1 border rounded-8px px-2.5 py-1.5 text-12px transition-colors"
              :class="entryType === tKey ? 'border-primary bg-primary/10 text-primary font-600' : 'border-line bg-fill text-muted'"
              @click="entryType = tKey"
            >
              <view :class="tMeta.icon" class="text-13px" />
              <text>{{ tMeta.label }}</text>
            </view>
          </view>

          <!-- Date & Time -->
          <view class="grid grid-cols-2 gap-3">
            <view class="min-w-0">
              <text class="ot-hosp-label">发生日期</text>
              <picker mode="date" :value="recDate" @change="(e: any) => { recDate = e.detail?.value || recDate }">
                <view class="ot-hosp-picker">
                  <text>{{ recDate }}</text>
                  <view class="i-carbon-calendar text-14px text-muted" />
                </view>
              </picker>
            </view>
            <view class="min-w-0">
              <text class="ot-hosp-label">发生时刻</text>
              <picker mode="time" :value="recTime" @change="(e: any) => { recTime = e.detail?.value || recTime }">
                <view class="ot-hosp-picker">
                  <text>{{ recTime }}</text>
                  <view class="i-carbon-time text-14px text-muted" />
                </view>
              </picker>
            </view>
          </view>

          <!-- IO Form -->
          <template v-if="entryType === 'io'">
            <view class="box-border h-38px flex items-center border border-line rounded-10px bg-fill p-1 text-12px">
              <view
                class="h-full flex flex-1 cursor-pointer items-center justify-center rounded-7px"
                :class="ioDir === 'in' ? 'bg-sky-500 text-white font-600' : 'text-muted'"
                @click="ioDir = 'in'; ioCat = IO_IN_CATEGORIES[0]"
              >
                入量（摄入/输液）
              </view>
              <view
                class="h-full flex flex-1 cursor-pointer items-center justify-center rounded-7px"
                :class="ioDir === 'out' ? 'bg-amber-500 text-white font-600' : 'text-muted'"
                @click="ioDir = 'out'; ioCat = IO_OUT_CATEGORIES[0]"
              >
                出量（排尿/引流）
              </view>
            </view>
            <view class="flex flex-wrap gap-1.5">
              <view
                v-for="cat in (ioDir === 'in' ? IO_IN_CATEGORIES : IO_OUT_CATEGORIES)"
                :key="cat"
                class="cursor-pointer border rounded-8px px-2.5 py-1 text-12px"
                :class="ioCat === cat ? 'border-primary bg-primary/10 text-primary font-500' : 'border-line bg-fill text-muted'"
                @click="ioCat = cat"
              >
                {{ cat }}
              </view>
            </view>
            <view>
              <text class="ot-hosp-label">容量 (ml) *</text>
              <input v-model="ioMl" type="digit" class="ot-hosp-input" placeholder="如：250" placeholder-class="text-muted">
            </view>
            <view>
              <text class="ot-hosp-label">补充说明（性状/颜色等）</text>
              <input v-model="ioNote" class="ot-hosp-input" placeholder="可选，如：淡黄色清亮" placeholder-class="text-muted">
            </view>
          </template>

          <!-- Vital Form -->
          <template v-else-if="entryType === 'vital'">
            <view class="grid grid-cols-2 gap-3">
              <view class="min-w-0">
                <text class="ot-hosp-label">体温 (℃)</text>
                <input v-model="tempC" type="digit" class="ot-hosp-input" placeholder="36.5" placeholder-class="text-muted">
              </view>
              <view class="min-w-0">
                <text class="ot-hosp-label">心率 (次/分)</text>
                <input v-model="hr" type="digit" class="ot-hosp-input" placeholder="78" placeholder-class="text-muted">
              </view>
              <view class="min-w-0">
                <text class="ot-hosp-label">收缩压/高压 (mmHg)</text>
                <input v-model="sbp" type="digit" class="ot-hosp-input" placeholder="120" placeholder-class="text-muted">
              </view>
              <view class="min-w-0">
                <text class="ot-hosp-label">舒张压/低压 (mmHg)</text>
                <input v-model="dbp" type="digit" class="ot-hosp-input" placeholder="80" placeholder-class="text-muted">
              </view>
              <view class="min-w-0">
                <text class="ot-hosp-label">血氧 SpO2 (%)</text>
                <input v-model="spo2" type="digit" class="ot-hosp-input" placeholder="98" placeholder-class="text-muted">
              </view>
              <view class="min-w-0">
                <text class="ot-hosp-label">血糖 (mmol/L)</text>
                <input v-model="glucose" type="digit" class="ot-hosp-input" placeholder="5.6" placeholder-class="text-muted">
              </view>
            </view>
            <view>
              <text class="ot-hosp-label">疼痛评分 (0-10) / 备注</text>
              <view class="flex items-center gap-2">
                <input v-model="painScore" type="digit" class="ot-hosp-input shrink-0 w-24!" placeholder="0~10" placeholder-class="text-muted">
                <input v-model="vitalNote" class="ot-hosp-input min-w-0 flex-1" placeholder="如：术后静息状态" placeholder-class="text-muted">
              </view>
            </view>
          </template>

          <!-- Round Form -->
          <template v-else-if="entryType === 'round'">
            <view>
              <text class="ot-hosp-label">查房医生</text>
              <input v-model="roundDoctor" class="ot-hosp-input" placeholder="如：王主任 / 管床医生" placeholder-class="text-muted">
            </view>
            <view>
              <text class="ot-hosp-label">查房结论与病情评估 *</text>
              <textarea v-model="roundSummary" class="ot-hosp-textarea" placeholder="记录医生对当前病情、切口、化验的判断..." placeholder-class="text-muted" />
            </view>
            <view>
              <text class="ot-hosp-label">下一步诊疗计划</text>
              <input v-model="roundPlan" class="ot-hosp-input" placeholder="如：明日复查血常规，视情况拔引流管" placeholder-class="text-muted">
            </view>
            <view>
              <text class="ot-hosp-label">陪护待办（每行一条）</text>
              <textarea v-model="roundTodos" class="ot-hosp-textarea h-64px!" placeholder="如：明早6点前禁食水&#10;准备腹带" placeholder-class="text-muted" />
            </view>
          </template>

          <!-- Talk Form -->
          <template v-else-if="entryType === 'talk'">
            <view class="grid grid-cols-1 gap-3 sm:grid-cols-2">
              <view class="min-w-0">
                <text class="ot-hosp-label">谈话对象</text>
                <input v-model="talkSpeaker" class="ot-hosp-input" placeholder="如：主刀医生 / 护士长" placeholder-class="text-muted">
              </view>
              <view class="min-w-0">
                <text class="ot-hosp-label">谈话主题 *</text>
                <input v-model="talkTopic" class="ot-hosp-input" placeholder="如：术前谈话 / 病情沟通" placeholder-class="text-muted">
              </view>
            </view>
            <view>
              <text class="ot-hosp-label">谈话核心要点与风险告知 *</text>
              <textarea v-model="talkKeyPoints" class="ot-hosp-textarea" placeholder="记录医生交代的关键风险、预后、自费项目等..." placeholder-class="text-muted" />
            </view>
            <view>
              <text class="ot-hosp-label">家属提问 / 后续待确认问题（每行一条）</text>
              <textarea v-model="talkQuestions" class="ot-hosp-textarea h-64px!" placeholder="提前记下想问医生的问题..." placeholder-class="text-muted" />
            </view>
            <view class="flex cursor-pointer items-center gap-2 text-12px text-main" @click="talkSigned = !talkSigned">
              <view :class="talkSigned ? 'i-carbon-checkbox-checked-filled text-primary' : 'i-carbon-checkbox text-muted'" class="text-16px" />
              <text>已签署知情同意书 / 相关文书</text>
            </view>
          </template>

          <!-- Nursing Form -->
          <template v-else-if="entryType === 'nursing'">
            <view class="flex flex-wrap gap-1.5">
              <view
                v-for="cat in NURSING_CATEGORIES"
                :key="cat"
                class="cursor-pointer border rounded-8px px-2.5 py-1 text-12px"
                :class="nursingCat === cat ? 'border-primary bg-primary/10 text-primary font-500' : 'border-line bg-fill text-muted'"
                @click="nursingCat = cat"
              >
                {{ cat }}
              </view>
            </view>
            <view>
              <text class="ot-hosp-label">护理操作与观察详情 *</text>
              <textarea v-model="nursingDetail" class="ot-hosp-textarea" placeholder="如：更换敷料，切口无红肿渗液；协助翻身拍背..." placeholder-class="text-muted" />
            </view>
            <view>
              <text class="ot-hosp-label">管道/留置针到期更换日（可选）</text>
              <picker mode="date" :value="nursingTubeDue" @change="(e: any) => { nursingTubeDue = e.detail?.value || '' }">
                <view class="ot-hosp-picker">
                  <text :class="nursingTubeDue ? 'text-main' : 'text-muted'">{{ nursingTubeDue || '未设置' }}</text>
                  <view class="i-carbon-calendar text-14px text-muted" />
                </view>
              </picker>
            </view>
          </template>

          <!-- Lab Form -->
          <template v-else-if="entryType === 'lab'">
            <view>
              <text class="ot-hosp-label">检查 / 检验项目 *</text>
              <input v-model="labItem" class="ot-hosp-input" placeholder="如：血常规 + CRP / 腹部CT" placeholder-class="text-muted">
            </view>
            <view>
              <text class="ot-hosp-label">结果摘要 *</text>
              <textarea v-model="labSummary" class="ot-hosp-textarea" placeholder="如：白细胞降至正常，CRP 12mg/L" placeholder-class="text-muted" />
            </view>
            <view>
              <text class="ot-hosp-label">关键数值记录（可选）</text>
              <input v-model="labMetrics" class="ot-hosp-input" placeholder="如：WBC 8.2 / Hb 118 / K+ 4.1" placeholder-class="text-muted">
            </view>
            <view class="flex cursor-pointer items-center gap-2 text-12px text-main" @click="labAbnormal = !labAbnormal">
              <view :class="labAbnormal ? 'i-carbon-checkbox-checked-filled text-amber-500' : 'i-carbon-checkbox text-muted'" class="text-16px" />
              <text>存在异常提示（需重点关注）</text>
            </view>
          </template>

          <!-- Expense Form -->
          <template v-else-if="entryType === 'expense'">
            <view class="box-border h-38px flex items-center border border-line rounded-10px bg-fill p-1 text-12px">
              <view
                v-for="opt in EXPENSE_KIND_OPTIONS"
                :key="opt.value"
                class="h-full flex flex-1 cursor-pointer items-center justify-center rounded-7px"
                :class="expKind === opt.value ? 'bg-card text-primary font-600 shadow-sm' : 'text-muted'"
                @click="expKind = opt.value"
              >
                {{ opt.label }}
              </view>
            </view>
            <view class="grid grid-cols-1 gap-3 sm:grid-cols-2">
              <view class="min-w-0">
                <text class="ot-hosp-label">金额 (元) *</text>
                <input v-model="expYuan" type="digit" class="ot-hosp-input" placeholder="0.00" placeholder-class="text-muted">
              </view>
              <view class="min-w-0">
                <text class="ot-hosp-label">分类</text>
                <picker mode="selector" :range="EXPENSE_CATEGORIES" :value="Math.max(0, EXPENSE_CATEGORIES.indexOf(expCat))" @change="(e: any) => { expCat = EXPENSE_CATEGORIES[Number(e.detail?.value ?? 0)] }">
                  <view class="ot-hosp-picker">
                    <text class="truncate">{{ expCat }}</text>
                    <view class="i-carbon-chevron-down shrink-0 text-14px text-muted" />
                  </view>
                </picker>
              </view>
            </view>
            <view>
              <text class="ot-hosp-label">备注</text>
              <input v-model="expNote" class="ot-hosp-input" placeholder="如：微信缴费 / 医保统筹后自付" placeholder-class="text-muted">
            </view>
          </template>
        </view>
      </scroll-view>

      <view class="flex shrink-0 items-center justify-end gap-2 border-t border-line px-4 py-3 pb-safe">
        <view class="cursor-pointer border border-line rounded-10px px-4 py-1.5 text-12px text-main" @click="emit('close')">
          取消
        </view>
        <view
          class="cursor-pointer rounded-10px bg-primary px-4 py-1.5 text-12px text-white font-500"
          :class="{ 'opacity-50': saving }"
          @click="handleSave"
        >
          {{ saving ? '保存中...' : '保存记录' }}
        </view>
      </view>
    </view>
  </wd-popup>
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

.ot-hosp-label {
  display: block;
  margin-bottom: 5px;
  font-size: 11px;
  color: var(--ot-text-3);
}

.ot-hosp-input,
.ot-hosp-picker {
  display: flex;
  align-items: center;
  justify-content: space-between;
  width: 100%;
  height: 38px;
  padding: 0 12px;
  box-sizing: border-box;
  border-radius: 10px;
  font-size: 13px;
  color: var(--ot-text);
  background: var(--ot-fill);
  border: 1px solid var(--ot-border);
}

.ot-hosp-textarea {
  width: 100%;
  height: 76px;
  padding: 10px 12px;
  box-sizing: border-box;
  border-radius: 10px;
  font-size: 13px;
  line-height: 1.5;
  color: var(--ot-text);
  background: var(--ot-fill);
  border: 1px solid var(--ot-border);
}
</style>
