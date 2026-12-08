<script lang="ts" setup>
import type { HospitalMedication, HospitalMedLog, MedOrderType, MedRoute } from '../types'
import { createMedication, createMedLog, deleteMedication, deleteMedLog, updateMedication } from '@/api/hospital'
import { toast } from '@/utils/common'
import { calcInfusionEta, formatDateTime, todayYmd } from '../calc'
import { MED_FREQ_SUGGESTIONS, MED_ORDER_OPTIONS, MED_ROUTE_OPTIONS } from '../presets'

const props = defineProps<{
  admissionId: number
  medications: HospitalMedication[]
  medLogs: HospitalMedLog[]
}>()

const emit = defineEmits<{
  changed: []
}>()

const showModal = ref(false)
const editingMed = ref<HospitalMedication | null>(null)
const saving = ref(false)

const name = ref('')
const dose = ref('')
const orderType = ref<MedOrderType>('long')
const route = ref<MedRoute>('oral')
const frequency = ref('bid')
const purpose = ref('')
const notes = ref('')

const todayStartSec = computed(() => {
  const d = new Date()
  return Math.floor(new Date(d.getFullYear(), d.getMonth(), d.getDate(), 0, 0, 0).getTime() / 1000)
})

function todayLogsCount(medId: number) {
  return props.medLogs.filter(l => l.medicationId === medId && l.takenAt >= todayStartSec.value).length
}

function openNewMed() {
  editingMed.value = null
  name.value = ''
  dose.value = ''
  orderType.value = 'long'
  route.value = 'oral'
  frequency.value = 'bid'
  purpose.value = ''
  notes.value = ''
  showModal.value = true
}

function openEditMed(m: HospitalMedication) {
  editingMed.value = m
  name.value = m.name
  dose.value = m.dose
  orderType.value = m.orderType
  route.value = m.route
  frequency.value = m.frequency
  purpose.value = m.purpose
  notes.value = m.notes
  showModal.value = true
}

async function handleSaveMed() {
  if (!name.value.trim()) {
    toast('请填写药品名称')
    return
  }
  saving.value = true
  try {
    const payload = {
      name: name.value.trim(),
      dose: dose.value.trim(),
      orderType: orderType.value,
      route: route.value,
      frequency: frequency.value.trim(),
      purpose: purpose.value.trim(),
      notes: notes.value.trim(),
    }
    if (editingMed.value) {
      await updateMedication(editingMed.value.id, payload)
      toast('已更新医嘱')
    }
    else {
      await createMedication({
        admissionId: props.admissionId,
        startDate: todayYmd(),
        ...payload,
      })
      toast('已添加医嘱')
    }
    showModal.value = false
    emit('changed')
  }
  catch (e: any) {
    toast(e?.message || '保存失败')
  }
  finally {
    saving.value = false
  }
}

async function toggleActive(m: HospitalMedication) {
  await updateMedication(m.id, {
    active: !m.active,
    endDate: m.active ? todayYmd() : '',
  })
  toast(m.active ? '已停用医嘱' : '已恢复医嘱')
  emit('changed')
}

async function checkInMed(m: HospitalMedication) {
  await createMedLog({ medicationId: m.id })
  toast(`已打卡：${m.name}`)
  emit('changed')
}

function handleDeleteMed(m: HospitalMedication) {
  uni.showModal({
    title: '删除医嘱',
    content: `确定删除「${m.name}」及其打卡记录吗？`,
    success: async (res) => {
      if (!res.confirm)
        return
      await deleteMedication(m.id)
      toast('已删除')
      emit('changed')
    },
  })
}

async function handleDeleteLog(id: number) {
  await deleteMedLog(id)
  toast('已撤销打卡')
  emit('changed')
}

const activeMeds = computed(() => props.medications.filter(m => m.active))
const stoppedMeds = computed(() => props.medications.filter(m => !m.active))
const medMap = computed(() => new Map(props.medications.map(m => [m.id, m])))

const showDripCalc = ref(false)
const dripVolume = ref('250')
const dripRate = ref('40')
const dripFactor = ref('20')
const dripEta = computed(() =>
  calcInfusionEta(Number(dripVolume.value), Number(dripRate.value), Number(dripFactor.value)),
)
</script>

