<script lang="ts" setup>
import type { MedColor, MedIconType, MedItem, MedLog, MedMealTiming } from './types'
import dayjs from 'dayjs'
import { checkinMed, deleteMedItem, deleteMedLog, getMedOverview, updateMedItem } from '@/api/meds'
import { confirmDelete, toast } from '@/utils/common'
import MedFormModal from './components/med-form-modal.vue'

definePage({
  style: { navigationBarTitleText: '吃药记录' },
})

const loading = ref(true)
const items = ref<MedItem[]>([])
const logs = ref<MedLog[]>([])
const activeTab = ref<'today' | 'history' | 'cabinet'>('today')
const selectedDay = ref(dayjs().format('YYYY-MM-DD'))
const checkingKey = ref('')

const formOpen = ref(false)
const editingItem = ref<MedItem | null>(null)

const todayStr = computed(() => dayjs().format('YYYY-MM-DD'))
const isToday = computed(() => selectedDay.value === todayStr.value)

const DAY_CHOICES = computed(() => {
  return [
    { day: dayjs().format('YYYY-MM-DD'), label: '今天' },
    { day: dayjs().subtract(1, 'day').format('YYYY-MM-DD'), label: '昨天' },
    { day: dayjs().subtract(2, 'day').format('YYYY-MM-DD'), label: '前天' },
  ]
})

const COLOR_MAP: Record<MedColor, { accent: string, softBg: string, ring: string, text: string }> = {
  emerald: { accent: '#10b981', softBg: 'rgba(16, 185, 129, 0.12)', ring: 'rgba(16, 185, 129, 0.35)', text: '#059669' },
  blue: { accent: '#3b82f6', softBg: 'rgba(59, 130, 246, 0.12)', ring: 'rgba(59, 130, 246, 0.35)', text: '#2563eb' },
  amber: { accent: '#f59e0b', softBg: 'rgba(245, 158, 11, 0.12)', ring: 'rgba(245, 158, 11, 0.35)', text: '#d97706' },
  rose: { accent: '#f43f5e', softBg: 'rgba(244, 63, 94, 0.12)', ring: 'rgba(244, 63, 94, 0.35)', text: '#e11d48' },
  violet: { accent: '#8b5cf6', softBg: 'rgba(139, 92, 246, 0.12)', ring: 'rgba(139, 92, 246, 0.35)', text: '#7c3aed' },
  cyan: { accent: '#06b6d4', softBg: 'rgba(6, 182, 212, 0.12)', ring: 'rgba(6, 182, 212, 0.35)', text: '#0891b2' },
}

const ICON_MAP: Record<MedIconType, string> = {
  pill: 'i-carbon-medication',
  capsule: 'i-carbon-pills',
  drop: 'i-carbon-rain-drop',
  spray: 'i-carbon-windy',
  syrup: 'i-carbon-drink-01',
  patch: 'i-carbon-bandage',
}

const MEAL_LABEL: Record<MedMealTiming, string> = {
  any: '',
  before_meal: '饭前',
  after_meal: '饭后',
  with_meal: '随餐',
  empty: '空腹',
  bedtime: '睡前',
}

async function load() {
  loading.value = true
  try {
    const res = await getMedOverview(35)
    items.value = res.items
    logs.value = res.logs
  }
  catch (e: any) {
    toast(e?.message || '加载失败')
  }
  finally {
    loading.value = false
  }
}

onMounted(() => {
  load()
})

const activeDailyItems = computed(() => items.value.filter(i => i.active && i.scheduleType === 'daily'))
const activePrnItems = computed(() => items.value.filter(i => i.active && i.scheduleType === 'prn'))

/** 当日各药物各时段最新一条打卡映射: `${medId}:${slotKey}` -> MedLog */
const daySlotLogMap = computed(() => {
  const map = new Map<string, MedLog>()
  for (const log of logs.value) {
    if (log.day !== selectedDay.value)
      continue
    const key = `${log.medId}:${log.slotKey}`
    if (!map.has(key))
      map.set(key, log)
  }
  return map
})

