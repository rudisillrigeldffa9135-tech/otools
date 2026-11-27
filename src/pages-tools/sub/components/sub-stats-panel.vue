<script lang="ts" setup>
import type { DashboardSummary, PresetType } from '../calc'
import { formatCents } from '../calc'

const props = defineProps<{
  summary: DashboardSummary
  activePreset: PresetType | 'all'
  activeSubject: string
}>()

const emit = defineEmits<{
  selectPreset: [preset: PresetType | 'all']
  selectSubject: [subject: string]
  filterPendingConfirm: []
  filterPendingRebate: []
  selectItem: [id: number]
}>()

const viewTab = ref<'amortized' | 'cashflow'>('amortized')
const unitScale = ref<'day' | 'month' | 'year'>('month')
const groupDimension = ref<'preset' | 'subject'>('preset')
const selectedMonthKey = ref<string>('')

const mainMetric = computed(() => {
  if (unitScale.value === 'day') {
    return {
      label: '当前在用 · 日均总负担',
      value: formatCents(props.summary.dailyAmortizedCents, 'CNY', true),
      sub: `月等效 ${formatCents(props.summary.monthlyAmortizedCents)} · 年等效 ${formatCents(props.summary.yearlyAmortizedCents)}`,
    }
  }
  if (unitScale.value === 'year') {
    return {
      label: '当前在用 · 年度等效总成本',
      value: formatCents(props.summary.yearlyAmortizedCents, 'CNY'),
      sub: `日均 ${formatCents(props.summary.dailyAmortizedCents, 'CNY', true)} · 月等效 ${formatCents(props.summary.monthlyAmortizedCents)}`,
    }
  }
  return {
    label: '当前在用 · 月度等效总成本',
    value: formatCents(props.summary.monthlyAmortizedCents, 'CNY'),
    sub: `日均 ${formatCents(props.summary.dailyAmortizedCents, 'CNY', true)} · 年等效 ${formatCents(props.summary.yearlyAmortizedCents)}`,
  }
})

function cycleScale() {
  unitScale.value = unitScale.value === 'month' ? 'year' : unitScale.value === 'year' ? 'day' : 'month'
}

const buckets = computed(() =>
  groupDimension.value === 'preset' ? props.summary.byPreset : props.summary.bySubject,
)

const maxMonthCents = computed(() =>
  Math.max(1, ...props.summary.cashflow12m.map(m => m.totalCnyCents)),
)

const activeMonthBar = computed(() => {
  if (!props.summary.cashflow12m.length)
    return null
  const found = props.summary.cashflow12m.find(m => m.month === selectedMonthKey.value)
  return found || props.summary.cashflow12m.find(m => m.totalCnyCents > 0) || props.summary.cashflow12m[0]
})

function onBucketClick(key: string) {
  if (groupDimension.value === 'preset') {
    const p = key as PresetType
    emit('selectPreset', props.activePreset === p ? 'all' : p)
  }
  else {
    emit('selectSubject', props.activeSubject === key ? '' : key)
  }
}

const BUCKET_COLORS = ['#4f6ef7', '#f97316', '#10b981', '#ec4899', '#8b5cf6', '#14b8a6', '#f59e0b']
</script>

