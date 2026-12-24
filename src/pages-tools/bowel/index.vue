<script lang="ts" setup>
import type { BowelAttachment, BowelKind, BowelLog } from './types'
import dayjs from 'dayjs'
import { createBowelLog, deleteBowelLog, fetchBowelImageObjectUrl, getBowelOverview } from '@/api/bowel'
import { formatBytes } from '@/pages-tools/hospital/image-compress'
import { copyText, toast } from '@/utils/common'
import BowelLogModal from './components/bowel-log-modal.vue'

definePage({
  style: { navigationBarTitleText: '拉了吗？' },
})

const loading = ref(true)
const logs = ref<BowelLog[]>([])
const activeTab = ref<'today' | 'stats' | 'history'>('today')
const selectedDay = ref(dayjs().format('YYYY-MM-DD'))
const quickSaving = ref<BowelKind | null>(null)
const privacyMask = ref(true)

const modalOpen = ref(false)
const modalKind = ref<BowelKind>('stool')

// 轻量如厕计时器
const timerRunning = ref(false)
const timerSec = ref(0)
let timerHandle: ReturnType<typeof setInterval> | null = null

const previewUrlCache = reactive<Record<string, string>>({})
const loadingImgKey = ref<string | null>(null)

const todayStr = computed(() => dayjs().format('YYYY-MM-DD'))
const DAY_CHOICES = computed(() => [
  { day: dayjs().format('YYYY-MM-DD'), label: '今天' },
  { day: dayjs().subtract(1, 'day').format('YYYY-MM-DD'), label: '昨天' },
  { day: dayjs().subtract(2, 'day').format('YYYY-MM-DD'), label: '前天' },
])

const BRISTOL_SHORT: Record<number, string> = {
  1: '1型·硬球',
  2: '2型·偏硬',
  3: '3型·正常偏干',
  4: '4型·理想香蕉',
  5: '5型·偏软',
  6: '6型·糊状',
  7: '7型·水样',
}

const URINE_COLOR_LABEL: Record<string, string> = {
  clear: '透明',
  pale_yellow: '淡黄',
  yellow: '明黄',
  dark_yellow: '深黄',
  amber: '茶色',
  red: '偏红',
}

const STOOL_FEELING_LABEL: Record<string, string> = {
  smooth: '顺畅',
  strain: '费力',
  urgent: '急迫',
  pain: '腹痛',
  incomplete: '未尽感',
}

