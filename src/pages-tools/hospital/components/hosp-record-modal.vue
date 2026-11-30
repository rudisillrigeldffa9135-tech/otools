<script lang="ts" setup>
import type {
  EntryType,
  ExpenseEntryPayload,
  ExpenseKind,
  HospitalAttachment,
  HospitalEntry,
  HospitalPreset,
  IoDirection,
  IoEntryPayload,
  LabEntryPayload,
  LabFlag,
  LabMetricItem,
  NursingEntryPayload,
  RoundEntryPayload,
  TalkEntryPayload,
  VitalEntryPayload,
} from '../types'
import {
  createHospitalEntry,
  createHospitalPreset,
  deleteHospitalImage,
  deleteHospitalPreset,
  updateHospitalEntry,
  uploadHospitalImage,
} from '@/api/hospital'
import { toast } from '@/utils/common'
import { inferLabFlag, todayYmd } from '../calc'
import {
  // #ifdef H5
  compressImageFileH5,
  // #endif
  // #ifndef H5
  compressImagePathNative,
  formatBytes,
  // #endif
} from '../image-compress'
import {
  ENTRY_TYPE_META,
  EXPENSE_CATEGORIES,
  EXPENSE_KIND_OPTIONS,
  IO_IN_CATEGORIES,
  IO_OUT_CATEGORIES,
  LAB_PANEL_TEMPLATES,
  NURSING_CATEGORIES,
} from '../presets'

const props = defineProps<{
  visible: boolean
  admissionId: number
  initialType?: EntryType
  initialDirection?: IoDirection
  editingEntry?: HospitalEntry | null
  copyFromEntry?: HospitalEntry | null
  presets?: HospitalPreset[]
}>()

const emit = defineEmits<{
  close: []
  saved: []
  presetChanged: []
}>()

const DRAFT_KEY = 'ot-hosp-record-draft'

const entryType = ref<EntryType>('io')
const recDate = ref(todayYmd())
const recTime = ref('08:00')
const saving = ref(false)

// Preset saving UI
const showSavePreset = ref(false)
const presetName = ref('')
const savingPreset = ref(false)

// Attachments
const attachments = ref<HospitalAttachment[]>([])
const uploadingPhoto = ref(false)
const compressHint = ref('')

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
const labItems = ref<LabMetricItem[]>([])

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
  labItems.value = []

  expKind.value = 'charge'
  expYuan.value = ''
  expCat.value = '每日清单'
  expNote.value = ''

  attachments.value = []
  compressHint.value = ''
  showSavePreset.value = false
  presetName.value = ''
}

function applyPayloadToForm(type: EntryType, raw: Record<string, any>, keepAttachments: boolean) {
  entryType.value = type
  if (keepAttachments && Array.isArray(raw.attachments)) {
    attachments.value = [...raw.attachments]
  }
  else {
    attachments.value = []
  }

  if (type === 'io') {
    ioDir.value = raw.direction || 'in'
    ioCat.value = raw.category || (ioDir.value === 'in' ? '饮水' : '尿量')
    ioMl.value = raw.volumeMl != null ? String(raw.volumeMl) : ''
    ioNote.value = raw.note || ''
  }
  else if (type === 'vital') {
    tempC.value = raw.tempC != null ? String(raw.tempC) : ''
    sbp.value = raw.sbp != null ? String(raw.sbp) : ''
    dbp.value = raw.dbp != null ? String(raw.dbp) : ''
    hr.value = raw.hr != null ? String(raw.hr) : ''
    spo2.value = raw.spo2 != null ? String(raw.spo2) : ''
    glucose.value = raw.glucose != null ? String(raw.glucose) : ''
    painScore.value = raw.painScore != null ? String(raw.painScore) : ''
    vitalNote.value = raw.note || ''
  }
  else if (type === 'round') {
    roundDoctor.value = raw.doctor || ''
    roundSummary.value = raw.summary || ''
    roundPlan.value = raw.plan || ''
    roundTodos.value = Array.isArray(raw.todos) ? raw.todos.join('\n') : ''
  }
  else if (type === 'talk') {
    talkSpeaker.value = raw.speaker || ''
    talkTopic.value = raw.topic || ''
    talkKeyPoints.value = raw.keyPoints || ''
    talkQuestions.value = Array.isArray(raw.questions) ? raw.questions.join('\n') : ''
    talkSigned.value = Boolean(raw.signedDoc)
  }
  else if (type === 'nursing') {
    nursingCat.value = raw.category || '翻身拍背'
    nursingDetail.value = raw.detail || ''
    nursingTubeDue.value = raw.tubeDueDate || ''
  }
  else if (type === 'lab') {
    labItem.value = raw.itemName || ''
    labSummary.value = raw.summary || ''
    labAbnormal.value = Boolean(raw.abnormalFlag)
    labMetrics.value = raw.metricsText || ''
    labItems.value = Array.isArray(raw.items) ? raw.items.map((it: LabMetricItem) => ({ ...it })) : []
  }
  else if (type === 'expense') {
    expKind.value = raw.kind || 'charge'
    expYuan.value = raw.amountCents != null ? (Number(raw.amountCents) / 100).toFixed(2) : ''
    expCat.value = raw.category || '每日清单'
    expNote.value = raw.note || ''
  }
}