const dayLogsByMed = computed(() => {
  const map = new Map<number, MedLog[]>()
  for (const log of logs.value) {
    if (log.day !== selectedDay.value)
      continue
    const arr = map.get(log.medId) || []
    arr.push(log)
    map.set(log.medId, arr)
  }
  return map
})

const latestLogByMed = computed(() => {
  const map = new Map<number, MedLog>()
  for (const log of logs.value) {
    if (!map.has(log.medId))
      map.set(log.medId, log)
  }
  return map
})

const daySummary = computed(() => {
  let totalSlots = 0
  let doneSlots = 0
  for (const med of activeDailyItems.value) {
    const slots = med.slots.length ? med.slots : [{ key: 'morning', label: '早' }]
    totalSlots += slots.length
    for (const s of slots) {
      if (daySlotLogMap.value.has(`${med.id}:${s.key}`))
        doneSlots++
    }
  }
  const pct = totalSlots > 0 ? Math.round((doneSlots / totalSlots) * 100) : 0
  return { totalSlots, doneSlots, pct }
})

const last7DaysStrip = computed(() => {
  const dailySlotTotal = activeDailyItems.value.reduce((acc, m) => acc + Math.max(1, m.slots.length), 0)
  const out: { day: string, short: string, done: number, total: number, pct: number }[] = []
  for (let i = 6; i >= 0; i--) {
    const d = dayjs().subtract(i, 'day')
    const ymd = d.format('YYYY-MM-DD')
    const doneKeys = new Set<string>()
    for (const log of logs.value) {
      if (log.day === ymd)
        doneKeys.add(`${log.medId}:${log.slotKey}`)
    }
    const done = doneKeys.size
    const total = dailySlotTotal
    const pct = total > 0 ? Math.min(100, Math.round((done / total) * 100)) : (done > 0 ? 100 : 0)
    out.push({
      day: ymd,
      short: i === 0 ? '今' : d.format('D'),
      done,
      total,
      pct,
    })
  }
  return out
})

const groupedHistory = computed(() => {
  const groups: { day: string, label: string, items: MedLog[] }[] = []
  const map = new Map<string, MedLog[]>()
  for (const log of logs.value) {
    const list = map.get(log.day) || []
    list.push(log)
    map.set(log.day, list)
  }
  const days = Array.from(map.keys()).sort((a, b) => b.localeCompare(a))
  for (const d of days) {
    let label = d
    if (d === todayStr.value)
      label = `今天 · ${d}`
    else if (d === dayjs().subtract(1, 'day').format('YYYY-MM-DD'))
      label = `昨天 · ${d}`
    groups.push({ day: d, label, items: map.get(d)! })
  }
  return groups
})

const medMap = computed(() => new Map(items.value.map(i => [i.id, i])))

function formatTime(sec: number) {
  return dayjs(sec * 1000).format('HH:mm')
}

function formatSince(sec: number) {
  const diffMin = Math.max(0, Math.floor((Date.now() / 1000 - sec) / 60))
  if (diffMin < 1)
    return '刚刚服用'
  if (diffMin < 60)
    return `${diffMin} 分钟前`
  const h = Math.floor(diffMin / 60)
  const m = diffMin % 60
  if (h < 24)
    return m > 0 ? `${h} 小时 ${m} 分前` : `${h} 小时前`
  const days = Math.floor(h / 24)
  return `${days} 天前`
}

function slotLabelOf(medId: number, slotKey: string) {
  if (slotKey === 'prn')
    return '按需'
  const med = medMap.value.get(medId)
  return med?.slots.find(s => s.key === slotKey)?.label || ''
}

function resolveTakenAtForDay(day: string) {
  if (day === todayStr.value)
    return Math.floor(Date.now() / 1000)
  // 补录过去日期默认取当天中午 12:00
  return Math.floor(dayjs(`${day} 12:00:00`).valueOf() / 1000)
}

