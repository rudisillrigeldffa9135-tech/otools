<script lang="ts" setup>
import type { AdmissionStatus, HospitalAdmission } from '../types'
import { createAdmission, updateAdmission } from '@/api/hospital'
import { toast } from '@/utils/common'
import { todayYmd } from '../calc'

const props = defineProps<{
  visible: boolean
  editing: HospitalAdmission | null
}>()

const emit = defineEmits<{
  close: []
  saved: [id: number]
}>()

const patientName = ref('')
const hospital = ref('')
const department = ref('')
const bedNo = ref('')
const doctor = ref('')
const diagnosis = ref('')
const status = ref<AdmissionStatus>('admitted')
const admitDate = ref(todayYmd())
const surgeryDate = ref('')
const dischargeDate = ref('')
const notes = ref('')
const saving = ref(false)

watch(
  () => [props.visible, props.editing] as const,
  ([vis, ed]) => {
    if (!vis)
      return
    if (ed) {
      patientName.value = ed.patientName
      hospital.value = ed.hospital
      department.value = ed.department
      bedNo.value = ed.bedNo
      doctor.value = ed.doctor
      diagnosis.value = ed.diagnosis
      status.value = ed.status
      admitDate.value = ed.admitDate
      surgeryDate.value = ed.surgeryDate
      dischargeDate.value = ed.dischargeDate
      notes.value = ed.notes
    }
    else {
      patientName.value = ''
      hospital.value = ''
      department.value = ''
      bedNo.value = ''
      doctor.value = ''
      diagnosis.value = ''
      status.value = 'admitted'
      admitDate.value = todayYmd()
      surgeryDate.value = ''
      dischargeDate.value = ''
      notes.value = ''
    }
  },
  { immediate: true },
)

