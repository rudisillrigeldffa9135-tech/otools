<script lang="ts" setup>
import type { ISubRecord, ISubscription } from '@/api/subscription'
import type { PerkItem } from '../calc'
import { confirmDelete, copyText } from '@/utils/common'
import { today as localToday } from '../../datecalc/date'
import {
  analyzePriceHistory,
  coverageDays,
  formatCents,
  formatCycleLabel,
  itemDailyCnyCents,
  summarizeDue,
  toCnyCents,
} from '../calc'
import { getCardColor, getScenePreset } from '../presets'

const props = defineProps<{
  sub: ISubscription
  records: ISubRecord[]
  usdRates?: Record<string, number>
}>()

const emit = defineEmits<{
  editSub: [sub: ISubscription]
  deleteSub: [sub: ISubscription]
  toggleStatus: [sub: ISubscription, status: ISubscription['status']]
  togglePin: [sub: ISubscription]
  openRenew: [sub: ISubscription]
  openBackfill: [sub: ISubscription]
  openEditRecord: [sub: ISubscription, rec: ISubRecord]
  deleteRecord: [rec: ISubRecord]
  confirmRebate: [rec: ISubRecord]
  updatePerkCount: [rec: ISubRecord, perkId: string, nextUsed: number]
  openQuoteSandbox: [sub: ISubscription]
}>()

const chartMetric = ref<'net' | 'gross'>('net')

const todayYmd = computed(() => localToday())
const dueInfo = computed(() => summarizeDue(props.sub, todayYmd.value))
const scene = computed(() => getScenePreset(props.sub.preset))
const cardColor = computed(() => getCardColor(props.sub.color || scene.value.color))

const dailyCny = computed(() => Math.round(itemDailyCnyCents(props.sub, props.usdRates)))
const expectedNetCny = computed(() => toCnyCents(props.sub.expectedNetCents, props.sub.currency, props.usdRates))

const history = computed(() => analyzePriceHistory(props.records, props.sub.cycleUnit))
const descRecords = computed(() =>
  [...props.records].sort((a, b) => b.periodStart.localeCompare(a.periodStart) || b.id - a.id),
)

const latestRecord = computed(() => descRecords.value[0] || null)
const pendingRebateRecords = computed(() => descRecords.value.filter(r => r.rebatePending && r.rebateCents > 0))

const activePerksRecord = computed(() => {
  const r = latestRecord.value
  return r && r.perks && r.perks.length > 0 ? r : null
})

function stepPerk(rec: ISubRecord, pk: PerkItem, delta: number) {
  const next = Math.max(0, Math.min(pk.totalCount, pk.usedCount + delta))
  if (next === pk.usedCount)
    return
  emit('updatePerkCount', rec, pk.id, next)
}

function openCancelGuide(urlOrText: string) {
  if (/^https?:\/\//i.test(urlOrText)) {
    // #ifdef H5
    window.open(urlOrText, '_blank', 'noopener,noreferrer')
    // #endif
    // #ifndef H5
    copyText(urlOrText)
    // #endif
  }
  else {
    copyText(urlOrText)
  }
}

function callOrCopyPhone(phone: string) {
  // #ifndef H5
  uni.makePhoneCall({
    phoneNumber: phone,
    fail: () => copyText(phone),
  })
  // #endif
  // #ifdef H5
  copyText(phone)
  // #endif
}

function jumpWhereis() {
  uni.navigateTo({ url: '/pages-tools/whereis/index' })
}

function onDeleteSub() {
  confirmDelete('删除项目', `确定删除「${props.sub.title}」及其全部 ${props.records.length} 条历史续费台账吗？`, () => {
    emit('deleteSub', props.sub)
  })
}

function onDeleteRecord(rec: ISubRecord) {
  confirmDelete('删除账期记录', `确定删除 ${rec.periodStart} ~ ${rec.periodEnd} 的历史记录？`, () => {
    emit('deleteRecord', rec)
  })
}
</script>