async function handleSlotTap(med: MedItem, slotKey: string, slotLabel: string) {
  const existing = daySlotLogMap.value.get(`${med.id}:${slotKey}`)
  if (existing) {
    uni.showModal({
      title: '撤销打卡',
      content: `确定撤销「${med.name} · ${slotLabel}」(${formatTime(existing.takenAt)}) 的服药记录吗？`,
      confirmText: '撤销',
      confirmColor: '#ef4444',
      success: async (res) => {
        if (!res.confirm)
          return
        await undoLog(existing)
      },
    })
    return
  }

  const key = `${med.id}:${slotKey}`
  if (checkingKey.value)
    return
  checkingKey.value = key
  try {
    const res = await checkinMed({
      medId: med.id,
      day: selectedDay.value,
      slotKey,
      takenAt: resolveTakenAtForDay(selectedDay.value),
    })
    logs.value.unshift(res.log)
    const idx = items.value.findIndex(i => i.id === res.item.id)
    if (idx !== -1)
      items.value[idx] = res.item
    toast(`已打卡「${med.name} · ${slotLabel}」`, 'success')
  }
  catch (e: any) {
    toast(e?.message || '打卡失败')
  }
  finally {
    checkingKey.value = ''
  }
}

async function handlePrnCheckin(med: MedItem) {
  const key = `${med.id}:prn`
  if (checkingKey.value)
    return
  checkingKey.value = key
  try {
    const res = await checkinMed({
      medId: med.id,
      day: selectedDay.value,
      slotKey: 'prn',
      takenAt: resolveTakenAtForDay(selectedDay.value),
    })
    logs.value.unshift(res.log)
    const idx = items.value.findIndex(i => i.id === res.item.id)
    if (idx !== -1)
      items.value[idx] = res.item
    toast(`已记录「${med.name}」`, 'success')
  }
  catch (e: any) {
    toast(e?.message || '记录失败')
  }
  finally {
    checkingKey.value = ''
  }
}

async function undoLog(log: MedLog) {
  try {
    const res = await deleteMedLog(log.id)
    logs.value = logs.value.filter(l => l.id !== log.id)
    if (res.item) {
      const idx = items.value.findIndex(i => i.id === res.item!.id)
      if (idx !== -1)
        items.value[idx] = res.item!
    }
    toast('已撤销本次记录', 'success')
  }
  catch (e: any) {
    toast(e?.message || '撤销失败')
  }
}

function openCreate() {
  editingItem.value = null
  formOpen.value = true
}

function openEdit(item: MedItem) {
  editingItem.value = item
  formOpen.value = true
}

async function toggleActive(item: MedItem) {
  try {
    const updated = await updateMedItem(item.id, { active: !item.active })
    const idx = items.value.findIndex(i => i.id === updated.id)
    if (idx !== -1)
      items.value[idx] = updated
    toast(updated.active ? '已恢复在用' : '已暂停提醒', 'success')
  }
  catch (e: any) {
    toast(e?.message || '操作失败')
  }
}

function removeItem(item: MedItem) {
  confirmDelete('删除药物', `确定删除「${item.name}」及其所有打卡记录吗？`, async () => {
    await deleteMedItem(item.id)
    items.value = items.value.filter(i => i.id !== item.id)
    logs.value = logs.value.filter(l => l.medId !== item.id)
    toast('已删除', 'success')
  })
}
</script>

