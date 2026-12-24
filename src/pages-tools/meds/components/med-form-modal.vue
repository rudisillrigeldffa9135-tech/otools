<script setup lang="ts">
import type {
  MedColor,
  MedIconType,
  MedItem,
  MedMealTiming,
  MedScheduleType,
  MedSlot,
} from '../types'
import { createMedItem, updateMedItem } from '@/api/meds'
import { toast } from '@/utils/common'

const props = defineProps<{
  editing: MedItem | null
}>()

const emit = defineEmits<{
  saved: []
}>()

const open = defineModel<boolean>({ required: true })

const saving = ref(false)
const name = ref('')
const dosage = ref('')
const scheduleType = ref<MedScheduleType>('daily')
const mealTiming = ref<MedMealTiming>('after_meal')
const color = ref<MedColor>('emerald')
const icon = ref<MedIconType>('pill')
const note = ref('')
const stockText = ref('')
const slots = ref<MedSlot[]>([
  { key: 'morning', label: '早', time: '08:00' },
  { key: 'evening', label: '晚', time: '20:00' },
])
const customSlotLabel = ref('')

const COLOR_OPTIONS: { id: MedColor, label: string, hex: string }[] = [
  { id: 'emerald', label: '翠绿', hex: '#10b981' },
  { id: 'blue', label: '晴蓝', hex: '#3b82f6' },
  { id: 'amber', label: '暖橙', hex: '#f59e0b' },
  { id: 'rose', label: '珊瑚', hex: '#f43f5e' },
  { id: 'violet', label: '紫罗兰', hex: '#8b5cf6' },
  { id: 'cyan', label: '青碧', hex: '#06b6d4' },
]

const ICON_OPTIONS: { id: MedIconType, label: string, cls: string }[] = [
  { id: 'pill', label: '药片', cls: 'i-carbon-medication' },
  { id: 'capsule', label: '胶囊', cls: 'i-carbon-pills' },
  { id: 'drop', label: '滴剂', cls: 'i-carbon-rain-drop' },
  { id: 'spray', label: '喷雾', cls: 'i-carbon-windy' },
  { id: 'syrup', label: '口服液', cls: 'i-carbon-drink-01' },
  { id: 'patch', label: '贴剂', cls: 'i-carbon-bandage' },
]

const MEAL_OPTIONS: { id: MedMealTiming, label: string }[] = [
  { id: 'after_meal', label: '饭后' },
  { id: 'before_meal', label: '饭前' },
  { id: 'with_meal', label: '随餐' },
  { id: 'empty', label: '空腹' },
  { id: 'bedtime', label: '睡前' },
  { id: 'any', label: '不限' },
]

const SLOT_PRESETS: { label: string, slots: MedSlot[] }[] = [
  { label: '早 1 次', slots: [{ key: 'morning', label: '早', time: '08:00' }] },
  {
    label: '早晚 2 次',
    slots: [
      { key: 'morning', label: '早', time: '08:00' },
      { key: 'evening', label: '晚', time: '20:00' },
    ],
  },
  {
    label: '早中晚 3 次',
    slots: [
      { key: 'morning', label: '早', time: '08:00' },
      { key: 'noon', label: '中', time: '12:30' },
      { key: 'evening', label: '晚', time: '19:00' },
    ],
  },
  {
    label: '早中晚睡前 4 次',
    slots: [
      { key: 'morning', label: '早', time: '08:00' },
      { key: 'noon', label: '中', time: '12:30' },
      { key: 'evening', label: '晚', time: '18:30' },
      { key: 'bedtime', label: '睡前', time: '22:00' },
    ],
  },
]

watch(open, (v) => {
  if (!v)
    return
  const e = props.editing
  if (e) {
    name.value = e.name
    dosage.value = e.dosage
    scheduleType.value = e.scheduleType
    mealTiming.value = e.mealTiming
    color.value = e.color
    icon.value = e.icon
    note.value = e.note
    stockText.value = e.stock !== null ? String(e.stock) : ''
    slots.value = e.slots.length ? e.slots.map(s => ({ ...s })) : [{ key: 'morning', label: '早', time: '08:00' }]
  }
  else {
    name.value = ''
    dosage.value = ''
    scheduleType.value = 'daily'
    mealTiming.value = 'after_meal'
    color.value = 'emerald'
    icon.value = 'pill'
    note.value = ''
    stockText.value = ''
    slots.value = [
      { key: 'morning', label: '早', time: '08:00' },
      { key: 'evening', label: '晚', time: '20:00' },
    ]
  }
  customSlotLabel.value = ''
})