async function load() {
  loading.value = true
  try {
    const res = await getBowelOverview(45)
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

onUnmounted(() => {
  if (timerHandle)
    clearInterval(timerHandle)
  // #ifdef H5
  Object.values(previewUrlCache).forEach((u) => {
    if (u.startsWith('blob:'))
      URL.revokeObjectURL(u)
  })
  // #endif
})

function toggleTimer() {
  if (timerRunning.value) {
    timerRunning.value = false
    if (timerHandle) {
      clearInterval(timerHandle)
      timerHandle = null
    }
    return
  }
  timerRunning.value = true
  timerHandle = setInterval(() => {
    timerSec.value += 1
  }, 1000)
}

function resetTimer() {
  timerRunning.value = false
  if (timerHandle) {
    clearInterval(timerHandle)
    timerHandle = null
  }
  timerSec.value = 0
}

const timerDisplay = computed(() => {
  const m = String(Math.floor(timerSec.value / 60)).padStart(2, '0')
  const s = String(timerSec.value % 60).padStart(2, '0')
  return `${m}:${s}`
})

const latestStool = computed(() => logs.value.find(l => l.kind === 'stool') || null)
const latestUrine = computed(() => logs.value.find(l => l.kind === 'urine') || null)

const sinceLastStool = computed(() => {
  if (!latestStool.value)
    return { text: '暂无记录', overdue: false }
  const diffMin = Math.max(0, Math.floor((Date.now() / 1000 - latestStool.value.loggedAt) / 60))
  const h = Math.floor(diffMin / 60)
  const d = Math.floor(h / 24)
  const remH = h % 24
  if (diffMin < 60)
    return { text: `${diffMin} 分钟前`, overdue: false }
  if (d === 0)
    return { text: `${h} 小时前`, overdue: false }
  return { text: `${d} 天 ${remH} 小时前`, overdue: h >= 48 }
})

const dayLogs = computed(() => logs.value.filter(l => l.day === selectedDay.value))
const dayStoolCount = computed(() => dayLogs.value.filter(l => l.kind === 'stool').length)
const dayUrineCount = computed(() => dayLogs.value.filter(l => l.kind === 'urine').length)

const last14Days = computed(() => {
  const out: { day: string, short: string, stool: number, urine: number }[] = []
  for (let i = 13; i >= 0; i--) {
    const d = dayjs().subtract(i, 'day')
    const ymd = d.format('YYYY-MM-DD')
    const items = logs.value.filter(l => l.day === ymd)
    out.push({
      day: ymd,
      short: i === 0 ? '今' : d.format('D'),
      stool: items.filter(x => x.kind === 'stool').length,
      urine: items.filter(x => x.kind === 'urine').length,
    })
  }
  return out
})

const bristolStats = computed(() => {
  const stools = logs.value.filter(l => l.kind === 'stool')
  const total = stools.length
  const counts = { dry: 0, ideal: 0, soft: 0 }
  for (const s of stools) {
    const b = s.bristol || 4
    if (b <= 2)
      counts.dry++
    else if (b <= 4)
      counts.ideal++
    else
      counts.soft++
  }
  return {
    total,
    dryPct: total ? Math.round((counts.dry / total) * 100) : 0,
    idealPct: total ? Math.round((counts.ideal / total) * 100) : 0,
    softPct: total ? Math.round((counts.soft / total) * 100) : 0,
  }
})

const groupedHistory = computed(() => {
  const map = new Map<string, BowelLog[]>()
  for (const l of logs.value) {
    const arr = map.get(l.day) || []
    arr.push(l)
    map.set(l.day, arr)
  }
  return Array.from(map.keys())
    .sort((a, b) => b.localeCompare(a))
    .map(d => ({
      day: d,
      label: d === todayStr.value ? `今天 · ${d}` : d,
      items: map.get(d)!,
    }))
})

async function quickLog(kind: BowelKind) {
  if (quickSaving.value)
    return
  quickSaving.value = kind
  try {
    const loggedAt = selectedDay.value === todayStr.value
      ? Math.floor(Date.now() / 1000)
      : Math.floor(dayjs(`${selectedDay.value} 12:00:00`).valueOf() / 1000)
    const created = await createBowelLog({
      kind,
      day: selectedDay.value,
      loggedAt,
      bristol: kind === 'stool' ? 4 : undefined,
      stoolColor: kind === 'stool' ? 'brown' : undefined,
      feeling: kind === 'stool' ? 'smooth' : undefined,
      urineColor: kind === 'urine' ? 'pale_yellow' : undefined,
      urineVolume: kind === 'urine' ? 'normal' : undefined,
      durationSec: kind === 'stool' && timerSec.value > 0 ? timerSec.value : undefined,
    })
    logs.value.unshift(created)
    if (kind === 'stool' && timerSec.value > 0)
      resetTimer()
    toast(kind === 'stool' ? '已记一次大便（4型正常）' : '已记一次小便（淡黄适中）', 'success')
  }
  catch (e: any) {
    toast(e?.message || '打卡失败')
  }
  finally {
    quickSaving.value = null
  }
}

function openDetailed(kind: BowelKind) {
  modalKind.value = kind
  modalOpen.value = true
}

function removeLog(log: BowelLog) {
  uni.showModal({
    title: '删除记录',
    content: '确定删除这条记录（含关联照片）吗？',
    confirmText: '删除',
    confirmColor: '#ef4444',
    success: async (res) => {
      if (!res.confirm)
        return
      await deleteBowelLog(log.id)
      logs.value = logs.value.filter(l => l.id !== log.id)
      toast('已删除', 'success')
    },
  })
}

async function previewPhoto(att: BowelAttachment) {
  try {
    let url = previewUrlCache[att.key]
    if (!url) {
      loadingImgKey.value = att.key
      url = await fetchBowelImageObjectUrl(att.key, att.mime)
      previewUrlCache[att.key] = url
    }
    uni.previewImage({ urls: [url], current: url })
  }
  catch (e: any) {
    toast(e?.message || '图片加载失败')
  }
  finally {
    loadingImgKey.value = null
  }
}

function copyMedicalSummary() {
  const recent = logs.value.filter(l => dayjs().diff(dayjs(l.day), 'day') <= 14)
  const stools = recent.filter(l => l.kind === 'stool')
  const urines = recent.filter(l => l.kind === 'urine')
  const lines = [
    `【近 14 日大小便健康摘要】(${dayjs().format('YYYY-MM-DD')})`,
    `- 大便共 ${stools.length} 次（干硬1-2型 ${bristolStats.value.dryPct}% / 理想3-4型 ${bristolStats.value.idealPct}% / 偏稀5-7型 ${bristolStats.value.softPct}%）`,
    `- 小便共 ${urines.length} 次`,
    `- 最近大便：${latestStool.value ? `${dayjs(latestStool.value.loggedAt * 1000).format('MM-DD HH:mm')}（${BRISTOL_SHORT[latestStool.value.bristol || 4]}）` : '无'}`,
  ]
  copyText(lines.join('\n'))
}
</script>

<template>
  <view class="mx-auto max-w-920px px-3 pb-10 pt-3 sm:px-5">
    <!-- 顶部状态看板 -->
    <view class="bowel-hero relative overflow-hidden rounded-20px p-4 text-white shadow-sm sm:p-5">
      <view class="flex items-start justify-between gap-3">
        <view class="min-w-0 flex-1">
          <view class="flex flex-wrap items-center gap-2">
            <text class="rounded-full bg-white/20 px-2.5 py-0.5 text-11px font-500">
              肠胃与水合状态
            </text>
            <text
              v-if="sinceLastStool.overdue"
              class="rounded-full bg-amber-300/30 px-2 py-0.5 text-11px text-amber-100 font-600"
            >
              超48h未排便 · 记得多喝水
            </text>
          </view>
          <view class="mt-2 flex items-baseline gap-2">
            <text class="text-12px text-white/80">距上次大便：</text>
            <text class="text-22px font-700">{{ sinceLastStool.text }}</text>
          </view>
          <view class="mt-2 flex flex-wrap items-center gap-3 text-12px text-white/90">
            <text>今日大便 <text class="font-700">{{ dayStoolCount }}</text> 次</text>
            <text>·</text>
            <text>今日小便 <text class="font-700">{{ dayUrineCount }}</text> 次</text>
            <text v-if="latestUrine?.urineColor" class="opacity-85">
              · 最近尿色：{{ URINE_COLOR_LABEL[latestUrine.urineColor] || '淡黄' }}
            </text>
          </view>
        </view>

        <view
          class="flex shrink-0 cursor-pointer items-center gap-1 rounded-full bg-white/20 px-2.5 py-1 text-11px backdrop-blur-sm active:opacity-80"
          @click="privacyMask = !privacyMask"
        >
          <view :class="privacyMask ? 'i-carbon-view-off' : 'i-carbon-view'" class="text-14px" />
          <text>{{ privacyMask ? '隐私保护中' : '详情可见' }}</text>
        </view>
      </view>
    </view>

    <!-- 1秒极速打卡双按钮 + 如厕计时器 -->
    <view class="mt-3 grid grid-cols-2 gap-2.5">
      <view
        class="flex cursor-pointer items-center justify-between border border-amber-500/30 rounded-16px bg-amber-500/10 p-3.5 transition active:scale-97"
        @click="quickLog('stool')"
      >
        <view>
          <view class="text-15px text-amber-700 font-700 dark:text-amber-300">
            刚拉了
          </view>
          <view class="mt-0.5 text-11px text-amber-600/80 dark:text-amber-400/80">
            1秒记 4型正常
          </view>
        </view>
        <view class="h-36px w-36px flex items-center justify-center rounded-full bg-amber-500 text-white shadow-sm">
          <view class="i-carbon-checkmark text-18px" />
        </view>
      </view>

      <view
        class="flex cursor-pointer items-center justify-between border border-sky-500/30 rounded-16px bg-sky-500/10 p-3.5 transition active:scale-97"
        @click="quickLog('urine')"
      >
        <view>
          <view class="text-15px text-sky-700 font-700 dark:text-sky-300">
            刚尿了
          </view>
          <view class="mt-0.5 text-11px text-sky-600/80 dark:text-sky-400/80">
            1秒记 淡黄适中
          </view>
        </view>
        <view class="h-36px w-36px flex items-center justify-center rounded-full bg-sky-500 text-white shadow-sm">
          <view class="i-carbon-rain-drop text-18px" />
        </view>
      </view>
    </view>

    <!-- 详细记录（含拍照） + 如厕计时器 -->
    <view class="mt-2.5 flex flex-wrap items-center justify-between gap-2 border border-[var(--ot-border)] rounded-14px bg-[var(--ot-card)] px-3.5 py-2.5">
      <view class="flex items-center gap-2">
        <view class="i-carbon-timer text-16px text-muted" />
        <text class="ot-mono text-13px text-main font-600">{{ timerDisplay }}</text>
        <text v-if="timerSec >= 300" class="text-11px text-rose-500 font-500">已超5分钟</text>
        <view
          class="cursor-pointer rounded-6px bg-[var(--ot-fill)] px-2 py-0.5 text-11px text-sub"
          @click="toggleTimer"
        >
          {{ timerRunning ? '暂停' : (timerSec > 0 ? '继续' : '蹲厕计时') }}
        </view>
        <view
          v-if="timerSec > 0"
          class="cursor-pointer text-11px text-muted hover:text-main"
          @click="resetTimer"
        >
          重置
        </view>
      </view>

      <view class="flex items-center gap-1.5">
        <wd-button size="small" plain @click="openDetailed('stool')">
          拍照 / 记大便
        </wd-button>
        <wd-button size="small" plain @click="openDetailed('urine')">
          记小便
        </wd-button>
      </view>
    </view>

    <!-- Tab 栏 -->
    <view class="mt-3 flex flex-wrap items-center justify-between gap-2">
      <view class="inline-flex rounded-12px bg-[var(--ot-fill)] p-1">
        <view
          v-for="t in ([
            { id: 'today', label: '当日记录' },
            { id: 'stats', label: '趋势统计' },
            { id: 'history', label: `全部流水 (${logs.length})` },
          ] as const)"
          :key="t.id"
          class="cursor-pointer rounded-9px px-3 py-1.5 text-12px transition"
          :class="activeTab === t.id ? 'bg-[var(--ot-card)] text-main font-600 shadow-sm' : 'text-sub'"
          @click="activeTab = t.id"
        >
          {{ t.label }}
        </view>
      </view>

      <view class="inline-flex items-center gap-1 rounded-10px bg-[var(--ot-fill)] p-1">
        <view
          v-for="dc in DAY_CHOICES"
          :key="dc.day"
          class="cursor-pointer rounded-7px px-2.5 py-1 text-11px transition"
          :class="selectedDay === dc.day ? 'bg-[var(--ot-card)] text-[var(--wot-color-theme)] font-600 shadow-sm' : 'text-muted'"
          @click="selectedDay = dc.day"
        >
          {{ dc.label }}
        </view>
      </view>
    </view>

    <view v-if="loading" class="mt-6 rounded-16px bg-[var(--ot-card)] py-10 text-center text-13px text-muted">
      加载记录中…
    </view>

    <!-- TAB 1: 当日记录 -->
    <view v-else-if="activeTab === 'today'" class="mt-3 space-y-2">
      <view v-if="!dayLogs.length" class="rounded-16px bg-[var(--ot-card)] py-10 text-center text-13px text-muted">
        {{ selectedDay }} 暂无记录，点击上方「刚拉了 / 刚尿了」即可 1 秒打卡
      </view>
      <view
        v-for="log in dayLogs"
        :key="log.id"
        class="border border-[var(--ot-border)] rounded-14px bg-[var(--ot-card)] p-3.5 shadow-sm"
      >
        <view class="flex items-center justify-between gap-2">
          <view class="flex items-center gap-2">
            <text
              class="rounded-6px px-2 py-0.5 text-11px font-600"
              :class="log.kind === 'stool' ? 'bg-amber-500/15 text-amber-600' : 'bg-sky-500/15 text-sky-600'"
            >
              {{ log.kind === 'stool' ? '大便' : '小便' }}
            </text>
            <text class="ot-mono text-12px text-main font-600">
              {{ dayjs(log.loggedAt * 1000).format('HH:mm') }}
            </text>
            <text class="text-12px text-sub" :class="{ 'blur-[3px] select-none': privacyMask }">
              {{ log.kind === 'stool'
                ? `${BRISTOL_SHORT[log.bristol || 4]} · ${STOOL_FEELING_LABEL[log.feeling || 'smooth'] || ''}`
                : `${URINE_COLOR_LABEL[log.urineColor || 'pale_yellow'] || '淡黄'}` }}
            </text>
          </view>
          <view class="i-carbon-trash-can cursor-pointer p-1 text-14px text-muted hover:text-rose-500" @click="removeLog(log)" />
        </view>

        <view v-if="log.symptoms.length || log.note" class="mt-1.5 text-11px text-muted" :class="{ 'blur-[3px]': privacyMask }">
          {{ [...log.symptoms, log.note].filter(Boolean).join(' · ') }}
        </view>

        <view v-if="log.attachments.length" class="mt-2 flex flex-wrap gap-1.5">
          <view
            v-for="(att, idx) in log.attachments"
            :key="att.key"
            class="flex cursor-pointer items-center gap-1 border border-[var(--ot-border)] rounded-8px bg-[var(--ot-fill)] px-2 py-1 text-11px text-sub hover:border-[var(--wot-color-theme)]"
            @click="previewPhoto(att)"
          >
            <view class="i-carbon-image text-13px text-emerald-600" />
            <text>{{ loadingImgKey === att.key ? '解密加载中…' : `实拍图 ${idx + 1} (${formatBytes(att.size)})` }}</text>
          </view>
        </view>
      </view>
    </view>

    <!-- TAB 2: 趋势统计 -->
    <view v-else-if="activeTab === 'stats'" class="mt-3 space-y-3">
      <view class="border border-[var(--ot-border)] rounded-16px bg-[var(--ot-card)] p-4 shadow-sm">
        <view class="flex items-center justify-between">
          <text class="text-13px text-main font-600">近 14 日排便/排尿打卡</text>
          <text class="cursor-pointer text-12px text-[var(--wot-color-theme)]" @click="copyMedicalSummary">
            复制就诊摘要
          </text>
        </view>
        <view class="mt-3 grid grid-cols-7 gap-2 sm:grid-cols-14">
          <view
            v-for="d in last14Days"
            :key="d.day"
            class="flex cursor-pointer flex-col items-center gap-1 rounded-8px bg-[var(--ot-fill)] py-1.5"
            @click="selectedDay = d.day; activeTab = 'today'"
          >
            <text class="text-10px text-muted">{{ d.short }}</text>
            <view class="flex items-center gap-1">
              <view class="h-8px w-8px rounded-full" :class="d.stool > 0 ? 'bg-amber-500' : 'bg-black/10 dark:bg-white/10'" />
              <view class="h-8px w-8px rounded-full" :class="d.urine > 0 ? 'bg-sky-500' : 'bg-black/10 dark:bg-white/10'" />
            </view>
            <text class="text-10px text-sub">{{ d.stool }}/{{ d.urine }}</text>
          </view>
        </view>
      </view>

      <view class="border border-[var(--ot-border)] rounded-16px bg-[var(--ot-card)] p-4 shadow-sm">
        <view class="text-13px text-main font-600">
          布里斯托大便分型分布（近 45 天共 {{ bristolStats.total }} 次）
        </view>
        <view class="mt-3 h-10px flex overflow-hidden rounded-full bg-[var(--ot-fill)]">
          <view class="bg-amber-500" :style="{ width: `${bristolStats.dryPct}%` }" />
          <view class="bg-emerald-500" :style="{ width: `${bristolStats.idealPct}%` }" />
          <view class="bg-rose-500" :style="{ width: `${bristolStats.softPct}%` }" />
        </view>
        <view class="mt-2 flex flex-wrap gap-4 text-11px text-sub">
          <text>● 偏干/便秘(1-2型): {{ bristolStats.dryPct }}%</text>
          <text class="text-emerald-600 font-600">● 理想(3-4型): {{ bristolStats.idealPct }}%</text>
          <text>● 偏软/腹泻(5-7型): {{ bristolStats.softPct }}%</text>
        </view>
      </view>
    </view>

    <!-- TAB 3: 全部流水 -->
    <view v-else class="mt-3 space-y-3">
      <view v-if="!groupedHistory.length" class="rounded-16px bg-[var(--ot-card)] py-10 text-center text-13px text-muted">
        暂无打卡记录
      </view>
      <view v-for="g in groupedHistory" :key="g.day" class="border border-[var(--ot-border)] rounded-16px bg-[var(--ot-card)] p-3.5 shadow-sm">
        <view class="mb-2 border-b border-[var(--ot-border)] pb-1.5 text-13px text-main font-600">
          {{ g.label }}（{{ g.items.length }} 条）
        </view>
        <view class="divide-y divide-[var(--ot-border)]">
          <view v-for="log in g.items" :key="log.id" class="flex items-center justify-between gap-2 py-2">
            <view class="min-w-0 flex-1">
              <view class="flex items-center gap-2">
                <text class="ot-mono text-12px text-main font-600">{{ dayjs(log.loggedAt * 1000).format('HH:mm') }}</text>
                <text :class="log.kind === 'stool' ? 'text-amber-600' : 'text-sky-600'" class="text-12px font-600">
                  {{ log.kind === 'stool' ? '大便' : '小便' }}
                </text>
                <text class="truncate text-11px text-sub" :class="{ 'blur-[3px]': privacyMask }">
                  {{ log.kind === 'stool' ? BRISTOL_SHORT[log.bristol || 4] : URINE_COLOR_LABEL[log.urineColor || 'pale_yellow'] }}
                </text>
              </view>
              <view v-if="log.attachments.length" class="mt-1 flex flex-wrap gap-1">
                <view
                  v-for="(att, idx) in log.attachments"
                  :key="att.key"
                  class="cursor-pointer rounded-6px bg-[var(--ot-fill)] px-2 py-0.5 text-10px text-emerald-600"
                  @click="previewPhoto(att)"
                >
                  实拍图 {{ idx + 1 }} ({{ formatBytes(att.size) }})
                </view>
              </view>
            </view>
            <view class="cursor-pointer text-11px text-muted hover:text-rose-500" @click="removeLog(log)">
              删除
            </view>
          </view>
        </view>
      </view>
    </view>

    <BowelLogModal
      v-model="modalOpen"
      :init-kind="modalKind"
      :init-day="selectedDay"
      :init-duration-sec="timerSec"
      @saved="load"
    />
  </view>
</template>

<style lang="scss" scoped>
.bowel-hero {
  background: linear-gradient(135deg, #0d9488 0%, #0284c7 60%, #4f46e5 100%);
}
</style>