<template>
  <view class="flex flex-col gap-3">
    <!-- 顶部项目名片卡 -->
    <view class="ot-sd-card">
      <view class="flex items-start gap-3">
        <view class="ot-sd-icon" :style="{ background: cardColor.gradient }">
          {{ sub.emoji || scene.defaultEmoji }}
        </view>
        <view class="min-w-0 flex-1">
          <view class="flex flex-wrap items-center gap-1.5">
            <text class="text-17px text-main font-700">{{ sub.title }}</text>
            <text v-if="sub.status === 'trial'" class="ot-sd-badge is-trial">免费试用</text>
            <text v-else-if="sub.status === 'paused'" class="ot-sd-badge is-muted">已暂停</text>
            <text v-else-if="sub.status === 'archived'" class="ot-sd-badge is-muted">已归档</text>
            <text v-if="sub.isPromo" class="ot-sd-badge is-promo">首期特惠</text>
          </view>
          <view class="mt-1 flex flex-wrap items-center gap-x-2.5 gap-y-1 text-12px text-muted">
            <text v-if="sub.vendor">{{ sub.vendor }}</text>
            <text>{{ scene.shortName }} · {{ formatCycleLabel(sub.cycleUnit, sub.cycleCount) }}</text>
            <text v-if="sub.subjectTag" class="rounded bg-fill px-1.5 py-0.5 text-11px text-sub">{{ sub.subjectTag }}</text>
          </view>
        </view>
        <view
          class="cursor-pointer p-1 text-18px"
          :class="sub.pinned ? 'i-carbon-pin-filled text-primary' : 'i-carbon-pin text-muted'"
          title="置顶"
          @click="emit('togglePin', sub)"
        />
      </view>

      <!-- 金额与倒计时双栏 -->
      <view class="grid grid-cols-2 mt-3 gap-2.5 rounded-12px bg-fill p-3">
        <view>
          <text class="block text-11px text-muted">当期预计净成本</text>
          <text class="ot-mono mt-0.5 block text-20px text-main font-700">{{ formatCents(sub.expectedNetCents, sub.currency) }}</text>
          <text class="ot-mono block text-11px text-muted">
            {{ sub.currency !== 'CNY' ? `≈ ${formatCents(expectedNetCny)} · ` : '' }}日均 {{ formatCents(dailyCny, 'CNY', true) }}/天
          </text>
        </view>
        <view class="text-right">
          <text class="block text-11px text-muted">下次续费 / 终保日</text>
          <text
            class="mt-0.5 block text-16px font-700"
            :class="dueInfo.state === 'overdue' || dueInfo.state === 'today' ? 'text-red-500' : dueInfo.state === 'window' ? 'text-amber-500' : 'text-primary'"
          >
            {{ dueInfo.label }}
          </text>
          <text class="ot-mono block text-11px text-muted">{{ sub.nextDueDate }}</text>
        </view>
      </view>

      <!-- 刺客涨价预警条 -->
      <view
        v-if="sub.isPromo && sub.regularPriceCents > sub.expectedNetCents && sub.status !== 'archived'"
        class="mt-2.5 flex items-center gap-2 rounded-10px bg-red-500/10 px-3 py-2 text-12px text-red-600 dark:text-red-400"
      >
        <view class="i-carbon-warning-alt shrink-0 text-15px" />
        <text class="flex-1">首期特惠预警：下期恢复原价 <text class="ot-mono font-700">{{ formatCents(sub.regularPriceCents, sub.currency) }}</text>（涨幅 +{{ Math.round((sub.regularPriceCents - sub.expectedNetCents) / Math.max(1, sub.expectedNetCents) * 100) }}%），请留意迁移或退订！</text>
      </view>

      <!-- 快捷操作区 -->
      <view class="mt-3 flex flex-wrap items-center gap-2">
        <wd-button
          v-if="sub.status !== 'archived'"
          size="small"
          type="primary"
          @click="emit('openRenew', sub)"
        >
          {{ sub.preset === 'car_ins' ? '确认本期续保' : '确认续期记账' }}
        </wd-button>
        <wd-button
          v-if="sub.preset === 'car_ins' || sub.pricingMode === 'variable'"
          size="small"
          plain
          @click="emit('openQuoteSandbox', sub)"
        >
          比价沙盒{{ sub.quotes?.length ? ` (${sub.quotes.length})` : '' }}
        </wd-button>
        <wd-button size="small" plain @click="emit('editSub', sub)">
          编辑
        </wd-button>
        <wd-button
          v-if="sub.status === 'active' || sub.status === 'trial'"
          size="small"
          plain
          @click="emit('toggleStatus', sub, 'archived')"
        >
          归档停订
        </wd-button>
        <wd-button
          v-else
          size="small"
          plain
          @click="emit('toggleStatus', sub, 'active')"
        >
          重新启用
        </wd-button>
        <view class="i-carbon-trash-can ml-auto cursor-pointer p-1.5 text-16px text-muted hover:text-red-500" @click="onDeleteSub" />
      </view>

      <!-- 辅助快捷胶囊（报案电话 / 退订指引 / 归属查询联动） -->
      <view v-if="sub.insurerPhone || sub.cancelUrl || sub.whereisAssetId || sub.paymentMethod || sub.note" class="mt-3 flex flex-col gap-1.5 border-t border-line pt-2.5 text-12px">
        <view class="flex flex-wrap gap-2">
          <view v-if="sub.insurerPhone" class="ot-sd-link" @click="callOrCopyPhone(sub.insurerPhone)">
            <view class="i-carbon-phone text-13px" />
            <text class="ot-mono">客服/报案 {{ sub.insurerPhone }}</text>
          </view>
          <view v-if="sub.cancelUrl" class="ot-sd-link" @click="openCancelGuide(sub.cancelUrl)">
            <view class="i-carbon-launch text-13px" />
            <text class="max-w-48 truncate">退订/管理入口</text>
          </view>
          <view v-if="sub.whereisAssetId" class="ot-sd-link" @click="jumpWhereis">
            <view class="i-carbon-query text-13px" />
            <text>查看账号归属</text>
          </view>
          <text v-if="sub.paymentMethod" class="py-0.5 text-muted">扣款：{{ sub.paymentMethod }}</text>
        </view>
        <text v-if="sub.note" class="text-muted leading-relaxed">备注：{{ sub.note }}</text>
      </view>
    </view>

    <!-- 待到账返现一键核销卡 -->
    <view
      v-for="pr in pendingRebateRecords"
      :key="`rebate-${pr.id}`"
      class="flex items-center justify-between gap-2 rounded-12px bg-emerald-500/12 px-3.5 py-2.5"
    >
      <view class="min-w-0">
        <text class="block text-13px text-emerald-800 font-600 dark:text-emerald-300">
          💰 返现待到账：{{ formatCents(pr.rebateCents, pr.currency) }}
        </text>
        <text class="block text-11px text-muted">{{ pr.periodStart }} 账期（{{ pr.vendor || sub.vendor || '当前渠道' }}）</text>
      </view>
      <wd-button size="small" type="success" @click="emit('confirmRebate', pr)">
        确认已到账
      </wd-button>
    </view>

    <!-- 保单附赠软权益核销打卡面板 -->
    <view v-if="activePerksRecord" class="ot-sd-card">
      <view class="mb-2 flex items-center justify-between">
        <text class="text-14px text-main font-600">附赠权益核销打卡</text>
        <text class="ot-mono text-11px text-muted">有效期至 {{ activePerksRecord.periodEnd }}</text>
      </view>
      <view class="flex flex-col gap-2">
        <view
          v-for="pk in activePerksRecord.perks"
          :key="pk.id"
          class="flex items-center justify-between gap-2 rounded-10px bg-fill px-3 py-2"
        >
          <view class="min-w-0 flex-1">
            <view class="flex items-center justify-between text-13px">
              <text class="truncate font-500" :class="pk.usedCount >= pk.totalCount ? 'line-through text-muted' : 'text-main'">{{ pk.label }}</text>
              <text class="ot-mono ml-2 text-12px text-muted">已用 {{ pk.usedCount }} / {{ pk.totalCount }}</text>
            </view>
            <view class="mt-1.5 h-1.5 overflow-hidden rounded-full bg-line">
              <view
                class="h-full rounded-full transition-all"
                :class="pk.usedCount >= pk.totalCount ? 'bg-emerald-500' : 'bg-primary'"
                :style="{ width: `${Math.round(pk.usedCount / Math.max(1, pk.totalCount) * 100)}%` }"
              />
            </view>
          </view>
          <view class="flex shrink-0 items-center gap-1">
            <view
              class="h-7 w-7 center cursor-pointer border border-line rounded-7px bg-card text-14px"
              @click="stepPerk(activePerksRecord, pk, -1)"
            >
              -
            </view>
            <view
              class="h-7 center cursor-pointer rounded-7px bg-primary px-2 text-12px text-white font-600"
              :class="{ 'opacity-40': pk.usedCount >= pk.totalCount }"
              @click="stepPerk(activePerksRecord, pk, 1)"
            >
              +1 核销
            </view>
          </view>
        </view>
      </view>
    </view>

    <!-- 历年/历期价格波动趋势看板 -->
    <view class="ot-sd-card">
      <view class="flex flex-wrap items-center justify-between gap-2">
        <text class="text-14px text-main font-600">历期价格波动与累计投入</text>
        <view class="flex items-center gap-1.5 text-12px">
          <text
            class="cursor-pointer rounded px-2 py-0.5"
            :class="chartMetric === 'net' ? 'bg-fill text-primary font-600' : 'text-muted'"
            @click="chartMetric = 'net'"
          >
            实际净支出
          </text>
          <text
            class="cursor-pointer rounded px-2 py-0.5"
            :class="chartMetric === 'gross' ? 'bg-fill text-primary font-600' : 'text-muted'"
            @click="chartMetric = 'gross'"
          >
            账面原价
          </text>
        </view>
      </view>

      <view v-if="history.count === 0" class="py-6 text-center text-12px text-muted">
        暂无历史账单记录，点击下方「补录往期账单」即可生成多年价格波动曲线
      </view>

      <template v-else>
        <!-- 四宫格核心波动指标 -->
        <view class="grid grid-cols-2 mt-3 gap-2 sm:grid-cols-4">
          <view class="rounded-10px bg-fill p-2.5">
            <text class="block text-11px text-muted">最新涨跌 (YoY)</text>
            <text
              v-if="history.latestDeltaNetCents !== null"
              class="ot-mono mt-0.5 block text-14px font-700"
              :class="history.latestDeltaNetCents <= 0 ? 'text-emerald-600' : 'text-orange-500'"
            >
              {{ history.latestDeltaNetCents <= 0 ? '↓' : '↑' }}{{ formatCents(Math.abs(history.latestDeltaNetCents), sub.currency) }}
            </text>
            <text v-else class="mt-0.5 block text-13px text-muted">首期基准</text>
            <text v-if="history.latestDeltaNetPct !== null" class="ot-mono block text-10px text-muted">
              {{ history.latestDeltaNetPct > 0 ? `+${history.latestDeltaNetPct}%` : `${history.latestDeltaNetPct}%` }}
            </text>
          </view>

          <view class="rounded-10px bg-fill p-2.5">
            <text class="block text-11px text-muted">史低净价底牌</text>
            <text class="ot-mono mt-0.5 block text-14px text-emerald-600 font-700">
              {{ history.lowestPoint ? formatCents(history.lowestPoint.netCents, sub.currency) : '—' }}
            </text>
            <text v-if="history.lowestPoint" class="block truncate text-10px text-muted">
              {{ history.lowestPoint.periodLabel }} {{ history.lowestPoint.vendorShort }}
            </text>
          </view>

          <view class="rounded-10px bg-fill p-2.5">
            <text class="block text-11px text-muted">累计净总投入</text>
            <text class="ot-mono mt-0.5 block text-14px text-main font-700">
              {{ formatCents(history.lifetimeNetCents, sub.currency) }}
            </text>
            <text class="block text-10px text-muted">共 {{ history.count }} 期 · {{ history.lifetimeDays }} 天</text>
          </view>

          <view class="rounded-10px bg-fill p-2.5">
            <text class="block text-11px text-muted">累计返点/优惠省下</text>
            <text class="ot-mono mt-0.5 block text-14px text-amber-600 font-700">
              {{ formatCents(history.lifetimeSavedCents, sub.currency) }}
            </text>
            <text class="block text-10px text-muted">账面减净支出差额</text>
          </view>
        </view>

        <!-- 纯 CSS 双层对比柱状图（外层浅色为账面原价，内层实心为实际净支出，零 SVG 完美兼容小程序） -->
        <view class="ot-fluc-chart">
          <view v-for="pt in history.points" :key="pt.record.id" class="ot-fluc-col">
            <!-- 顶部金额与环比胶囊 -->
            <view class="mb-1 flex flex-col items-center">
              <text
                v-if="pt.deltaNetPct !== null && chartMetric === 'net'"
                class="ot-mono rounded px-1 text-9px font-600"
                :class="pt.deltaNetPct <= 0 ? 'bg-emerald-500/12 text-emerald-600' : 'bg-orange-500/12 text-orange-500'"
              >
                {{ pt.deltaNetPct > 0 ? `+${pt.deltaNetPct}%` : `${pt.deltaNetPct}%` }}
              </text>
              <text class="ot-mono text-10px text-main font-600">
                {{ Math.round((chartMetric === 'net' ? pt.netCents : pt.grossCents) / 100) }}
              </text>
            </view>

            <!-- 柱体：展示账面高度背景 + 净支出高度实心 -->
            <view class="ot-fluc-bar-wrap">
              <view
                v-if="chartMetric === 'net' && pt.grossCents > pt.netCents"
                class="ot-fluc-bar-gross"
                :style="{ height: `${Math.max(8, Math.round(pt.grossCents / history.maxGrossOrNetCents * 100))}%` }"
              />
              <view
                class="ot-fluc-bar-net"
                :class="{ 'is-lowest': history.lowestPoint?.record.id === pt.record.id && history.count > 1 }"
                :style="{
                  height: `${Math.max(6, Math.round((chartMetric === 'net' ? pt.netCents : pt.grossCents) / history.maxGrossOrNetCents * 100))}%`,
                }"
              />
            </view>

            <!-- 底部账期与保司简称 -->
            <view class="ot-fluc-x">
              <text class="ot-mono block text-10px text-sub font-500">{{ pt.periodLabel }}</text>
              <text v-if="pt.vendorShort" class="block max-w-12 truncate text-9px text-muted">{{ pt.vendorShort }}</text>
            </view>
          </view>
        </view>
        <view v-if="chartMetric === 'net'" class="mt-6 flex items-center justify-center gap-4 text-11px text-muted">
          <view class="flex items-center gap-1">
            <view class="h-2.5 w-2.5 rounded-sm bg-primary" />
            <text>实际净支出</text>
          </view>
          <view class="flex items-center gap-1">
            <view class="h-2.5 w-2.5 rounded-sm bg-primary/20" />
            <text>优惠/返现抵扣空间</text>
          </view>
          <view v-if="history.count > 1" class="flex items-center gap-1">
            <view class="h-2.5 w-2.5 rounded-sm bg-emerald-500" />
            <text>历史最低价</text>
          </view>
        </view>
      </template>
    </view>

    <!-- 历期履约台账明细时间轴 -->
    <view class="ot-sd-card">
      <view class="mb-2.5 flex items-center justify-between">
        <text class="text-14px text-main font-600">历期续费台账（{{ descRecords.length }}）</text>
        <view class="flex cursor-pointer items-center gap-1 text-12px text-primary font-500" @click="emit('openBackfill', sub)">
          <view class="i-carbon-add" />
          <text>补录往期账单</text>
        </view>
      </view>

      <view v-if="!descRecords.length" class="py-4 text-center text-12px text-muted">
        还没有已入账的续费记录
      </view>

      <view v-else class="flex flex-col gap-2.5">
        <view v-for="rec in descRecords" :key="rec.id" class="rounded-10px bg-fill p-3">
          <view class="flex items-start justify-between gap-2">
            <view class="min-w-0">
              <view class="flex flex-wrap items-center gap-1.5">
                <text class="ot-mono text-13px text-main font-600">{{ rec.periodStart }} ~ {{ rec.periodEnd }}</text>
                <text v-if="rec.vendor" class="rounded bg-card px-1.5 py-0.5 text-11px text-sub">{{ rec.vendor }}</text>
                <text v-if="rec.rebatePending" class="rounded bg-amber-500/15 px-1.5 py-0.5 text-10px text-amber-600 font-600">返现待到账</text>
              </view>
              <text class="ot-mono mt-0.5 block text-11px text-muted">
                付款日 {{ rec.paidDate }} · 覆盖 {{ coverageDays(rec.periodStart, rec.periodEnd) }} 天
              </text>
            </view>
            <view class="shrink-0 text-right">
              <text class="ot-mono block text-15px text-main font-700">{{ formatCents(rec.netCents, rec.currency) }}</text>
              <text v-if="rec.grossCents > rec.netCents" class="ot-mono block text-11px text-emerald-600">
                原价 {{ formatCents(rec.grossCents, rec.currency) }} (省 {{ formatCents(rec.grossCents - rec.netCents, rec.currency) }})
              </text>
            </view>
          </view>

          <!-- 车险分项与 NCD 归因标签 -->
          <view v-if="rec.breakdown?.length || rec.meta?.ncdFactor || rec.meta?.claimCount !== undefined || rec.meta?.termCurrent" class="mt-2 flex flex-wrap gap-1.5 text-11px">
            <text
              v-for="(bd, bi) in rec.breakdown"
              :key="bi"
              class="ot-mono rounded bg-card px-1.5 py-0.5 text-muted"
            >
              {{ bd.label }} {{ formatCents(bd.amountCents, rec.currency) }}
            </text>
            <text v-if="rec.meta?.claimCount !== undefined" class="rounded bg-card px-1.5 py-0.5 text-sub">
              上年出险 {{ rec.meta.claimCount }} 次
            </text>
            <text v-if="rec.meta?.ncdFactor" class="ot-mono rounded bg-card px-1.5 py-0.5 text-primary">
              NCD {{ rec.meta.ncdFactor }}
            </text>
            <text v-if="rec.meta?.termCurrent && rec.meta?.termTotal" class="ot-mono rounded bg-card px-1.5 py-0.5 text-primary">
              缴费第 {{ rec.meta.termCurrent }}/{{ rec.meta.termTotal }} 期
            </text>
            <text v-if="rec.meta?.policyNo" class="ot-mono rounded bg-card px-1.5 py-0.5 text-muted" @click="copyText(rec.meta.policyNo)">
              单号 {{ rec.meta.policyNo }}
            </text>
          </view>

          <text v-if="rec.note" class="mt-1.5 block text-12px text-sub">{{ rec.note }}</text>

          <view class="mt-2 flex items-center justify-end gap-3 border-t border-line pt-1.5 text-12px">
            <text v-if="rec.rebatePending" class="cursor-pointer text-emerald-600 font-500" @click="emit('confirmRebate', rec)">确认返现到账</text>
            <text class="cursor-pointer text-muted hover:text-main" @click="emit('openEditRecord', sub, rec)">修改</text>
            <text class="cursor-pointer text-muted hover:text-red-500" @click="onDeleteRecord(rec)">删除</text>
          </view>
        </view>
      </view>
    </view>
  </view>