<template>
  <view class="flex flex-col gap-2.5">
    <!-- 顶部待办/待返现提醒横幅 -->
    <view v-if="summary.pendingConfirmCount > 0 || summary.pendingRebateCount > 0" class="flex flex-wrap gap-2">
      <view
        v-if="summary.pendingConfirmCount > 0"
        class="ot-sub-alert is-warn flex-1"
        @click="emit('filterPendingConfirm')"
      >
        <view class="i-carbon-warning-alt shrink-0 text-16px" />
        <text class="min-w-0 flex-1 text-13px font-500">{{ summary.pendingConfirmCount }} 项已到期或进入续保期，待确认本期金额</text>
        <text class="shrink-0 text-12px font-600">去处理 →</text>
      </view>
      <view
        v-if="summary.pendingRebateCount > 0"
        class="ot-sub-alert is-rebate flex-1"
        @click="emit('filterPendingRebate')"
      >
        <view class="i-carbon-money shrink-0 text-16px" />
        <text class="min-w-0 flex-1 text-13px font-500">{{ summary.pendingRebateCount }} 笔返现待确认到账（共 {{ formatCents(summary.pendingRebateCents) }}）</text>
        <text class="shrink-0 text-12px font-600">查看 →</text>
      </view>
    </view>

    <ot-panel>
      <view class="flex flex-wrap items-center justify-between gap-2">
        <ot-segmented
          v-model="viewTab"
          size="small"
          :options="[
            { value: 'amortized', label: '摊销负担 (日均)' },
            { value: 'cashflow', label: '未来 12 月现金流' },
          ]"
        />
        <view class="flex items-center gap-2 text-12px text-muted">
          <text>生效中 {{ summary.activeCount }}</text>
          <text v-if="summary.trialCount">· 试用 {{ summary.trialCount }}</text>
          <text v-if="summary.dueSoonCount" class="text-amber-500 font-500">· 临期 {{ summary.dueSoonCount }}</text>
        </view>
      </view>

      <!-- 视角 A：权责摊销负担 -->
      <template v-if="viewTab === 'amortized'">
        <view class="grid grid-cols-1 mt-3 gap-3 md:grid-cols-12">
          <!-- 主数字卡（点击切换 日/月/年） -->
          <view class="ot-sub-hero md:col-span-5" @click="cycleScale">
            <view class="flex items-center justify-between">
              <text class="text-12px opacity-85">{{ mainMetric.label }}</text>
              <view class="ot-sub-hero__pill">
                切换 日/月/年
              </view>
            </view>
            <text class="ot-mono mt-1.5 block text-26px font-700 leading-tight">{{ mainMetric.value }}</text>
            <text class="mt-1.5 block text-11px opacity-80">{{ mainMetric.sub }}</text>
            <view class="mt-3 flex items-center justify-between border-t border-white/15 pt-2 text-12px">
              <text class="opacity-85">近 30 天预计实付</text>
              <text class="ot-mono font-600">{{ formatCents(summary.next30DaysCashCents) }}</text>
            </view>
          </view>

          <!-- 右侧构成占比条 -->
          <view class="flex flex-col justify-between md:col-span-7">
            <view class="mb-2 flex items-center justify-between">
              <text class="text-12px text-muted">成本构成（点击可筛选下方列表）</text>
              <view class="flex items-center gap-1.5 text-12px">
                <text
                  class="cursor-pointer rounded px-1.5 py-0.5"
                  :class="groupDimension === 'preset' ? 'bg-fill text-main font-600' : 'text-muted'"
                  @click="groupDimension = 'preset'"
                >
                  按场景
                </text>
                <text
                  class="cursor-pointer rounded px-1.5 py-0.5"
                  :class="groupDimension === 'subject' ? 'bg-fill text-main font-600' : 'text-muted'"
                  @click="groupDimension = 'subject'"
                >
                  按归属标的
                </text>
              </view>
            </view>

            <view v-if="!buckets.length" class="py-6 text-center text-13px text-muted">
              暂无生效中的项目
            </view>
            <view v-else class="flex flex-col gap-2">
              <view
                v-for="(b, idx) in buckets.slice(0, 5)"
                :key="b.key"
                class="ot-sub-bucket"
                :class="{
                  'is-selected': (groupDimension === 'preset' && activePreset === b.key) || (groupDimension === 'subject' && activeSubject === b.key),
                }"
                @click="onBucketClick(b.key)"
              >
                <view class="flex items-center justify-between text-12px">
                  <view class="min-w-0 flex items-center gap-1.5">
                    <view class="h-2 w-2 shrink-0 rounded-full" :style="{ background: BUCKET_COLORS[idx % BUCKET_COLORS.length] }" />
                    <text class="truncate text-main font-500">{{ b.label }}</text>
                    <text class="text-11px text-muted">({{ b.count }})</text>
                  </view>
                  <view class="ot-mono shrink-0 text-12px text-main">
                    <text>{{ formatCents(b.dailyCnyCents, 'CNY', true) }}/天</text>
                    <text class="ml-1.5 text-11px text-muted">{{ Math.round(b.ratio * 100) }}%</text>
                  </view>
                </view>
                <view class="ot-sub-bucket__track">
                  <view
                    class="ot-sub-bucket__fill"
                    :style="{
                      width: `${Math.max(3, Math.round(b.ratio * 100))}%`,
                      background: BUCKET_COLORS[idx % BUCKET_COLORS.length],
                    }"
                  />
                </view>
              </view>
            </view>
          </view>
        </view>
      </template>

      <!-- 视角 B：未来 12 个月现金流柱状排期 -->
      <template v-else>
        <view class="mt-3 flex flex-wrap items-baseline justify-between gap-2">
          <view class="text-12px text-muted">
            近 30 天预计掏钱 <text class="ot-mono text-15px text-main font-700">{{ formatCents(summary.next30DaysCashCents) }}</text>
            <text class="ml-2">（含首期特惠到期恢复原价测算）</text>
          </view>
          <text class="text-11px text-muted">点击月份柱查看当月扣费明细</text>
        </view>

        <view class="ot-cf-chart">
          <view
            v-for="m in summary.cashflow12m"
            :key="m.month"
            class="ot-cf-col"
            :class="{ 'is-selected': activeMonthBar?.month === m.month }"
            @click="selectedMonthKey = m.month"
          >
            <text v-if="m.totalCnyCents > 0" class="ot-cf-val ot-mono">{{ Math.round(m.totalCnyCents / 100) }}</text>
            <view
              class="ot-cf-bar"
              :class="{
                'is-spike': m.items.some(i => i.isSpikePromoReset),
                'is-empty': m.totalCnyCents === 0,
              }"
              :style="{ height: m.totalCnyCents > 0 ? `${Math.max(6, Math.round(m.totalCnyCents / maxMonthCents * 100))}%` : '2px' }"
            />
            <text class="ot-cf-x">{{ m.shortLabel }}</text>
          </view>
        </view>

        <!-- 选中月份的扣款清单 -->
        <view v-if="activeMonthBar" class="mt-4 rounded-10px bg-fill p-2.5">
          <view class="flex items-center justify-between text-12px">
            <text class="text-main font-600">{{ activeMonthBar.month }} 预计扣款明细（{{ activeMonthBar.items.length }} 笔）</text>
            <text class="ot-mono text-primary font-700">合计 {{ formatCents(activeMonthBar.totalCnyCents) }}</text>
          </view>
          <view v-if="!activeMonthBar.items.length" class="mt-1.5 text-12px text-muted">
            当月无预计续费支出 🎉
          </view>
          <view v-else class="mt-2 flex flex-col gap-1.5">
            <view
              v-for="(it, i) in activeMonthBar.items"
              :key="`${it.id}-${i}`"
              class="flex cursor-pointer items-center justify-between text-12px"
              @click="emit('selectItem', it.id)"
            >
              <view class="min-w-0 flex items-center gap-1.5">
                <text class="ot-mono text-11px text-muted">{{ it.date.slice(5) }}</text>
                <text class="truncate text-main">{{ it.title }}</text>
                <text v-if="it.isSpikePromoReset" class="rounded bg-red-500/12 px-1 py-0.5 text-10px text-red-500 font-500">恢复原价</text>
              </view>
              <text class="ot-mono shrink-0 text-main font-600">{{ formatCents(it.cnyCents) }}</text>
            </view>
          </view>
        </view>
      </template>
    </ot-panel>
  </view>