watch(
  () => [props.visible, props.editingEntry, props.copyFromEntry, props.initialType, props.initialDirection] as const,
  ([vis, ed, cp, initType]) => {
    if (!vis)
      return
    resetFields()
    if (ed) {
      setTimeFromUnix(ed.recordedAt)
      applyPayloadToForm(ed.entryType, ed.payload as any, true)
    }
    else if (cp) {
      setTimeFromUnix(Math.floor(Date.now() / 1000))
      applyPayloadToForm(cp.entryType, cp.payload as any, false)
    }
    else {
      entryType.value = initType || 'io'
      setTimeFromUnix(Math.floor(Date.now() / 1000))
      // 尝试恢复草稿
      try {
        const raw = uni.getStorageSync(`${DRAFT_KEY}:${props.admissionId}:${entryType.value}`)
        if (raw) {
          const parsed = JSON.parse(raw)
          if (parsed && typeof parsed === 'object')
            applyPayloadToForm(entryType.value, parsed, false)
        }
      }
      catch {}
    }
  },
  { immediate: true },
)

const typePresets = computed(() => (props.presets || []).filter(p => p.entryType === entryType.value))

function applyPreset(preset: HospitalPreset) {
  applyPayloadToForm(entryType.value, preset.payload as any, false)
  toast(`已套用预设：${preset.name}`)
}

function applyLabTemplate(tplKey: string) {
  const tpl = LAB_PANEL_TEMPLATES.find(t => t.key === tplKey)
  if (!tpl)
    return
  labItem.value = tpl.name
  labItems.value = tpl.items.map(it => ({
    ...it,
    value: '',
    flag: 'normal',
  }))
}

function onLabValueInput(idx: number, val: string) {
  const item = labItems.value[idx]
  if (!item)
    return
  item.value = val
  item.flag = inferLabFlag(val, item.refRange)
  if (labItems.value.some(it => it.flag !== 'normal')) {
    labAbnormal.value = true
  }
}

function cycleLabFlag(idx: number) {
  const item = labItems.value[idx]
  if (!item)
    return
  const order: LabFlag[] = ['normal', 'high', 'low']
  item.flag = order[(order.indexOf(item.flag) + 1) % order.length]
}

function addCustomLabRow() {
  labItems.value.push({
    key: `custom_${Date.now()}`,
    name: '',
    value: '',
    unit: '',
    refRange: '',
    flag: 'normal',
  })
}

