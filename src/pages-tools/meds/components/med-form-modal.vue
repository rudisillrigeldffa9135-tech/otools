<script setup lang="ts">
import type {
  MedColor,
  MedIconType,
  MedItem,
  MedMealTiming,
  MedScheduleType,
  MedSlot,
} from '../types'
import dayjs from 'dayjs'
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
const intervalDays = ref(2)
const startDay = ref(dayjs().format('YYYY-MM-DD'))
const weekdays = ref<number[]>([1, 3, 5])
const slots = ref<MedSlot[]>([
  { key: 'morning', label: '早', time: '08:00' },
  { key: 'evening', label: '晚', time: '20:00' },
])
const customSlotLabel = ref('')

const SCHEDULE_MODES: { id: MedScheduleType, label: string, sub: string }[] = [
  { id: 'daily', label: '每日规律', sub: '早/中/晚固定时段' },
  { id: 'interval', label: '隔日 / 周期', sub: '每2天、每3天、每周' },
  { id: 'weekly', label: '按星期几', sub: '一三五 / 工作日 / 周末' },
  { id: 'prn', label: '按需临时', sub: '不限次，记上次时间' },
]

const DOSAGE_PRESETS = ['1片', '半片', '2片', '1粒', '1袋', '10ml', '1滴', '1喷']

const INTERVAL_PRESETS = [
  { days: 2, label: '隔天一次 (每2天)' },
  { days: 3, label: '每3天一次' },
  { days: 5, label: '每5天一次' },
  { days: 7, label: '每周一次 (每7天)' },
]

const WEEKDAY_LABELS = [
  { id: 1, label: '一' },
  { id: 2, label: '二' },
  { id: 3, label: '三' },
  { id: 4, label: '四' },
  { id: 5, label: '五' },
  { id: 6, label: '六' },
  { id: 7, label: '日' },
]

const WEEKLY_PRESETS = [
  { label: '一三五', days: [1, 3, 5] },
  { label: '二四六', days: [2, 4, 6] },
  { label: '工作日', days: [1, 2, 3, 4, 5] },
  { label: '周末', days: [6, 7] },
]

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
  { id: 'morning_fasting', label: '晨起空腹' },
  { id: 'bedtime', label: '睡前' },
  { id: 'any', label: '不限时间' },
]