</template>

<style lang="scss" scoped>
.ot-sd-card {
  padding: 16px;
  border-radius: 14px;
  background: var(--ot-card);
  border: 1px solid var(--ot-border);
}

.ot-sd-icon {
  display: flex;
  flex-shrink: 0;
  align-items: center;
  justify-content: center;
  width: 44px;
  height: 44px;
  border-radius: 12px;
  font-size: 22px;
  color: #fff;
}

.ot-sd-badge {
  padding: 1px 7px;
  border-radius: 999px;
  font-size: 10px;
  font-weight: 600;

  &.is-trial {
    color: #7c3aed;
    background: rgba(124, 58, 237, 0.12);
  }

  &.is-promo {
    color: #ea580c;
    background: rgba(234, 88, 12, 0.13);
  }

  &.is-muted {
    color: var(--ot-text-3);
    background: var(--ot-fill);
  }
}

.ot-sd-link {
  display: inline-flex;
  align-items: center;
  gap: 4px;
  padding: 2px 8px;
  border-radius: 6px;
  color: var(--wot-color-theme);
  background: rgba(79, 110, 247, 0.08);
  cursor: pointer;
}

.ot-fluc-chart {
  display: flex;
  align-items: flex-end;
  gap: 8px;
  height: 156px;
  margin-top: 14px;
  padding: 24px 4px 0;
  border-bottom: 1px solid var(--ot-border);
}

.ot-fluc-col {
  position: relative;
  display: flex;
  flex: 1;
  flex-direction: column;
  justify-content: flex-end;
  align-items: center;
  height: 100%;
  min-width: 0;
}

.ot-fluc-bar-wrap {
  position: relative;
  display: flex;
  align-items: flex-end;
  justify-content: center;
  width: 100%;
  max-width: 36px;
  flex: 1;
}

.ot-fluc-bar-gross {
  position: absolute;
  bottom: 0;
  left: 0;
  right: 0;
  border-radius: 5px 5px 0 0;
  background: rgba(79, 110, 247, 0.2);
}

.ot-fluc-bar-net {
  position: relative;
  z-index: 1;
  width: 100%;
  min-height: 3px;
  border-radius: 5px 5px 0 0;
  background: var(--wot-color-theme);

  &.is-lowest {
    background: #10b981;
  }
}

.ot-fluc-x {
  position: absolute;
  bottom: -30px;
  display: flex;
  flex-direction: column;
  align-items: center;
  line-height: 1.25;
}
</style>