async function handlePickPhoto() {
  if (attachments.value.length >= 3) {
    toast('单条记录最多附带 3 张照片')
    return
  }
  // #ifdef H5
  const input = document.createElement('input')
  input.type = 'file'
  input.accept = 'image/*'
  input.onchange = async () => {
    const file = input.files?.[0]
    if (!file)
      return
    uploadingPhoto.value = true
    try {
      const compressed = await compressImageFileH5(file)
      compressHint.value = `已压缩：${formatBytes(compressed.originalSize)} → ${formatBytes(compressed.compressedSize)}`
      const uploaded = await uploadHospitalImage(props.admissionId, compressed.bytes, compressed.mime)
      attachments.value.push(uploaded)
      URL.revokeObjectURL(compressed.previewUrl)
      toast('照片已压缩并上传')
    }
    catch (e: any) {
      toast(e?.message || '上传失败')
    }
    finally {
      uploadingPhoto.value = false
    }
  }
  input.click()
  // #endif
  // #ifndef H5
  uni.chooseImage({
    count: 1,
    sizeType: ['compressed'],
    success: async (res) => {
      const tempPath = res.tempFilePaths?.[0]
      if (!tempPath)
        return
      uploadingPhoto.value = true
      try {
        const compressed = await compressImagePathNative(tempPath)
        compressHint.value = `已压缩至 ${formatBytes(compressed.compressedSize)}`
        const uploaded = await uploadHospitalImage(props.admissionId, compressed.bytes, compressed.mime)
        attachments.value.push(uploaded)
        toast('照片已压缩并上传')
      }
      catch (e: any) {
        toast(e?.message || '上传失败')
      }
      finally {
        uploadingPhoto.value = false
      }
    },
  })
  // #endif
}

async function removeAttachment(idx: number) {
  const target = attachments.value[idx]
  if (!target)
    return
  attachments.value.splice(idx, 1)
  try {
    await deleteHospitalImage(target.key)
  }
  catch {}
}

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

function buildPayload(forPreset = false): any | null {
  const attList = forPreset ? undefined : (attachments.value.length > 0 ? attachments.value : undefined)

  if (entryType.value === 'io') {
    const ml = Math.round(Number(ioMl.value) || 0)
    if (!forPreset && ml <= 0) {
      toast('请输入大于 0 的毫升数')
      return null
    }
    return {
      direction: ioDir.value,
      category: ioCat.value,
      volumeMl: ml,
      note: ioNote.value.trim() || undefined,
      attachments: attList,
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
      attachments: attList,
    }
    const hasAny = p.tempC != null || p.sbp != null || p.dbp != null || p.hr != null || p.spo2 != null || p.glucose != null || p.painScore != null
    if (!forPreset && !hasAny) {
      toast('请至少填写一项生命体征指标')
      return null
    }
    return p
  }
  if (entryType.value === 'round') {
    if (!forPreset && !roundSummary.value.trim()) {
      toast('请填写查房结论或医嘱调整摘要')
      return null
    }
    return {
      doctor: roundDoctor.value.trim(),
      summary: roundSummary.value.trim(),
      plan: roundPlan.value.trim() || undefined,
      todos: roundTodos.value.split('\n').map(s => s.trim()).filter(Boolean),
      attachments: attList,
    } satisfies RoundEntryPayload
  }
  if (entryType.value === 'talk') {
    if (!forPreset && (!talkTopic.value.trim() || !talkKeyPoints.value.trim())) {
      toast('请填写谈话主题与核心要点')
      return null
    }
    return {
      speaker: talkSpeaker.value.trim(),
      topic: talkTopic.value.trim(),
      keyPoints: talkKeyPoints.value.trim(),
      questions: talkQuestions.value.split('\n').map(s => s.trim()).filter(Boolean),
      signedDoc: talkSigned.value,
      attachments: attList,
    } satisfies TalkEntryPayload
  }
  if (entryType.value === 'nursing') {
    if (!forPreset && !nursingDetail.value.trim()) {
      toast('请填写护理操作或观察详情')
      return null
    }
    return {
      category: nursingCat.value,
      detail: nursingDetail.value.trim(),
      tubeDueDate: nursingTubeDue.value || undefined,
      attachments: attList,
    } satisfies NursingEntryPayload
  }
  if (entryType.value === 'lab') {
    if (!forPreset && !labItem.value.trim()) {
      toast('请填写检查/检验项目名称')
      return null
    }
    const cleanItems = labItems.value
      .filter(it => it.name.trim())
      .map(it => ({
        ...it,
        value: forPreset ? '' : it.value.trim(),
        flag: forPreset ? 'normal' : it.flag,
      }))
    if (!forPreset && !labSummary.value.trim() && !cleanItems.some(it => it.value)) {
      toast('请填写结果摘要或至少一项检验指标数值')
      return null
    }
    return {
      itemName: labItem.value.trim(),
      summary: labSummary.value.trim(),
      abnormalFlag: labAbnormal.value,
      metricsText: labMetrics.value.trim() || undefined,
      items: cleanItems.length > 0 ? cleanItems : undefined,
      attachments: attList,
    } satisfies LabEntryPayload
  }
  const yuan = Number(expYuan.value)
  if (!forPreset && (!Number.isFinite(yuan) || yuan <= 0)) {
    toast('请输入有效金额')
    return null
  }
  return {
    kind: expKind.value,
    amountCents: Number.isFinite(yuan) && yuan > 0 ? Math.round(yuan * 100) : 0,
    category: expCat.value,
    note: expNote.value.trim() || undefined,
    attachments: attList,
  } satisfies ExpenseEntryPayload
}