function applyPreset(preset: MedSlot[]) {
  slots.value = preset.map(s => ({ ...s }))
}

function addCustomSlot() {
  const label = customSlotLabel.value.trim()
  if (!label)
    return
  if (slots.value.length >= 8)
    return toast('最多添加 8 个时段')
  const key = `slot_${Date.now().toString(36)}_${slots.value.length}`
  slots.value.push({ key, label })
  customSlotLabel.value = ''
}

function removeSlot(idx: number) {
  if (slots.value.length <= 1)
    return toast('至少保留 1 个服药时段')
  slots.value.splice(idx, 1)
}

async function submit() {
  const trimmedName = name.value.trim()
  if (!trimmedName)
    return toast('请输入药品名称')

  let stock: number | null = null
  if (stockText.value.trim() !== '') {
    const n = Number(stockText.value.trim())
    if (!Number.isFinite(n) || n < 0 || n > 99999)
      return toast('余量请填写 0 ~ 99999 的数字')
    stock = Math.round(n)
  }

  saving.value = true
  try {
    const payload = {
      name: trimmedName,
      dosage: dosage.value.trim(),
      scheduleType: scheduleType.value,
      mealTiming: mealTiming.value,
      slots: scheduleType.value === 'daily' ? slots.value : [],
      color: color.value,
      icon: icon.value,
      note: note.value.trim(),
      stock,
    }
    if (props.editing)
      await updateMedItem(props.editing.id, payload)
    else
      await createMedItem(payload)

    toast(props.editing ? '已更新药物' : '已添加到药箱', 'success')
    open.value = false
    emit('saved')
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
    v-model="open"
    position="center"
    :z-index="1000"
    closable
    custom-style="width: 94vw; max-width: 520px; border-radius: 20px; max-height: 88vh; overflow: hidden;"
  >
    <view class="bg-[var(--ot-card)] text-main">
      <view class="border-b border-[var(--ot-border)] px-5 py-3.5">
        <text class="text-16px font-600">{{ editing ? '编辑药物' : '添加常用药' }}</text>
      </view>

      <scroll-view scroll-y class="max-h-70vh px-5 py-4">
        <view class="space-y-4">
          <!-- 名称与剂量 -->
          <view class="grid grid-cols-1 gap-3 sm:grid-cols-2">
            <view>
              <view class="mb-1 text-12px text-sub font-500">
                药品名称 <text class="text-rose-500">*</text>
              </view>
              <input v-model="name" class="ot-input" placeholder="如：阿司匹林肠溶片" :maxlength="60">
            </view>
            <view>
              <view class="mb-1 text-12px text-sub font-500">
                每次剂量
              </view>
              <input v-model="dosage" class="ot-input" placeholder="如：100mg · 1片" :maxlength="40">
            </view>
          </view>

          <!-- 服药模式 -->
          <view>
            <view class="mb-1.5 text-12px text-sub font-500">
              服用方式
            </view>
            <view class="grid grid-cols-2 gap-2">
              <view
                class="cursor-pointer border rounded-12px px-3 py-2.5 transition"
                :class="scheduleType === 'daily'
                  ? 'border-[var(--wot-color-theme)] bg-[var(--wot-color-theme)]/10'
                  : 'border-[var(--ot-border)] bg-[var(--ot-fill)]'"
                @click="scheduleType = 'daily'"
              >
                <view class="text-13px text-main font-600">
                  每日规律打卡
                </view>
                <view class="mt-0.5 text-11px text-muted">
                  按早/中/晚等固定时段记录
                </view>
              </view>
              <view
                class="cursor-pointer border rounded-12px px-3 py-2.5 transition"
                :class="scheduleType === 'prn'
                  ? 'border-[var(--wot-color-theme)] bg-[var(--wot-color-theme)]/10'
                  : 'border-[var(--ot-border)] bg-[var(--ot-fill)]'"
                @click="scheduleType = 'prn'"
              >
                <view class="text-13px text-main font-600">
                  按需 / 临时服用
                </view>
                <view class="mt-0.5 text-11px text-muted">
                  不限次数，记录上次服药时间
                </view>
              </view>
            </view>
          </view>

          <!-- 每日时段设置 -->
          <view v-if="scheduleType === 'daily'" class="rounded-14px bg-[var(--ot-fill)] p-3">
            <view class="flex items-center justify-between">
              <text class="text-12px text-sub font-600">每日打卡时段</text>
              <text class="text-11px text-muted">点击快捷模板</text>
            </view>
            <view class="mt-2 flex flex-wrap gap-1.5">
              <view
                v-for="p in SLOT_PRESETS"
                :key="p.label"
                class="cursor-pointer border border-[var(--ot-border)] rounded-full bg-[var(--ot-card)] px-2.5 py-1 text-11px text-sub active:opacity-70 hover:border-[var(--wot-color-theme)]"
                @click="applyPreset(p.slots)"
              >
                {{ p.label }}
              </view>
            </view>

            <view class="mt-2.5 flex flex-wrap gap-2">
              <view
                v-for="(s, idx) in slots"
                :key="s.key"
                class="flex items-center gap-1.5 border border-[var(--ot-border)] rounded-10px bg-[var(--ot-card)] px-2.5 py-1.5 text-12px"
              >
                <input v-model="s.label" class="w-12 bg-transparent text-main font-600" :maxlength="8">
                <input v-model="s.time" class="ot-mono w-13 bg-transparent text-11px text-muted" placeholder="08:00" :maxlength="5">
                <view
                  v-if="slots.length > 1"
                  class="i-carbon-close cursor-pointer text-13px text-muted hover:text-rose-500"
                  @click="removeSlot(idx)"
                />
              </view>
            </view>

            <view class="mt-2.5 flex items-center gap-2">
              <input
                v-model="customSlotLabel"
                class="ot-input flex-1 !py-1.5 !text-12px"
                placeholder="自定义时段（如：下午4点）"
                :maxlength="12"
              >
              <wd-button size="small" plain @click="addCustomSlot">
                添加时段
              </wd-button>
            </view>
          </view>

          <!-- 服用时机 -->
          <view>
            <view class="mb-1.5 text-12px text-sub font-500">
              服用时机
            </view>
            <view class="flex flex-wrap gap-1.5">
              <view
                v-for="m in MEAL_OPTIONS"
                :key="m.id"
                class="cursor-pointer rounded-full px-3 py-1 text-12px transition"
                :class="mealTiming === m.id
                  ? 'bg-[var(--wot-color-theme)] text-white font-500'
                  : 'bg-[var(--ot-fill)] text-sub hover:text-main'"
                @click="mealTiming = m.id"
              >
                {{ m.label }}
              </view>
            </view>
          </view>

          <!-- 图标与主题色 -->
          <view class="grid grid-cols-1 gap-3 sm:grid-cols-2">
            <view>
              <view class="mb-1.5 text-12px text-sub font-500">
                剂型图标
              </view>
              <view class="flex flex-wrap gap-1.5">
                <view
                  v-for="ic in ICON_OPTIONS"
                  :key="ic.id"
                  class="flex cursor-pointer items-center gap-1 border rounded-8px px-2 py-1 text-11px transition"
                  :class="icon === ic.id
                    ? 'border-[var(--wot-color-theme)] bg-[var(--wot-color-theme)]/10 text-[var(--wot-color-theme)] font-600'
                    : 'border-[var(--ot-border)] text-sub'"
                  @click="icon = ic.id"
                >
                  <view :class="ic.cls" class="text-14px" />
                  <text>{{ ic.label }}</text>
                </view>
              </view>
            </view>
            <view>
              <view class="mb-1.5 text-12px text-sub font-500">
                卡片色标
              </view>
              <view class="flex flex-wrap items-center gap-2 pt-1">
                <view
                  v-for="c in COLOR_OPTIONS"
                  :key="c.id"
                  class="h-26px w-26px flex cursor-pointer items-center justify-center rounded-full transition"
                  :style="{ backgroundColor: c.hex }"
                  @click="color = c.id"
                >
                  <view v-if="color === c.id" class="i-carbon-checkmark text-14px text-white" />
                </view>
              </view>
            </view>
          </view>

          <!-- 余量与备注 -->
          <view class="grid grid-cols-1 gap-3 sm:grid-cols-3">
            <view>
              <view class="mb-1 text-12px text-sub font-500">
                剩余次数（选填）
              </view>
              <input v-model="stockText" type="number" class="ot-input" placeholder="如：30">
            </view>
            <view class="sm:col-span-2">
              <view class="mb-1 text-12px text-sub font-500">
                医嘱 / 备注（选填）
              </view>
              <input v-model="note" class="ot-input" placeholder="如：整片吞服，不可掰开" :maxlength="120">
            </view>
          </view>
        </view>
      </scroll-view>

      <view class="flex items-center justify-end gap-2 border-t border-[var(--ot-border)] px-5 py-3">
        <wd-button plain size="small" @click="open = false">
          取消
        </wd-button>
        <wd-button type="primary" size="small" :loading="saving" @click="submit">
          {{ editing ? '保存修改' : '确认添加' }}
        </wd-button>
      </view>
    </view>
  </wd-popup>
</template>