<template>
  <view class="mx-auto max-w-920px px-3 pb-10 pt-3 sm:px-5">
    <!-- 顶部健康状态总览卡片 -->
    <view class="med-hero relative overflow-hidden rounded-20px p-4 text-white shadow-sm sm:p-5">
      <view class="med-hero__glow" />
      <view class="relative z-1 flex items-center justify-between gap-3">
        <view class="min-w-0 flex-1">
          <view class="flex items-center gap-2">
            <text class="rounded-full bg-white/20 px-2.5 py-0.5 text-11px font-500">
              {{ isToday ? '今日用药看板' : `${selectedDay} 补录视图` }}
            </text>
            <text v-if="daySummary.totalSlots > 0 && daySummary.doneSlots === daySummary.totalSlots" class="rounded-full bg-emerald-300/25 px-2 py-0.5 text-11px text-emerald-100 font-600">
              今日已全部按时服用
            </text>
          </view>
          <view class="mt-2 flex items-baseline gap-2">
            <text class="text-28px font-700 leading-none">{{ daySummary.doneSlots }}</text>
            <text class="text-14px text-white/80">/ {{ daySummary.totalSlots }} 次规律用药</text>
          </view>
          <view class="mt-2.5 h-6px w-full max-w-280px overflow-hidden rounded-full bg-white/20">
            <view
              class="h-full rounded-full bg-white transition-all duration-300"
              :style="{ width: `${daySummary.pct}%` }"
            />
          </view>
        </view>

        <!-- 右侧进度环 + 添加按钮 -->
        <view class="flex shrink-0 flex-col items-end gap-2">
          <view class="h-56px w-56px flex flex-col items-center justify-center border-2 border-white/40 rounded-full bg-white/15 backdrop-blur-sm">
            <text class="text-15px font-700 leading-none">{{ daySummary.pct }}%</text>
            <text class="mt-0.5 text-10px text-white/80">完成度</text>
          </view>
          <view
            class="flex cursor-pointer items-center gap-1 rounded-full bg-white px-3 py-1 text-12px text-emerald-700 font-600 shadow-sm active:scale-96"
            @click="openCreate"
          >
            <view class="i-carbon-add text-14px" />
            <text>加药</text>
          </view>
        </view>
      </view>

      <!-- 近 7 日依从性条 -->
      <view v-if="items.length" class="relative z-1 mt-4 flex items-center justify-between gap-1.5 border-t border-white/15 pt-3">
        <view
          v-for="d in last7DaysStrip"
          :key="d.day"
          class="flex flex-1 cursor-pointer flex-col items-center gap-1 rounded-8px py-1 transition"
          :class="selectedDay === d.day ? 'bg-white/20' : 'hover:bg-white/10'"
          @click="selectedDay = d.day; activeTab = 'today'"
        >
          <view class="h-24px w-8px flex items-end overflow-hidden rounded-full bg-white/20">
            <view class="w-full rounded-full bg-white transition-all" :style="{ height: `${Math.max(12, d.pct)}%` }" />
          </view>
          <text class="text-10px" :class="selectedDay === d.day ? 'text-white font-700' : 'text-white/75'">{{ d.short }}</text>
        </view>
      </view>
    </view>

    <!-- 分段导航栏 + 日期快速切换 -->
    <view class="mt-3 flex flex-wrap items-center justify-between gap-2">
      <view class="inline-flex rounded-12px bg-[var(--ot-fill)] p-1">
        <view
          v-for="t in ([
            { id: 'today', label: '每日打卡' },
            { id: 'history', label: `服药记录 (${logs.length})` },
            { id: 'cabinet', label: `我的药箱 (${items.length})` },
          ] as const)"
          :key="t.id"
          class="cursor-pointer rounded-9px px-3 py-1.5 text-12px transition"
          :class="activeTab === t.id
            ? 'bg-[var(--ot-card)] text-main font-600 shadow-sm'
            : 'text-sub hover:text-main'"
          @click="activeTab = t.id"
        >
          {{ t.label }}
        </view>
      </view>

      <view v-if="activeTab === 'today'" class="inline-flex items-center gap-1 rounded-10px bg-[var(--ot-fill)] p-1">
        <view
          v-for="dc in DAY_CHOICES"
          :key="dc.day"
          class="cursor-pointer rounded-7px px-2.5 py-1 text-11px transition"
          :class="selectedDay === dc.day
            ? 'bg-[var(--ot-card)] text-[var(--wot-color-theme)] font-600 shadow-sm'
            : 'text-muted hover:text-main'"
          @click="selectedDay = dc.day"
        >
          {{ dc.label }}
        </view>
      </view>
    </view>

    <!-- 加载中 -->
    <view v-if="loading" class="mt-6 rounded-16px bg-[var(--ot-card)] py-12 text-center text-13px text-muted">
      正在同步药箱数据…
    </view>

    <!-- TAB 1: 每日打卡 -->
    <view v-else-if="activeTab === 'today'" class="mt-3 space-y-3">
      <!-- 空状态 -->
      <view v-if="!activeDailyItems.length && !activePrnItems.length" class="rounded-18px bg-[var(--ot-card)] px-5 py-10 text-center shadow-sm">
        <view class="mx-auto h-52px w-52px flex items-center justify-center rounded-full bg-emerald-500/12 text-emerald-600">
          <view class="i-carbon-medication text-28px" />
        </view>
        <view class="mt-3 text-15px text-main font-600">
          药箱还是空的
        </view>
        <view class="mt-1 text-12px text-muted">
          添加常用药后，每次吃药点一下即可完成打卡，再也不怕记混「今天到底吃没吃」
        </view>
        <view class="mt-4">
          <wd-button type="primary" size="small" @click="openCreate">
            添加第一种常用药
          </wd-button>
        </view>
      </view>

      <!-- 规律用药卡片 -->
      <view v-if="activeDailyItems.length" class="space-y-2.5">
        <view
          v-for="med in activeDailyItems"
          :key="med.id"
          class="med-card relative overflow-hidden border border-[var(--ot-border)] rounded-16px bg-[var(--ot-card)] p-3.5 shadow-sm transition"
        >
          <view class="med-card__bar" :style="{ backgroundColor: COLOR_MAP[med.color].accent }" />

          <view class="flex items-start justify-between gap-2.5 pl-2">
            <view class="min-w-0 flex flex-1 items-center gap-2.5">
              <view
                class="h-38px w-38px flex shrink-0 items-center justify-center rounded-12px"
                :style="{ backgroundColor: COLOR_MAP[med.color].softBg, color: COLOR_MAP[med.color].accent }"
              >
                <view :class="ICON_MAP[med.icon]" class="text-20px" />
              </view>
              <view class="min-w-0 flex-1">
                <view class="flex flex-wrap items-center gap-1.5">
                  <text class="truncate text-15px text-main font-600">{{ med.name }}</text>
                  <text
                    v-if="MEAL_LABEL[med.mealTiming]"
                    class="rounded-6px bg-[var(--ot-fill)] px-1.5 py-0.5 text-10px text-sub font-500"
                  >
                    {{ MEAL_LABEL[med.mealTiming] }}
                  </text>
                  <text
                    v-if="med.stock !== null"
                    class="rounded-6px px-1.5 py-0.5 text-10px font-500"
                    :class="med.stock <= 5 ? 'bg-rose-500/12 text-rose-500' : 'bg-[var(--ot-fill)] text-muted'"
                  >
                    余 {{ med.stock }} 次
                  </text>
                </view>
                <view class="mt-0.5 flex flex-wrap items-center gap-x-2 text-12px text-muted">
                  <text v-if="med.dosage">{{ med.dosage }}</text>
                  <text v-if="med.note" class="truncate">· {{ med.note }}</text>
                </view>
              </view>
            </view>

            <view
              class="i-carbon-edit shrink-0 cursor-pointer p-1 text-15px text-muted hover:text-main"
              @click="openEdit(med)"
            />
          </view>

          <!-- 时段打卡胶囊区 -->
          <view class="mt-3 flex flex-wrap gap-2 pl-2">
            <view
              v-for="slot in (med.slots.length ? med.slots : [{ key: 'morning', label: '早' }])"
              :key="slot.key"
              class="flex cursor-pointer items-center gap-1.5 border rounded-12px px-3 py-2 text-12px transition active:scale-96"
              :style="daySlotLogMap.has(`${med.id}:${slot.key}`)
                ? {
                  backgroundColor: COLOR_MAP[med.color].softBg,
                  borderColor: COLOR_MAP[med.color].ring,
                  color: COLOR_MAP[med.color].text,
                }
                : undefined"
              :class="!daySlotLogMap.has(`${med.id}:${slot.key}`)
                ? 'border-dashed border-[var(--ot-border)] bg-[var(--ot-fill)] text-sub hover:border-[var(--wot-color-theme)]'
                : 'font-600'"
              @click="handleSlotTap(med, slot.key, slot.label)"
            >
              <view
                v-if="daySlotLogMap.has(`${med.id}:${slot.key}`)"
                class="i-carbon-checkmark-filled text-15px"
              />
              <view v-else class="i-carbon-circle-dash text-15px text-muted" />
              <text>{{ slot.label }}</text>
              <text v-if="daySlotLogMap.has(`${med.id}:${slot.key}`)" class="ot-mono text-11px opacity-85">
                {{ formatTime(daySlotLogMap.get(`${med.id}:${slot.key}`)!.takenAt) }}
              </text>
              <text v-else-if="slot.time" class="ot-mono text-11px text-muted">
                {{ slot.time }}
              </text>
            </view>
          </view>
        </view>
      </view>

      <!-- 按需/临时用药 -->
      <view v-if="activePrnItems.length" class="pt-1">
        <view class="mb-2 px-1 text-12px text-muted font-600">
          按需 / 临时用药
        </view>
        <view class="space-y-2">
          <view
            v-for="med in activePrnItems"
            :key="med.id"
            class="med-card relative flex items-center justify-between gap-3 overflow-hidden border border-[var(--ot-border)] rounded-16px bg-[var(--ot-card)] p-3.5 shadow-sm"
          >
            <view class="med-card__bar" :style="{ backgroundColor: COLOR_MAP[med.color].accent }" />
            <view class="min-w-0 flex flex-1 items-center gap-2.5 pl-2">
              <view
                class="h-36px w-36px flex shrink-0 items-center justify-center rounded-12px"
                :style="{ backgroundColor: COLOR_MAP[med.color].softBg, color: COLOR_MAP[med.color].accent }"
              >
                <view :class="ICON_MAP[med.icon]" class="text-19px" />
              </view>
              <view class="min-w-0 flex-1">
                <view class="flex items-center gap-1.5">
                  <text class="truncate text-14px text-main font-600">{{ med.name }}</text>
                  <text v-if="med.dosage" class="text-11px text-muted">{{ med.dosage }}</text>
                </view>
                <view class="mt-0.5 text-11px text-muted">
                  <text v-if="latestLogByMed.get(med.id)">
                    上次：{{ formatSince(latestLogByMed.get(med.id)!.takenAt) }}（{{ isToday ? '今日' : '当日' }} {{ (dayLogsByMed.get(med.id) || []).length }} 次）
                  </text>
                  <text v-else>近期暂无服药记录</text>
                </view>
              </view>
            </view>

            <view
              class="shrink-0 cursor-pointer rounded-10px px-3 py-1.5 text-12px text-white font-600 shadow-sm active:scale-95"
              :style="{ backgroundColor: COLOR_MAP[med.color].accent }"
              @click="handlePrnCheckin(med)"
            >
              + 记一次
            </view>
          </view>
        </view>
      </view>
    </view>

    <!-- TAB 2: 服药记录时间线 -->
    <view v-else-if="activeTab === 'history'" class="mt-3 space-y-3">
      <view v-if="!groupedHistory.length" class="rounded-16px bg-[var(--ot-card)] py-12 text-center text-13px text-muted">
        近 35 天暂无服药打卡记录
      </view>
      <view v-for="group in groupedHistory" :key="group.day" class="border border-[var(--ot-border)] rounded-16px bg-[var(--ot-card)] p-3.5 shadow-sm">
        <view class="mb-2 flex items-center justify-between border-b border-[var(--ot-border)] pb-2">
          <text class="text-13px text-main font-600">{{ group.label }}</text>
          <text class="text-11px text-muted">共 {{ group.items.length }} 次</text>
        </view>
        <view class="divide-y divide-[var(--ot-border)]">
          <view v-for="log in group.items" :key="log.id" class="flex items-center justify-between gap-2 py-2.5">
            <view class="min-w-0 flex items-center gap-2.5">
              <text class="ot-mono shrink-0 rounded-6px bg-[var(--ot-fill)] px-2 py-0.5 text-12px text-main font-600">
                {{ formatTime(log.takenAt) }}
              </text>
              <view class="min-w-0">
                <view class="flex items-center gap-1.5">
                  <text class="truncate text-13px text-main font-600">{{ log.medName || medMap.get(log.medId)?.name || '已删除药物' }}</text>
                  <text v-if="slotLabelOf(log.medId, log.slotKey)" class="rounded-4px bg-emerald-500/12 px-1.5 py-0.2 text-10px text-emerald-600 font-500">
                    {{ slotLabelOf(log.medId, log.slotKey) }}
                  </text>
                </view>
                <view v-if="log.doseText || log.note" class="mt-0.5 truncate text-11px text-muted">
                  {{ [log.doseText, log.note].filter(Boolean).join(' · ') }}
                </view>
              </view>
            </view>
            <view
              class="shrink-0 cursor-pointer rounded-6px px-2 py-1 text-11px text-muted hover:bg-rose-500/10 hover:text-rose-500"
              @click="undoLog(log)"
            >
              撤销
            </view>
          </view>
        </view>
      </view>
    </view>

    <!-- TAB 3: 我的药箱 -->
    <view v-else class="mt-3 space-y-2.5">
      <view class="flex items-center justify-between px-1">
        <text class="text-12px text-muted">管理常用药与每日服药时段</text>
        <wd-button type="primary" size="small" @click="openCreate">
          + 新增药物
        </wd-button>
      </view>
      <view v-if="!items.length" class="rounded-16px bg-[var(--ot-card)] py-10 text-center text-13px text-muted">
        暂无药物，点击右上角新增
      </view>
      <view
        v-for="med in items"
        :key="med.id"
        class="border border-[var(--ot-border)] rounded-16px bg-[var(--ot-card)] p-3.5 shadow-sm"
        :class="{ 'opacity-60': !med.active }"
      >
        <view class="flex items-center justify-between gap-2">
          <view class="min-w-0 flex flex-1 items-center gap-2.5">
            <view
              class="h-36px w-36px flex shrink-0 items-center justify-center rounded-12px"
              :style="{ backgroundColor: COLOR_MAP[med.color].softBg, color: COLOR_MAP[med.color].accent }"
            >
              <view :class="ICON_MAP[med.icon]" class="text-19px" />
            </view>
            <view class="min-w-0 flex-1">
              <view class="flex items-center gap-1.5">
                <text class="truncate text-14px text-main font-600">{{ med.name }}</text>
                <text class="rounded-4px bg-[var(--ot-fill)] px-1.5 py-0.5 text-10px text-sub">
                  {{ med.scheduleType === 'daily' ? `每日 ${med.slots.length} 次` : '按需' }}
                </text>
                <text v-if="!med.active" class="rounded-4px bg-amber-500/15 px-1.5 py-0.5 text-10px text-amber-600">
                  已停用
                </text>
              </view>
              <view class="mt-0.5 truncate text-11px text-muted">
                {{ [med.dosage, MEAL_LABEL[med.mealTiming], med.stock !== null ? `余 ${med.stock} 次` : '', med.note].filter(Boolean).join(' · ') || '无额外备注' }}
              </view>
            </view>
          </view>

          <view class="flex shrink-0 items-center gap-1">
            <view
              class="cursor-pointer rounded-8px px-2 py-1 text-11px text-sub hover:bg-[var(--ot-fill)]"
              @click="toggleActive(med)"
            >
              {{ med.active ? '停用' : '启用' }}
            </view>
            <view
              class="i-carbon-edit cursor-pointer p-1.5 text-15px text-muted hover:text-[var(--wot-color-theme)]"
              @click="openEdit(med)"
            />
            <view
              class="i-carbon-trash-can cursor-pointer p-1.5 text-15px text-muted hover:text-rose-500"
              @click="removeItem(med)"
            />
          </view>
        </view>
      </view>
    </view>

    <MedFormModal v-model="formOpen" :editing="editingItem" @saved="load" />
  </view>
</template>

<style lang="scss" scoped>
.med-hero {
  background: linear-gradient(135deg, #059669 0%, #0d9488 55%, #0284c7 100%);
}

.med-hero__glow {
  position: absolute;
  top: -40px;
  right: -30px;
  width: 160px;
  height: 160px;
  border-radius: 9999px;
  background: radial-gradient(circle, rgba(255, 255, 255, 0.25) 0%, rgba(255, 255, 255, 0) 70%);
  pointer-events: none;
}

.med-card__bar {
  position: absolute;
  left: 0;
  top: 12px;
  bottom: 12px;
  width: 4px;
  border-radius: 0 4px 4px 0;
}
</style>