</template>

<style lang="scss" scoped>
.ot-sub-alert {
  display: flex;
  align-items: center;
  gap: 8px;
  min-width: 240px;
  padding: 10px 14px;
  border-radius: 12px;
  cursor: pointer;

  &.is-warn {
    color: #b45309;
    background: rgba(245, 158, 11, 0.14);
  }

  &.is-rebate {
    color: #047857;
    background: rgba(16, 185, 129, 0.13);
  }
}

.ot-sub-hero {
  display: flex;
  flex-direction: column;
  justify-content: center;
  padding: 16px;
  border-radius: 12px;
  color: #fff;
  background: linear-gradient(135deg, #4f6ef7, #7c3aed);
  cursor: pointer;
  user-select: none;
}

.ot-sub-hero__pill {
  padding: 2px 8px;
  border-radius: 999px;
  font-size: 10px;
  background: rgba(255, 255, 255, 0.18);
}

.ot-sub-bucket {
  padding: 5px 8px;
  border-radius: 8px;
  cursor: pointer;
  transition: background 0.15s;

  &:hover,
  &.is-selected {
    background: var(--ot-fill);
  }
}

.ot-sub-bucket__track {
  height: 5px;
  margin-top: 4px;
  border-radius: 999px;
  background: var(--ot-border);
  overflow: hidden;
}

.ot-sub-bucket__fill {
  height: 100%;
  border-radius: 999px;
}

.ot-cf-chart {
  display: flex;
  align-items: flex-end;
  gap: 4px;
  height: 136px;
  margin-top: 10px;
  padding: 20px 2px 20px;
  border-bottom: 1px solid var(--ot-border);
}

.ot-cf-col {
  position: relative;
  display: flex;
  flex: 1;
  flex-direction: column;
  justify-content: flex-end;
  align-items: center;
  height: 100%;
  cursor: pointer;

  &.is-selected .ot-cf-x {
    color: var(--wot-color-theme);
    font-weight: 700;
  }
}

.ot-cf-bar {
  width: 68%;
  max-width: 28px;
  min-height: 2px;
  border-radius: 4px 4px 0 0;
  background: var(--wot-color-theme);
  transition: opacity 0.15s;

  &.is-spike {
    background: linear-gradient(180deg, #f97316, #ef4444);
  }

  &.is-empty {
    background: var(--ot-border);
  }
}

.ot-cf-val {
  margin-bottom: 3px;
  font-size: 10px;
  color: var(--ot-text-2);
}

.ot-cf-x {
  position: absolute;
  bottom: -18px;
  font-size: 10px;
  white-space: nowrap;
  color: var(--ot-text-3);
}
</style>