const SLOT_PRESETS: { label: string, slots: MedSlot[] }[] = [
  { label: '早 1 次', slots: [{ key: 'morning', label: '早', time: '08:00' }] },
  { label: '午 1 次', slots: [{ key: 'noon', label: '午', time: '12:30' }] },
  { label: '晚 1 次', slots: [{ key: 'evening', label: '晚', time: '19:30' }] },
  { label: '睡前 1 次', slots: [{ key: 'bedtime', label: '睡前', time: '22:00' }] },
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
    intervalDays.value = e.intervalDays || 2
    startDay.value = e.startDay || dayjs().format('YYYY-MM-DD')
    weekdays.value = e.weekdays?.length ? [...e.weekdays] : [1, 3, 5]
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
    intervalDays.value = 2
    startDay.value = dayjs().format('YYYY-MM-DD')
    weekdays.value = [1, 3, 5]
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

function toggleWeekday(dayId: number) {
  const idx = weekdays.value.indexOf(dayId)
  if (idx >= 0) {
    if (weekdays.value.length <= 1)
      return toast('至少保留 1 天')
    weekdays.value.splice(idx, 1)
  }
  else {
    weekdays.value.push(dayId)
    weekdays.value.sort((a, b) => a - b)
  }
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
      slots: scheduleType.value === 'prn' ? [] : slots.value,
      intervalDays: scheduleType.value === 'interval' ? intervalDays.value : undefined,
      startDay: scheduleType.value === 'interval' ? startDay.value : undefined,
      weekdays: scheduleType.value === 'weekly' ? weekdays.value : undefined,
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
    custom-style="width: 92vw; max-width: 520px; border-radius: 20px; max-height: 88vh; overflow: hidden;"
  >
    <view class="box-border w-full overflow-hidden bg-[var(--ot-card)] text-main">
      <view class="border-b border-[var(--ot-border)] px-4 py-3.5">
        <text class="text-16px font-600">{{ editing ? '编辑药物' : '添加常用药' }}</text>
      </view>

      <scroll-view scroll-y class="max-h-68vh w-full">
        <view class="box-border w-full px-4 py-3.5 space-y-4">
          <!-- 名称与剂量 -->
          <view class="grid grid-cols-1 gap-3 sm:grid-cols-2">
            <view class="min-w-0">
              <view class="mb-1 text-12px text-sub font-500">
                药品名称 <text class="text-rose-500">*</text>
              </view>
              <input v-model="name" class="ot-input" placeholder="如：阿司匹林肠溶片" :maxlength="60">
            </view>
            <view class="min-w-0">
              <view class="mb-1 text-12px text-sub font-500">
                每次剂量
              </view>
              <input v-model="dosage" class="ot-input" placeholder="如：100mg · 1片" :maxlength="40">
              <view class="mt-1.5 flex flex-wrap gap-1">
                <view
                  v-for="dp in DOSAGE_PRESETS"
                  :key="dp"
                  class="cursor-pointer rounded-6px bg-[var(--ot-fill)] px-2 py-0.5 text-10px text-sub active:opacity-70"
                  @click="dosage = dp"
                >
                  {{ dp }}
                </view>
              </view>
            </view>
          </view>

          <!-- 服药周期模式 -->
          <view>
            <view class="mb-1.5 text-12px text-sub font-500">
              服用周期
            </view>
            <view class="grid grid-cols-2 gap-2">
              <view
                v-for="m in SCHEDULE_MODES"
                :key="m.id"
                class="box-border cursor-pointer border rounded-12px px-2.5 py-2 transition"
                :class="scheduleType === m.id
                  ? 'border-emerald-500 bg-emerald-500/10'
                  : 'border-[var(--ot-border)] bg-[var(--ot-fill)]'"
                @click="scheduleType = m.id"
              >
                <view class="text-13px text-main font-600">
                  {{ m.label }}
                </view>
                <view class="mt-0.5 text-10px text-muted">
                  {{ m.sub }}
                </view>
              </view>
            </view>
          </view>

          <!-- 隔日 / 周期设置 -->
          <view v-if="scheduleType === 'interval'" class="box-border rounded-14px bg-[var(--ot-fill)] p-3 space-y-2">
            <view class="text-12px text-sub font-600">
              每隔几天服用一次
            </view>
            <view class="flex flex-wrap gap-1.5">
              <view
                v-for="ip in INTERVAL_PRESETS"
                :key="ip.days"
                class="cursor-pointer rounded-full px-2.5 py-1 text-11px transition"
                :class="intervalDays === ip.days
                  ? 'bg-emerald-600 text-white font-600'
                  : 'bg-[var(--ot-card)] text-sub border border-[var(--ot-border)]'"
                @click="intervalDays = ip.days"
              >
                {{ ip.label }}
              </view>
            </view>
            <view class="flex flex-wrap items-center gap-2 pt-1 text-12px text-sub">
              <text>自定义：每</text>
              <input v-model.number="intervalDays" type="number" class="ot-input !h-32px !w-14 !px-2 text-center">
              <text>天一次，从</text>
              <input v-model="startDay" class="ot-input ot-mono !h-32px !w-28 !px-2 !text-11px" placeholder="YYYY-MM-DD">
              <text>起</text>
            </view>
          </view>

          <!-- 按星期几设置 -->
          <view v-if="scheduleType === 'weekly'" class="box-border rounded-14px bg-[var(--ot-fill)] p-3 space-y-2">
            <view class="flex flex-wrap items-center justify-between gap-2">
              <text class="text-12px text-sub font-600">选择每周服药日</text>
              <view class="flex flex-wrap gap-1">
                <view
                  v-for="wp in WEEKLY_PRESETS"
                  :key="wp.label"
                  class="cursor-pointer border border-[var(--ot-border)] rounded-full bg-[var(--ot-card)] px-2 py-0.5 text-10px text-sub"
                  @click="weekdays = [...wp.days]"
                >
                  {{ wp.label }}
                </view>
              </view>
            </view>
            <view class="grid grid-cols-7 gap-1.5">
              <view
                v-for="wd in WEEKDAY_LABELS"
                :key="wd.id"
                class="cursor-pointer rounded-8px py-1.5 text-center text-12px transition"
                :class="weekdays.includes(wd.id)
                  ? 'bg-emerald-600 text-white font-600'
                  : 'bg-[var(--ot-card)] text-sub border border-[var(--ot-border)]'"
                @click="toggleWeekday(wd.id)"
              >
                {{ wd.label }}
              </view>
            </view>
          </view>

          <!-- 时段设置（非按需模式都支持时段） -->
          <view v-if="scheduleType !== 'prn'" class="box-border rounded-14px bg-[var(--ot-fill)] p-3">
            <view class="flex items-center justify-between">
              <text class="text-12px text-sub font-600">服药时段</text>
              <text class="text-11px text-muted">点击快捷模板</text>
            </view>
            <view class="mt-2 flex flex-wrap gap-1.5">
              <view
                v-for="p in SLOT_PRESETS"
                :key="p.label"
                class="cursor-pointer border border-[var(--ot-border)] rounded-full bg-[var(--ot-card)] px-2.5 py-1 text-11px text-sub active:opacity-70"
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
                class="ot-input min-w-0 flex-1 !h-34px !text-12px"
                placeholder="自定义时段（如：下午4点）"
                :maxlength="12"
              >
              <view class="ot-btn-ghost shrink-0" @click="addCustomSlot">
                添加时段
              </view>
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
                :style="mealTiming === m.id
                  ? { backgroundColor: '#059669', color: '#ffffff', fontWeight: '600' }
                  : { backgroundColor: 'var(--ot-fill)', color: 'var(--ot-text-2)' }"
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
                    ? 'border-emerald-500 bg-emerald-500/12 text-emerald-600 font-600'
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
            <view class="min-w-0">
              <view class="mb-1 text-12px text-sub font-500">
                剩余次数（选填）
              </view>
              <input v-model="stockText" type="number" class="ot-input" placeholder="如：30">
            </view>
            <view class="min-w-0 sm:col-span-2">
              <view class="mb-1 text-12px text-sub font-500">
                医嘱 / 备注（选填）
              </view>
              <input v-model="note" class="ot-input" placeholder="如：整片吞服，不可掰开" :maxlength="120">
            </view>
          </view>
        </view>
      </scroll-view>

      <view class="flex items-center justify-end gap-2 border-t border-[var(--ot-border)] px-4 py-3">
        <view class="ot-btn-ghost" @click="open = false">
          取消
        </view>
        <view class="ot-btn-primary" :class="{ 'opacity-60': saving }" @click="!saving && submit()">
          {{ saving ? '保存中…' : (editing ? '保存修改' : '确认添加') }}
        </view>
      </view>
    </view>
  </wd-popup>
</template>

<style lang="scss" scoped>
.ot-btn-primary {
  display: inline-flex;
  align-items: center;
  justify-content: center;
  padding: 7px 14px;
  border-radius: 10px;
  background: #059669;
  color: #ffffff;
  font-size: 13px;
  font-weight: 600;
  cursor: pointer;
}

.ot-btn-ghost {
  display: inline-flex;
  align-items: center;
  justify-content: center;
  padding: 6px 12px;
  border-radius: 10px;
  background: var(--ot-fill);
  border: 1px solid var(--ot-border);
  color: var(--ot-text);
  font-size: 12px;
  font-weight: 500;
  cursor: pointer;
}
</style>