<template>
  <view class="space-y-3">
    <view class="flex flex-wrap items-center justify-between gap-2 border border-line rounded-14px bg-card p-4">
      <view>
        <text class="block text-14px text-main font-600">住院用药医嘱</text>
        <text class="text-11px text-muted">区分长期/临时医嘱，支持每日用药或输液执行打卡</text>
      </view>
      <view class="flex items-center gap-2">
        <view
          class="cursor-pointer border border-line rounded-10px bg-fill px-2.5 py-1.5 text-11px text-main font-500"
          @click="showDripCalc = !showDripCalc"
        >
          {{ showDripCalc ? '收起滴速计算' : '输液滴速估算' }}
        </view>
        <view class="ot-btn-primary" @click="openNewMed">
          <view class="i-carbon-add text-15px" />
          <text>添加医嘱</text>
        </view>
      </view>
    </view>

    <!-- Infusion Drip Rate Calculator -->
    <view v-if="showDripCalc" class="border border-line rounded-14px bg-card p-4 space-y-2.5">
      <view class="flex items-center justify-between">
        <text class="text-13px text-main font-600">输液剩余时间估算（床旁实用）</text>
        <text class="text-11px text-muted">常规输液器 20 滴/ml</text>
      </view>
      <view class="grid grid-cols-3 gap-2">
        <view>
          <text class="mb-1 block text-11px text-muted">剩余液体 (ml)</text>
          <input v-model="dripVolume" type="digit" class="ot-input" placeholder="250">
        </view>
        <view>
          <text class="mb-1 block text-11px text-muted">当前滴速 (滴/分)</text>
          <input v-model="dripRate" type="digit" class="ot-input" placeholder="40">
        </view>
        <view>
          <text class="mb-1 block text-11px text-muted">滴系数 (滴/ml)</text>
          <input v-model="dripFactor" type="digit" class="ot-input" placeholder="20">
        </view>
      </view>
      <view v-if="dripEta" class="flex flex-wrap items-center justify-between gap-2 rounded-10px bg-fill px-3 py-2 text-12px">
        <text class="text-muted">预计还需 <text class="text-main font-600">{{ dripEta.hoursText }}</text></text>
        <text class="text-primary font-600">约 {{ dripEta.finishTimeText }} 输完</text>
      </view>
    </view>

    <view v-if="medications.length === 0" class="border border-line rounded-14px border-dashed bg-card py-10 text-center text-12px text-muted">
      暂无用药医嘱，点击右上角添加
    </view>

    <view v-else class="space-y-2.5">
      <view
        v-for="m in activeMeds"
        :key="m.id"
        class="border border-line rounded-14px bg-card p-4 space-y-2.5"
      >
        <view class="flex items-start justify-between gap-2">
          <view class="min-w-0 flex-1">
            <view class="flex flex-wrap items-center gap-1.5">
              <text
                class="rounded-md px-1.5 py-0.5 text-10px font-600"
                :style="m.orderType === 'long'
                  ? { background: 'rgba(79, 110, 247, 0.12)', color: 'var(--wot-color-theme, #4f6ef7)' }
                  : { background: 'rgba(245, 158, 11, 0.14)', color: '#d97706' }"
              >
                {{ m.orderType === 'long' ? '长期' : '临时' }}
              </text>
              <text class="text-14px text-main font-600">{{ m.name }}</text>
              <text v-if="m.dose" class="text-12px text-sub">{{ m.dose }}</text>
            </view>
            <text class="mt-1 block text-11px text-muted">
              {{ MED_ROUTE_OPTIONS.find(r => r.value === m.route)?.label }} · {{ m.frequency || '-' }}
              {{ m.purpose ? ` · ${m.purpose}` : '' }}
            </text>
          </view>

          <view class="flex shrink-0 items-center gap-1.5">
            <view
              class="cursor-pointer rounded-8px px-2.5 py-1 text-11px font-600"
              style="background: rgba(16, 185, 129, 0.14); color: #059669;"
              @click="checkInMed(m)"
            >
              + 打卡 ({{ todayLogsCount(m.id) }})
            </view>
          </view>
        </view>

        <view class="flex items-center justify-between border-t border-line/60 pt-2 text-11px text-muted">
          <text>{{ m.notes || `起于 ${m.startDate}` }}</text>
          <view class="flex items-center gap-3">
            <text class="cursor-pointer hover:text-main" @click="openEditMed(m)">编辑</text>
            <text class="cursor-pointer hover:text-amber-500" @click="toggleActive(m)">停用</text>
            <text class="cursor-pointer hover:text-red-500" @click="handleDeleteMed(m)">删除</text>
          </view>
        </view>
      </view>

      <view v-if="stoppedMeds.length > 0" class="border border-line rounded-xl bg-card/70 p-3.5 space-y-2">
        <text class="block text-12px text-muted font-600">已停用医嘱 ({{ stoppedMeds.length }})</text>
        <view
          v-for="m in stoppedMeds"
          :key="m.id"
          class="flex items-center justify-between border-b border-line/60 pb-2 text-12px last:border-b-0 last:pb-0"
        >
          <view class="min-w-0 flex-1">
            <text class="text-muted line-through">{{ m.name }} {{ m.dose }}</text>
            <text class="block text-10px text-muted">{{ m.startDate }} ~ {{ m.endDate || '已停' }}</text>
          </view>
          <view class="flex shrink-0 items-center gap-3 text-11px text-muted">
            <text class="cursor-pointer hover:text-primary" @click="toggleActive(m)">恢复</text>
            <text class="cursor-pointer hover:text-red-500" @click="handleDeleteMed(m)">删除</text>
          </view>
        </view>
      </view>
    </view>

    <!-- Recent Med Logs -->
    <view v-if="medLogs.length > 0" class="border border-line rounded-xl bg-card p-3.5 space-y-2">
      <text class="block text-12px text-muted font-600">最近用药打卡</text>
      <view
        v-for="log in medLogs.slice(0, 12)"
        :key="log.id"
        class="flex items-center justify-between border-b border-line/50 pb-1.5 text-12px last:border-b-0 last:pb-0"
      >
        <view class="min-w-0 flex-1">
          <text class="text-main font-500">{{ medMap.get(log.medicationId)?.name || '药品' }}</text>
          <text class="ml-2 text-11px text-muted">{{ formatDateTime(log.takenAt) }}</text>
        </view>
        <view class="i-carbon-close shrink-0 cursor-pointer text-14px text-muted hover:text-red-500" @click="handleDeleteLog(log.id)" />
      </view>
    </view>

    <!-- Med Modal -->
    <wd-popup
      :model-value="showModal"
      position="center"
      :z-index="1100"
      custom-style="width: min(94vw, 520px); border-radius: 16px; overflow: hidden;"
      @close="showModal = false"
    >
      <view class="ot-hosp-modal bg-card text-main">
        <view class="flex shrink-0 items-center justify-between border-b border-line px-4 py-3">
          <text class="text-15px text-main font-600">{{ editingMed ? '编辑医嘱' : '新增用药医嘱' }}</text>
          <view class="i-carbon-close cursor-pointer p-1 text-18px text-muted hover:text-main" @click="showModal = false" />
        </view>
        <scroll-view scroll-y class="ot-hosp-modal__scroll">
          <view class="box-border p-4 space-y-3">
            <view class="flex border border-line rounded-lg bg-fill p-0.5 text-12px">
              <view
                v-for="opt in MED_ORDER_OPTIONS"
                :key="opt.value"
                class="flex-1 cursor-pointer rounded-md py-1.5 text-center"
                :class="orderType === opt.value ? 'bg-primary text-white font-600' : 'text-muted'"
                @click="orderType = opt.value"
              >
                {{ opt.label }}
              </view>
            </view>

            <view class="grid grid-cols-1 gap-3 sm:grid-cols-2">
              <view class="min-w-0">
                <text class="ot-hosp-label">药品名称 *</text>
                <input v-model="name" class="ot-hosp-input" placeholder="如：头孢呋辛钠" placeholder-class="text-muted">
              </view>
              <view class="min-w-0">
                <text class="ot-hosp-label">单次剂量/规格</text>
                <input v-model="dose" class="ot-hosp-input" placeholder="如：1.5g / 2片" placeholder-class="text-muted">
              </view>
            </view>

            <view class="grid grid-cols-1 gap-3 sm:grid-cols-2">
              <view class="min-w-0">
                <text class="ot-hosp-label">给药途径</text>
                <picker
                  mode="selector"
                  :range="MED_ROUTE_OPTIONS.map(r => r.label)"
                  :value="Math.max(0, MED_ROUTE_OPTIONS.findIndex(r => r.value === route))"
                  @change="(e: any) => { route = MED_ROUTE_OPTIONS[Number(e.detail?.value ?? 0)].value }"
                >
                  <view class="ot-hosp-picker">
                    <text>{{ MED_ROUTE_OPTIONS.find(r => r.value === route)?.label }}</text>
                    <view class="i-carbon-chevron-down text-14px text-muted" />
                  </view>
                </picker>
              </view>
              <view class="min-w-0">
                <text class="ot-hosp-label">给药频次</text>
                <input v-model="frequency" class="ot-hosp-input" placeholder="如：bid / q8h / 饭后" placeholder-class="text-muted">
              </view>
            </view>

            <view class="flex flex-wrap gap-1.5">
              <text
                v-for="f in MED_FREQ_SUGGESTIONS"
                :key="f"
                class="cursor-pointer border border-line rounded-6px bg-fill px-2 py-0.5 text-11px text-muted hover:text-main"
                @click="frequency = f.split(' ')[0]"
              >
                {{ f }}
              </text>
            </view>

            <view>
              <text class="ot-hosp-label">用途 / 适应症</text>
              <input v-model="purpose" class="ot-hosp-input" placeholder="如：预防感染 / 降压 / 止痛" placeholder-class="text-muted">
            </view>

            <view>
              <text class="ot-hosp-label">注意事项 / 用药反应</text>
              <textarea v-model="notes" class="ot-hosp-textarea" placeholder="如：需避光慢滴 / 餐后半小时服用" placeholder-class="text-muted" />
            </view>
          </view>
        </scroll-view>
        <view class="flex shrink-0 items-center justify-end gap-2 border-t border-line px-4 py-3 pb-safe">
          <view class="cursor-pointer border border-line rounded-10px px-4 py-1.5 text-12px text-main" @click="showModal = false">
            取消
          </view>
          <view class="ot-btn-primary px-4! py-1.5!" :class="{ 'opacity-50': saving }" @click="handleSaveMed">
            {{ saving ? '保存中...' : '保存' }}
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
  flex-shrink: 0;
}
</style>