async function handleSave() {
  if (!patientName.value.trim()) {
    toast('请填写就诊人姓名')
    return
  }
  if (status.value === 'discharged' && !dischargeDate.value) {
    dischargeDate.value = todayYmd()
  }
  saving.value = true
  try {
    const payload = {
      patientName: patientName.value.trim(),
      hospital: hospital.value.trim(),
      department: department.value.trim(),
      bedNo: bedNo.value.trim(),
      doctor: doctor.value.trim(),
      diagnosis: diagnosis.value.trim(),
      status: status.value,
      admitDate: admitDate.value,
      surgeryDate: surgeryDate.value,
      dischargeDate: status.value === 'discharged' ? dischargeDate.value : '',
      notes: notes.value.trim(),
    }
    const res = props.editing
      ? await updateAdmission(props.editing.id, payload)
      : await createAdmission(payload)
    toast(props.editing ? '已更新住院信息' : '已创建住院周期')
    emit('saved', res.id)
    emit('close')
  }
  catch (e: any) {
    toast(e?.message || '保存失败')
  }
  finally {
    saving.value = false
  }
}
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
          {{ editing ? '编辑住院周期' : '新建住院周期' }}
        </text>
        <view class="i-carbon-close cursor-pointer p-1 text-18px text-muted hover:text-main" @click="emit('close')" />
      </view>

      <scroll-view scroll-y class="ot-hosp-modal__scroll">
        <view class="box-border p-4 space-y-3.5">
          <view class="grid grid-cols-1 gap-3 sm:grid-cols-2">
            <view class="min-w-0">
              <text class="ot-hosp-label">就诊人 *</text>
              <input
                v-model="patientName"
                class="ot-hosp-input"
                placeholder="如：本人 / 父亲 / 母亲"
                placeholder-class="text-muted"
              >
            </view>
            <view class="min-w-0">
              <text class="ot-hosp-label">住院状态</text>
              <view class="box-border h-38px flex items-center border border-line rounded-10px bg-fill p-1 text-12px">
                <view
                  class="h-full flex flex-1 cursor-pointer items-center justify-center rounded-7px transition-colors"
                  :class="status === 'admitted' ? 'bg-card text-primary font-600 shadow-sm' : 'text-muted'"
                  @click="status = 'admitted'"
                >
                  住院中
                </view>
                <view
                  class="h-full flex flex-1 cursor-pointer items-center justify-center rounded-7px transition-colors"
                  :class="status === 'discharged' ? 'bg-card text-primary font-600 shadow-sm' : 'text-muted'"
                  @click="status = 'discharged'"
                >
                  已出院
                </view>
              </view>
            </view>
          </view>

          <view class="grid grid-cols-1 gap-3 sm:grid-cols-3">
            <view class="min-w-0 sm:col-span-2">
              <text class="ot-hosp-label">医院名称</text>
              <input
                v-model="hospital"
                class="ot-hosp-input"
                placeholder="如：北京协和医院"
                placeholder-class="text-muted"
              >
            </view>
            <view class="min-w-0">
              <text class="ot-hosp-label">床号</text>
              <input
                v-model="bedNo"
                class="ot-hosp-input"
                placeholder="如：12床"
                placeholder-class="text-muted"
              >
            </view>
          </view>

          <view class="grid grid-cols-1 gap-3 sm:grid-cols-2">
            <view class="min-w-0">
              <text class="ot-hosp-label">科室</text>
              <input
                v-model="department"
                class="ot-hosp-input"
                placeholder="如：普外科 / 心内科"
                placeholder-class="text-muted"
              >
            </view>
            <view class="min-w-0">
              <text class="ot-hosp-label">主治医生</text>
              <input
                v-model="doctor"
                class="ot-hosp-input"
                placeholder="如：李主任"
                placeholder-class="text-muted"
              >
            </view>
          </view>

          <view>
            <text class="ot-hosp-label">入院诊断 / 病因</text>
            <input
              v-model="diagnosis"
              class="ot-hosp-input"
              placeholder="简述入院诊断或主要症状"
              placeholder-class="text-muted"
            >
          </view>

          <view class="grid grid-cols-1 gap-3 sm:grid-cols-2">
            <view class="min-w-0">
              <text class="ot-hosp-label">入院日期 *</text>
              <picker mode="date" :value="admitDate" @change="(e: any) => { admitDate = e.detail?.value || admitDate }">
                <view class="ot-hosp-picker">
                  <text>{{ admitDate }}</text>
                  <view class="i-carbon-calendar text-14px text-muted" />
                </view>
              </picker>
            </view>
            <view class="min-w-0">
              <text class="ot-hosp-label">手术日期（可选）</text>
              <picker mode="date" :value="surgeryDate" @change="(e: any) => { surgeryDate = e.detail?.value || '' }">
                <view class="ot-hosp-picker">
                  <text :class="surgeryDate ? 'text-main' : 'text-muted'">{{ surgeryDate || '未设置' }}</text>
                  <view class="flex items-center gap-1.5">
                    <text v-if="surgeryDate" class="text-11px text-primary" @click.stop="surgeryDate = ''">清除</text>
                    <view class="i-carbon-calendar text-14px text-muted" />
                  </view>
                </view>
              </picker>
            </view>
          </view>

          <view v-if="status === 'discharged'">
            <text class="ot-hosp-label">出院日期 *</text>
            <picker mode="date" :value="dischargeDate || todayYmd()" @change="(e: any) => { dischargeDate = e.detail?.value || todayYmd() }">
              <view class="ot-hosp-picker">
                <text>{{ dischargeDate || todayYmd() }}</text>
                <view class="i-carbon-calendar text-14px text-muted" />
              </view>
            </picker>
          </view>

          <view>
            <text class="ot-hosp-label">陪护备注 / 注意事项</text>
            <textarea
              v-model="notes"
              class="ot-hosp-textarea"
              placeholder="如：过敏史、饮食禁忌、医保备案信息等..."
              placeholder-class="text-muted"
            />
          </view>
        </view>
      </scroll-view>

      <view class="flex shrink-0 items-center justify-end gap-2 border-t border-line px-4 py-3 pb-safe">
        <view class="cursor-pointer border border-line rounded-10px px-4 py-1.5 text-12px text-main" @click="emit('close')">
          取消
        </view>
        <view
          class="ot-btn-primary px-4! py-1.5!"
          :class="{ 'opacity-50': saving }"
          @click="handleSave"
        >
          {{ saving ? '保存中...' : '保存' }}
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
  flex-shrink: 0;
}
</style>