async function handleSavePreset() {
  if (!presetName.value.trim()) {
    toast('请输入预设名称')
    return
  }
  const payload = buildPayload(true)
  if (!payload)
    return
  savingPreset.value = true
  try {
    await createHospitalPreset({
      entryType: entryType.value,
      name: presetName.value.trim(),
      payload,
    })
    toast('已存为个人预设')
    showSavePreset.value = false
    presetName.value = ''
    emit('presetChanged')
  }
  catch (e: any) {
    toast(e?.message || '保存预设失败')
  }
  finally {
    savingPreset.value = false
  }
}

async function handleDeletePreset(id: number) {
  await deleteHospitalPreset(id)
  toast('已删除预设')
  emit('presetChanged')
}

function saveDraft() {
  if (props.editingEntry)
    return
  try {
    const payload = buildPayload(true)
    if (payload) {
      uni.setStorageSync(`${DRAFT_KEY}:${props.admissionId}:${entryType.value}`, JSON.stringify(payload))
    }
  }
  catch {}
}

function handleClose() {
  saveDraft()
  emit('close')
}

async function handleSave() {
  const payload = buildPayload(false)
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
      try {
        uni.removeStorageSync(`${DRAFT_KEY}:${props.admissionId}:${entryType.value}`)
      }
      catch {}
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
    custom-style="width: min(94vw, 600px); border-radius: 16px; overflow: hidden;"
    @close="handleClose"
  >
    <view class="ot-hosp-modal bg-card text-main">
      <view class="flex shrink-0 items-center justify-between border-b border-line px-4 py-3.5">
        <text class="text-15px text-main font-600">
          {{ editingEntry ? '编辑临床记录' : '新增临床记录' }}
        </text>
        <view class="flex items-center gap-2.5">
          <view
            class="cursor-pointer border border-line rounded-8px bg-fill px-2.5 py-1 text-11px text-primary font-500"
            @click="showSavePreset = !showSavePreset"
          >
            存为预设
          </view>
          <view class="i-carbon-close cursor-pointer p-1 text-18px text-muted hover:text-main" @click="handleClose" />
        </view>
      </view>

      <scroll-view scroll-y class="ot-hosp-modal__scroll">
        <view class="box-border p-4 space-y-3.5">
          <!-- Save Preset Inline Bar -->
          <view v-if="showSavePreset" class="flex items-center gap-2 border border-line rounded-10px bg-fill p-2.5">
            <input v-model="presetName" class="ot-hosp-input flex-1 bg-card!" placeholder="输入预设名称（如：术后血常规 / 早间饮水）" placeholder-class="text-muted">
            <view class="ot-btn-primary shrink-0" @click="handleSavePreset">
              {{ savingPreset ? '保存中...' : '保存预设' }}
            </view>
          </view>

          <!-- Type Selector -->
          <view v-if="!editingEntry" class="flex flex-wrap gap-1.5">
            <view
              v-for="[tKey, tMeta] in ALL_TYPES"
              :key="tKey"
              class="flex cursor-pointer items-center gap-1 border rounded-8px px-2.5 py-1.5 text-12px"
              :style="entryType === tKey
                ? { borderColor: 'var(--wot-color-theme, #4f6ef7)', background: 'rgba(79, 110, 247, 0.12)', color: 'var(--wot-color-theme, #4f6ef7)', fontWeight: '600' }
                : { borderColor: 'var(--ot-border)', background: 'var(--ot-fill)', color: 'var(--ot-text-2)' }"
              @click="entryType = tKey"
            >
              <view :class="tMeta.icon" class="text-13px" />
              <text>{{ tMeta.label }}</text>
            </view>
          </view>

          <!-- User Presets Bar -->
          <view v-if="typePresets.length > 0" class="space-y-1.5">
            <text class="ot-hosp-label">我的快捷预设（点击填充后微调即可）：</text>
            <view class="flex flex-wrap gap-1.5">
              <view
                v-for="pr in typePresets"
                :key="pr.id"
                class="flex cursor-pointer items-center gap-1.5 border border-line rounded-8px bg-fill px-2.5 py-1 text-11px text-main hover:border-primary"
                @click="applyPreset(pr)"
              >
                <text>{{ pr.name }}</text>
                <view class="i-carbon-close text-12px text-muted hover:text-red-500" @click.stop="handleDeletePreset(pr.id)" />
              </view>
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
                :style="ioDir === 'in' ? { background: '#0ea5e9', color: '#ffffff', fontWeight: '600' } : { color: 'var(--ot-text-2)' }"
                @click="ioDir = 'in'; ioCat = IO_IN_CATEGORIES[0]"
              >
                入量（摄入/输液）
              </view>
              <view
                class="h-full flex flex-1 cursor-pointer items-center justify-center rounded-7px"
                :style="ioDir === 'out' ? { background: '#f59e0b', color: '#ffffff', fontWeight: '600' } : { color: 'var(--ot-text-2)' }"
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
                :style="ioCat === cat
                  ? { borderColor: 'var(--wot-color-theme, #4f6ef7)', background: 'rgba(79, 110, 247, 0.12)', color: 'var(--wot-color-theme, #4f6ef7)', fontWeight: '600' }
                  : { borderColor: 'var(--ot-border)', background: 'var(--ot-fill)', color: 'var(--ot-text-2)' }"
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

          <!-- Lab Form (Structured Blood & Lab Panels) -->
          <template v-else-if="entryType === 'lab'">
            <view class="space-y-1.5">
              <text class="ot-hosp-label">快捷检验模板：</text>
              <view class="flex flex-wrap gap-1.5">
                <view
                  v-for="tpl in LAB_PANEL_TEMPLATES"
                  :key="tpl.key"
                  class="cursor-pointer border border-line rounded-8px bg-fill px-2.5 py-1 text-11px text-main hover:border-primary"
                  @click="applyLabTemplate(tpl.key)"
                >
                  {{ tpl.name }}
                </view>
              </view>
            </view>

            <view>
              <text class="ot-hosp-label">检查 / 检验项目 *</text>
              <input v-model="labItem" class="ot-hosp-input" placeholder="如：血常规 + CRP / 腹部CT" placeholder-class="text-muted">
            </view>

            <!-- Structured Metrics -->
            <view class="border border-line rounded-10px bg-fill p-3 space-y-2">
              <view class="flex items-center justify-between">
                <text class="text-12px text-main font-600">结构化血象/化验指标</text>
                <text class="cursor-pointer text-11px text-primary font-500" @click="addCustomLabRow">+ 添加自定义指标</text>
              </view>
              <view v-if="labItems.length === 0" class="py-2 text-center text-11px text-muted">
                可点击上方「快捷检验模板」一键展开血常规/CRP/肝肾功指标
              </view>
              <view v-else class="space-y-2">
                <view v-for="(it, idx) in labItems" :key="it.key" class="flex flex-wrap items-center gap-1.5">
                  <input
                    v-model="it.name"
                    class="ot-hosp-input min-w-100px flex-1 h-32px! bg-card! text-12px!"
                    placeholder="指标名"
                  >
                  <input
                    :value="it.value"
                    class="ot-hosp-input shrink-0 h-32px! w-20! bg-card! text-12px!"
                    placeholder="数值"
                    @input="(e: any) => onLabValueInput(idx, e.detail?.value ?? '')"
                  >
                  <text v-if="it.unit" class="w-12 shrink-0 truncate text-10px text-muted">{{ it.unit }}</text>
                  <view
                    class="w-10 shrink-0 cursor-pointer rounded-6px py-1 text-center text-11px font-600"
                    :style="it.flag === 'high'
                      ? { background: 'rgba(239, 68, 68, 0.14)', color: '#ef4444' }
                      : it.flag === 'low'
                        ? { background: 'rgba(59, 130, 246, 0.14)', color: '#3b82f6' }
                        : { background: 'var(--ot-card)', color: 'var(--ot-text-3)' }"
                    @click="cycleLabFlag(idx)"
                  >
                    {{ it.flag === 'high' ? '↑偏高' : (it.flag === 'low' ? '↓偏低' : '正常') }}
                  </view>
                </view>
              </view>
            </view>

            <view>
              <text class="ot-hosp-label">结论摘要（医生解读/重点提示）</text>
              <textarea v-model="labSummary" class="ot-hosp-textarea h-64px!" placeholder="如：白细胞降至正常，CRP 较前下降" placeholder-class="text-muted" />
            </view>
            <view class="flex cursor-pointer items-center gap-2 text-12px text-main" @click="labAbnormal = !labAbnormal">
              <view :class="labAbnormal ? 'i-carbon-checkbox-checked-filled text-amber-500' : 'i-carbon-checkbox text-muted'" class="text-16px" />
              <text>存在异常提示（需重点关注）</text>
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
                :style="nursingCat === cat
                  ? { borderColor: 'var(--wot-color-theme, #4f6ef7)', background: 'rgba(79, 110, 247, 0.12)', color: 'var(--wot-color-theme, #4f6ef7)', fontWeight: '600' }
                  : { borderColor: 'var(--ot-border)', background: 'var(--ot-fill)', color: 'var(--ot-text-2)' }"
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

          <!-- Expense Form -->
          <template v-else-if="entryType === 'expense'">
            <view class="box-border h-38px flex items-center border border-line rounded-10px bg-fill p-1 text-12px">
              <view
                v-for="opt in EXPENSE_KIND_OPTIONS"
                :key="opt.value"
                class="h-full flex flex-1 cursor-pointer items-center justify-center rounded-7px"
                :style="expKind === opt.value
                  ? { background: 'var(--ot-card)', color: 'var(--wot-color-theme, #4f6ef7)', fontWeight: '600' }
                  : { color: 'var(--ot-text-2)' }"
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

          <!-- Photo Attachments (All entry types, client-compressed) -->
          <view class="border-t border-line pt-3 space-y-2">
            <view class="flex items-center justify-between">
              <view>
                <text class="text-12px text-main font-600">拍照 / 单据附件（最多 3 张）</text>
                <text v-if="compressHint" class="ml-2 text-10px text-emerald-500">{{ compressHint }}</text>
                <text v-else class="ml-2 text-10px text-muted">自动压缩至 ≤240KB 后安全存入 R2</text>
              </view>
              <view
                class="cursor-pointer border border-line rounded-8px bg-fill px-2.5 py-1 text-11px text-main font-500 hover:border-primary"
                :class="{ 'opacity-50': uploadingPhoto || attachments.length >= 3 }"
                @click="!uploadingPhoto && handlePickPhoto()"
              >
                {{ uploadingPhoto ? '压缩上传中...' : '+ 拍照/选图' }}
              </view>
            </view>

            <view v-if="attachments.length > 0" class="flex flex-wrap gap-2">
              <view
                v-for="(att, idx) in attachments"
                :key="att.key"
                class="flex items-center gap-1.5 border border-line rounded-8px bg-fill px-2.5 py-1 text-11px text-main"
              >
                <view class="i-carbon-image text-13px text-primary" />
                <text>照片 {{ idx + 1 }} ({{ formatBytes(att.size) }})</text>
                <view class="i-carbon-close cursor-pointer text-13px text-muted hover:text-red-500" @click="removeAttachment(idx)" />
              </view>
            </view>
          </view>
        </view>
      </scroll-view>

      <view class="flex shrink-0 items-center justify-end gap-2 border-t border-line px-4 py-3 pb-safe">
        <view class="cursor-pointer border border-line rounded-10px px-4 py-1.5 text-12px text-main" @click="handleClose">
          取消
        </view>
        <view
          class="ot-btn-primary px-4! py-1.5!"
          :class="{ 'opacity-50': saving || uploadingPhoto }"
          @click="!saving && !uploadingPhoto && handleSave()"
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
}
</style>
