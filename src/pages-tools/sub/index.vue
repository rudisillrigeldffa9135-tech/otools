<script lang="ts" setup>
import type { IRenewPayload, ISubRecord, ISubRecordInput, ISubscription, ISubscriptionForm } from '@/api/subscription'
import type { PresetType, QuoteDraft } from './calc'
import type { RecordModalMode } from './components/sub-renew-modal.vue'
import { getRates } from '@/api/lookup'
import {
  createSubRecord,
  createSubscription,
  deleteSubRecord,
  deleteSubscription,
  getSubOverview,
  renewSubscription,
  updateSubRecord,
  updateSubscription,
} from '@/api/subscription'
import { copyText, toast } from '@/utils/common'
import { userKey } from '@/utils/user-storage'
import { addMonths, today as localToday } from '../datecalc/date'
import {
  analyzePriceHistory,
  formatCents,
  itemDailyCnyCents,
  summarizeDashboard,
  summarizeDue,
} from './calc'
import SubDetail from './components/sub-detail.vue'
import SubEditor from './components/sub-editor.vue'
import SubQuoteSandbox from './components/sub-quote-sandbox.vue'
import SubRenewModal from './components/sub-renew-modal.vue'
import SubStatsPanel from './components/sub-stats-panel.vue'
import { getCardColor, getScenePreset, PRESET_NAME_MAP, SCENE_PRESETS } from './presets'

definePage({
  style: { navigationBarTitleText: '订阅与续费' },
})

/* ---------------- 响应式断点探测（>= 900px 双栏工作台） ---------------- */

function getWinWidth() {
  // #ifdef H5
  return window.innerWidth
  // #endif
  // #ifndef H5
  try {
    return uni.getWindowInfo().windowWidth
  }
  catch {
    return 375
  }
  // #endif
}

const wide = ref(getWinWidth() >= 900)
// #ifdef H5
function onResize() {
  wide.value = window.innerWidth >= 900
}
onMounted(() => window.addEventListener('resize', onResize))
onUnmounted(() => window.removeEventListener('resize', onResize))
// #endif

/* ---------------- 数据与 SWR 本地缓存 ---------------- */

const CACHE_KEY = 'ot-sub-cache'

const subscriptions = ref<ISubscription[]>([])
const records = ref<ISubRecord[]>([])
const usdRates = ref<Record<string, number> | undefined>(undefined)
const loading = ref(false)
const saving = ref(false)

function readLocalCache() {
  try {
    const raw = uni.getStorageSync(userKey(CACHE_KEY))
    if (raw) {
      const parsed = typeof raw === 'string' ? JSON.parse(raw) : raw
      if (parsed && typeof parsed === 'object') {
        if (Array.isArray(parsed.subscriptions))
          subscriptions.value = parsed.subscriptions
        if (Array.isArray(parsed.records))
          records.value = parsed.records
        if (parsed.usdRates && typeof parsed.usdRates === 'object')
          usdRates.value = parsed.usdRates
      }
    }
  }
  catch {}
}

function writeLocalCache() {
  try {
    uni.setStorageSync(
      userKey(CACHE_KEY),
      JSON.stringify({
        subscriptions: subscriptions.value,
        records: records.value,
        usdRates: usdRates.value,
      }),
    )
  }
  catch {}
}

async function loadAll(silent = false) {
  if (!silent)
    loading.value = true
  try {
    const [overview, rateRes] = await Promise.all([
      getSubOverview(),
      getRates().catch(() => null),
    ])
    subscriptions.value = overview.subscriptions || []
    records.value = overview.records || []
    if (rateRes?.rates)
      usdRates.value = rateRes.rates
    writeLocalCache()
  }
  catch (e) {
    console.error('加载订阅数据失败', e)
  }
  finally {
    loading.value = false
  }
}

onLoad(() => {
  readLocalCache()
  loadAll(subscriptions.value.length > 0)
})

/* ---------------- 筛选、排序与选中状态 ---------------- */

type StatusFilter = 'all' | 'active' | 'confirm' | 'rebate' | 'archived'

const keyword = ref('')
const statusFilter = ref<StatusFilter>('all')
const activePreset = ref<PresetType | 'all'>('all')
const activeSubject = ref('')
const sortBy = ref<'due' | 'cost' | 'created'>('due')

const selectedSubId = ref<number | null>(null)
const showMobileDrawer = ref(false)

const todayYmd = computed(() => localToday())

const recordsBySubId = computed(() => {
  const map = new Map<number, ISubRecord[]>()
  for (const r of records.value) {
    const arr = map.get(r.subscriptionId) || []
    arr.push(r)
    map.set(r.subscriptionId, arr)
  }
  return map
})

const pendingRebateSubIds = computed(() => {
  const s = new Set<number>()
  for (const r of records.value) {
    if (r.rebatePending && r.rebateCents > 0)
      s.add(r.subscriptionId)
  }
  return s
})

const dashboard = computed(() =>
  summarizeDashboard(subscriptions.value, records.value, todayYmd.value, PRESET_NAME_MAP, usdRates.value),
)

const existingTags = computed(() => {
  const set = new Set<string>()
  for (const s of subscriptions.value) {
    if (s.subjectTag?.trim())
      set.add(s.subjectTag.trim())
  }
  return [...set]
})

const linkedWhereisIds = computed(() =>
  subscriptions.value.map(s => s.whereisAssetId).filter((id): id is number => typeof id === 'number' && id > 0),
)

const filteredList = computed(() => {
  const kw = keyword.value.trim().toLowerCase()
  const list = subscriptions.value.filter((item) => {
    // 状态筛选
    if (statusFilter.value === 'active' && item.status !== 'active' && item.status !== 'trial')
      return false
    if (statusFilter.value === 'archived' && item.status !== 'archived' && item.status !== 'paused')
      return false
    if (statusFilter.value === 'confirm' && !summarizeDue(item, todayYmd.value).needsConfirm)
      return false
    if (statusFilter.value === 'rebate' && !pendingRebateSubIds.value.has(item.id))
      return false

    // 默认在「全部」下把归档排在最后，此处不过滤
    if (activePreset.value !== 'all' && item.preset !== activePreset.value)
      return false
    if (activeSubject.value) {
      const tag = item.subjectTag?.trim() || '未分组'
      if (tag !== activeSubject.value)
        return false
    }

    if (kw) {
      const hay = [item.title, item.vendor, item.subjectTag, item.note, item.paymentMethod].join(' ').toLowerCase()
      if (!hay.includes(kw))
        return false
    }
    return true
  })

  return list.sort((a, b) => {
    // 归档垫底，置顶优先
    const archDiff = Number(a.status === 'archived') - Number(b.status === 'archived')
    if (archDiff !== 0)
      return archDiff
    const pinDiff = Number(b.pinned) - Number(a.pinned)
    if (pinDiff !== 0)
      return pinDiff

    if (sortBy.value === 'cost') {
      return itemDailyCnyCents(b, usdRates.value) - itemDailyCnyCents(a, usdRates.value)
    }
    if (sortBy.value === 'created') {
      return b.id - a.id
    }
    return a.nextDueDate.localeCompare(b.nextDueDate)
  })
})

// 宽屏下默认选中第一项
watch([filteredList, wide], () => {
  if (wide.value && filteredList.value.length > 0) {
    if (!selectedSubId.value || !subscriptions.value.some(s => s.id === selectedSubId.value)) {
      selectedSubId.value = filteredList.value[0].id
    }
  }
}, { immediate: true })

const selectedSub = computed(() =>
  subscriptions.value.find(s => s.id === selectedSubId.value) || null,
)
const selectedRecords = computed(() =>
  selectedSub.value ? (recordsBySubId.value.get(selectedSub.value.id) || []) : [],
)

function selectItem(id: number) {
  selectedSubId.value = id
  if (!wide.value) {
    showMobileDrawer.value = true
  }
}

/** 列表卡片上的最新 YoY 涨跌简标 */
function itemYoyBadge(sub: ISubscription) {
  const recs = recordsBySubId.value.get(sub.id)
  if (!recs || recs.length < 2)
    return null
  const h = analyzePriceHistory(recs, sub.cycleUnit)
  if (h.latestDeltaNetPct === null)
    return null
  return {
    pct: h.latestDeltaNetPct,
    text: h.latestDeltaNetPct <= 0 ? `↓${Math.abs(h.latestDeltaNetPct)}%` : `↑${h.latestDeltaNetPct}%`,
    down: h.latestDeltaNetPct <= 0,
  }
}

/* ---------------- 弹窗与 CRUD 操作 ---------------- */

const showEditor = ref(false)
const editingSub = ref<ISubscription | null>(null)

const showRenewModal = ref(false)
const renewMode = ref<RecordModalMode>('renew')
const renewTargetSub = ref<ISubscription | null>(null)
const editingRecord = ref<ISubRecord | null>(null)
const prefillQuote = ref<QuoteDraft | null>(null)

const showQuoteSandbox = ref(false)
const quoteTargetSub = ref<ISubscription | null>(null)

function openCreate() {
  editingSub.value = null
  showEditor.value = true
}

function openEditSub(sub: ISubscription) {
  editingSub.value = sub
  showEditor.value = true
}

async function handleSaveSub(form: ISubscriptionForm, editingId: number | null) {
  saving.value = true
  try {
    if (editingId) {
      const updated = await updateSubscription(editingId, form)
      const idx = subscriptions.value.findIndex(s => s.id === editingId)
      if (idx >= 0)
        subscriptions.value.splice(idx, 1, updated)
      toast('已保存修改', 'success')
    }
    else {
      const res = await createSubscription(form)
      subscriptions.value.unshift(res.subscription)
      if (res.initialRecord)
        records.value.unshift(res.initialRecord)
      selectedSubId.value = res.subscription.id
      toast('已创建项目', 'success')
    }
    showEditor.value = false
    writeLocalCache()
  }
  finally {
    saving.value = false
  }
}

async function handleDeleteSub(sub: ISubscription) {
  await deleteSubscription(sub.id)
  subscriptions.value = subscriptions.value.filter(s => s.id !== sub.id)
  records.value = records.value.filter(r => r.subscriptionId !== sub.id)
  if (selectedSubId.value === sub.id) {
    selectedSubId.value = filteredList.value[0]?.id ?? null
    showMobileDrawer.value = false
  }
  writeLocalCache()
  toast('已删除', 'success')
}

async function handleToggleStatus(sub: ISubscription, status: ISubscription['status']) {
  const updated = await updateSubscription(sub.id, { status })
  const idx = subscriptions.value.findIndex(s => s.id === sub.id)
  if (idx >= 0)
    subscriptions.value.splice(idx, 1, updated)
  writeLocalCache()
  toast(status === 'archived' ? '已归档，历史账单已保留' : '已重新启用')
}

async function handleTogglePin(sub: ISubscription) {
  const updated = await updateSubscription(sub.id, { pinned: !sub.pinned })
  const idx = subscriptions.value.findIndex(s => s.id === sub.id)
  if (idx >= 0)
    subscriptions.value.splice(idx, 1, updated)
  writeLocalCache()
}

/* ---------------- 续保 / 补录 / 编辑记录 / 比价 / 核销 ---------------- */

function openRenewModal(sub: ISubscription, quote: QuoteDraft | null = null) {
  renewTargetSub.value = sub
  renewMode.value = 'renew'
  editingRecord.value = null
  prefillQuote.value = quote
  showRenewModal.value = true
}

function openBackfillModal(sub: ISubscription) {
  renewTargetSub.value = sub
  renewMode.value = 'backfill'
  editingRecord.value = null
  prefillQuote.value = null
  showRenewModal.value = true
}

function openEditRecordModal(sub: ISubscription, rec: ISubRecord) {
  renewTargetSub.value = sub
  renewMode.value = 'edit'
  editingRecord.value = rec
  prefillQuote.value = null
  showRenewModal.value = true
}

const referenceRecordForModal = computed(() => {
  const sub = renewTargetSub.value
  if (!sub)
    return null
  const recs = [...(recordsBySubId.value.get(sub.id) || [])].sort((a, b) => b.periodStart.localeCompare(a.periodStart))
  if (renewMode.value === 'edit' && editingRecord.value) {
    return recs.find(r => r.periodStart < editingRecord.value!.periodStart) || null
  }
  return recs[0] || null
})

async function handleSubmitRenew(payload: IRenewPayload) {
  if (!renewTargetSub.value)
    return
  saving.value = true
  try {
    const res = await renewSubscription(renewTargetSub.value.id, payload)
    const idx = subscriptions.value.findIndex(s => s.id === res.subscription.id)
    if (idx >= 0)
      subscriptions.value.splice(idx, 1, res.subscription)
    records.value.unshift(res.record)
    showRenewModal.value = false
    writeLocalCache()
    toast('已完成续期入账 🎉', 'success')
  }
  finally {
    saving.value = false
  }
}

async function handleSubmitBackfill(payload: ISubRecordInput) {
  if (!renewTargetSub.value)
    return
  saving.value = true
  try {
    const created = await createSubRecord(renewTargetSub.value.id, payload)
    records.value.push(created)
    showRenewModal.value = false
    writeLocalCache()
    toast('已补录历史账单', 'success')
  }
  finally {
    saving.value = false
  }
}

async function handleSubmitEditRecord(recordId: number, payload: ISubRecordInput) {
  saving.value = true
  try {
    const updated = await updateSubRecord(recordId, payload)
    const idx = records.value.findIndex(r => r.id === recordId)
    if (idx >= 0)
      records.value.splice(idx, 1, updated)
    showRenewModal.value = false
    writeLocalCache()
    toast('已更新记录', 'success')
  }
  finally {
    saving.value = false
  }
}

async function handleDeleteRecord(rec: ISubRecord) {
  await deleteSubRecord(rec.id)
  records.value = records.value.filter(r => r.id !== rec.id)
  writeLocalCache()
  toast('已删除记录')
}

async function handleConfirmRebate(rec: ISubRecord) {
  const updated = await updateSubRecord(rec.id, { rebatePending: false })
  const idx = records.value.findIndex(r => r.id === rec.id)
  if (idx >= 0)
    records.value.splice(idx, 1, updated)
  writeLocalCache()
  toast('已确认返现到账 💰', 'success')
}

async function handleUpdatePerkCount(rec: ISubRecord, perkId: string, nextUsed: number) {
  const nextPerks = (rec.perks || []).map(p => (p.id === perkId ? { ...p, usedCount: nextUsed } : p))
  // 乐观更新
  const idx = records.value.findIndex(r => r.id === rec.id)
  const snapshot = idx >= 0 ? records.value[idx] : null
  if (idx >= 0)
    records.value.splice(idx, 1, { ...rec, perks: nextPerks })
  try {
    const updated = await updateSubRecord(rec.id, { perks: nextPerks })
    if (idx >= 0)
      records.value.splice(idx, 1, updated)
    writeLocalCache()
  }
  catch {
    if (idx >= 0 && snapshot)
      records.value.splice(idx, 1, snapshot)
  }
}

function openSandbox(sub: ISubscription) {
  quoteTargetSub.value = sub
  showQuoteSandbox.value = true
}

const quoteLatestRecord = computed(() => {
  if (!quoteTargetSub.value)
    return null
  const recs = [...(recordsBySubId.value.get(quoteTargetSub.value.id) || [])].sort((a, b) => b.periodStart.localeCompare(a.periodStart))
  return recs[0] || null
})

const quoteLowestNet = computed(() => {
  if (!quoteTargetSub.value)
    return null
  const recs = recordsBySubId.value.get(quoteTargetSub.value.id) || []
  return analyzePriceHistory(recs, quoteTargetSub.value.cycleUnit).lowestPoint?.netCents ?? null
})

async function handleSaveQuotes(quotes: QuoteDraft[]) {
  if (!quoteTargetSub.value)
    return
  const updated = await updateSubscription(quoteTargetSub.value.id, { quotes })
  const idx = subscriptions.value.findIndex(s => s.id === updated.id)
  if (idx >= 0)
    subscriptions.value.splice(idx, 1, updated)
  quoteTargetSub.value = updated
  writeLocalCache()
}

function handlePickQuote(quote: QuoteDraft) {
  const sub = quoteTargetSub.value
  showQuoteSandbox.value = false
  if (sub) {
    openRenewModal(sub, quote)
  }
}

/* ---------------- 演示样例数据一键体验 & JSON 导出 ---------------- */

async function seedDemoData() {
  if (saving.value)
    return
  saving.value = true
  try {
    const now = localToday()
    const nextMonth = addMonths(now, 1)
    const carDue = addMonths(now, 1) // 1个月后到期，刚好展示续保窗口与3年波动图
    const y2026Start = addMonths(carDue, -12)
    const y2025Start = addMonths(carDue, -24)
    const y2024Start = addMonths(carDue, -36)

    // 1. 3年车险样例（含人保->平安->太保波动、返现待到账、洗车代驾软权益）
    const carRes = await createSubscription({
      preset: 'car_ins',
      title: '爱车年度车险（示例）',
      emoji: '🚗',
      color: 'orange',
      vendor: '太平洋车险',
      subjectTag: '🚗 家用主力车',
      currency: 'CNY',
      pricingMode: 'variable',
      renewMode: 'manual',
      cycleUnit: 'year',
      cycleCount: 1,
      startDate: y2024Start,
      currentStart: y2026Start,
      nextDueDate: carDue,
      expectedGrossCents: 405000,
      expectedNetCents: 350000,
      remindDays: [30, 7, 1],
      insurerPhone: '95500',
      initialRecord: {
        periodStart: y2026Start,
        paidDate: y2026Start,
        vendor: '太平洋车险',
        grossCents: 405000,
        discountCents: 10000,
        rebateCents: 45000,
        netCents: 350000,
        rebatePending: true,
        breakdown: [
          { key: 'compulsory', label: '交强险', amountCents: 76000 },
          { key: 'tax', label: '车船税', amountCents: 36000 },
          { key: 'commercial', label: '商业险', amountCents: 293000, detail: '车损+三者300万+医保外' },
        ],
        perks: [
          { id: 'demo-p1', label: '免费代驾服务', deductNet: false, totalCount: 3, usedCount: 1 },
          { id: 'demo-p2', label: '精洗车券', deductNet: false, totalCount: 6, usedCount: 2 },
        ],
        meta: { claimCount: 1, ncdFactor: 1.0 },
        note: '去年轻微刮蹭出险1次，NCD回弹至1.0，换太保直销',
      },
    })
    await createSubRecord(carRes.subscription.id, {
      periodStart: y2024Start,
      paidDate: y2024Start,
      vendor: '人保车险',
      grossCents: 498000,
      discountCents: 18000,
      rebateCents: 60000,
      netCents: 420000,
      breakdown: [
        { key: 'compulsory', label: '交强险', amountCents: 95000 },
        { key: 'tax', label: '车船税', amountCents: 36000 },
        { key: 'commercial', label: '商业险', amountCents: 367000 },
      ],
      meta: { claimCount: 0, ncdFactor: 1.0 },
      note: '首年店内投保',
    })
    await createSubRecord(carRes.subscription.id, {
      periodStart: y2025Start,
      paidDate: y2025Start,
      vendor: '平安车险',
      grossCents: 378000,
      discountCents: 10000,
      rebateCents: 52000,
      netCents: 316000,
      breakdown: [
        { key: 'compulsory', label: '交强险', amountCents: 85500 },
        { key: 'tax', label: '车船税', amountCents: 36000 },
        { key: 'commercial', label: '商业险', amountCents: 256500 },
      ],
      meta: { claimCount: 0, ncdFactor: 0.85 },
      note: '首年未出险，平安支付宝直销史低价',
    })

    // 2. 首年特惠云服务器样例
    await createSubscription({
      preset: 'cloud',
      title: '轻量云服务器 2C4G（示例）',
      emoji: '🖥️',
      color: 'teal',
      vendor: '阿里云',
      subjectTag: '💻 个人基建',
      currency: 'CNY',
      pricingMode: 'variable',
      renewMode: 'manual',
      cycleUnit: 'year',
      cycleCount: 1,
      currentStart: addMonths(now, -11),
      nextDueDate: nextMonth,
      expectedGrossCents: 6800,
      expectedNetCents: 6800,
      isPromo: true,
      regularPriceCents: 68000,
      remindDays: [30, 7, 1],
      initialRecord: {
        periodStart: addMonths(now, -11),
        paidDate: addMonths(now, -11),
        vendor: '阿里云',
        grossCents: 6800,
        netCents: 6800,
        meta: { isPromo: true },
        note: '新客首年秒杀特惠',
      },
    })

    // 3. 定额自动续费订阅样例
    await createSubscription({
      preset: 'sub',
      title: 'iCloud+ 200GB（示例）',
      emoji: '☁️',
      color: 'blue',
      vendor: 'Apple',
      subjectTag: '📱 个人数字',
      currency: 'CNY',
      pricingMode: 'fixed',
      renewMode: 'auto',
      cycleUnit: 'month',
      cycleCount: 1,
      currentStart: now,
      nextDueDate: nextMonth,
      expectedGrossCents: 2100,
      expectedNetCents: 2100,
      remindDays: [3, 1],
      paymentMethod: '微信自动扣费',
      initialRecord: {
        periodStart: now,
        paidDate: now,
        vendor: 'Apple',
        grossCents: 2100,
        netCents: 2100,
      },
    })

    await loadAll(true)
    selectedSubId.value = carRes.subscription.id
    toast('已生成演示数据，可点击车险查看 3 年价格波动图', 'success')
  }
  finally {
    saving.value = false
  }
}

function exportJsonBackup() {
  const payload = JSON.stringify({
    exportedAt: new Date().toISOString(),
    version: 1,
    subscriptions: subscriptions.value,
    records: records.value,
  }, null, 2)
  // #ifdef H5
  const blob = new Blob([payload], { type: 'application/json;charset=utf-8' })
  const url = URL.createObjectURL(blob)
  const a = document.createElement('a')
  a.href = url
  a.download = `otools-subscriptions-${localToday()}.json`
  a.click()
  URL.revokeObjectURL(url)
  toast('已导出 JSON 备份文件', 'success')
  // #endif
  // #ifndef H5
  copyText(payload)
  // #endif
}
</script>

<template>
  <ot-tool-layout :max-width="1200">
    <!-- 顶部双轨统计看板 -->
    <sub-stats-panel
      v-if="subscriptions.length > 0"
      :summary="dashboard"
      :active-preset="activePreset"
      :active-subject="activeSubject"
      @select-preset="p => (activePreset = p)"
      @select-subject="s => (activeSubject = s)"
      @filter-pending-confirm="statusFilter = statusFilter === 'confirm' ? 'all' : 'confirm'"
      @filter-pending-rebate="statusFilter = statusFilter === 'rebate' ? 'all' : 'rebate'"
      @select-item="selectItem"
    />

    <!-- 工具操作与多维过滤栏 -->
    <view class="ot-sub-toolbar">
      <view class="flex flex-wrap items-center gap-2">
        <view class="ot-sub-search flex-1">
          <view class="i-carbon-search text-15px text-muted" />
          <input
            v-model="keyword"
            class="min-w-0 flex-1 text-13px text-main"
            placeholder="搜索名称、保司、车牌标的、备注…"
            placeholder-class="text-muted"
          >
          <view v-if="keyword" class="i-carbon-close-filled cursor-pointer text-14px text-muted" @click="keyword = ''" />
        </view>
        <wd-button size="small" type="primary" @click="openCreate">
          + 新增订阅/车险
        </wd-button>
        <view
          v-if="subscriptions.length > 0"
          class="i-carbon-download cursor-pointer p-1.5 text-17px text-muted hover:text-primary"
          title="导出 JSON 备份"
          @click="exportJsonBackup"
        />
      </view>

      <!-- 状态与场景胶囊筛选 -->
      <view v-if="subscriptions.length > 0" class="mt-2.5 flex flex-wrap items-center justify-between gap-2">
        <ot-hscroll class="min-w-0 flex-1 whitespace-nowrap">
          <view class="ot-sub-pill" :class="{ 'is-active': statusFilter === 'all' }" @click="statusFilter = 'all'">
            全部 ({{ subscriptions.length }})
          </view>
          <view class="ot-sub-pill" :class="{ 'is-active': statusFilter === 'active' }" @click="statusFilter = 'active'">
            生效中
          </view>
          <view
            v-if="dashboard.pendingConfirmCount > 0"
            class="ot-sub-pill"
            :class="{ 'is-active': statusFilter === 'confirm' }"
            @click="statusFilter = 'confirm'"
          >
            待确认续期 ({{ dashboard.pendingConfirmCount }})
          </view>
          <view
            v-if="dashboard.pendingRebateCount > 0"
            class="ot-sub-pill"
            :class="{ 'is-active': statusFilter === 'rebate' }"
            @click="statusFilter = 'rebate'"
          >
            待返现 ({{ dashboard.pendingRebateCount }})
          </view>
          <view class="ot-sub-pill" :class="{ 'is-active': statusFilter === 'archived' }" @click="statusFilter = 'archived'">
            暂停/归档
          </view>

          <text class="mx-1 text-line">|</text>

          <view
            v-for="sc in SCENE_PRESETS"
            :key="sc.id"
            class="ot-sub-pill"
            :class="{ 'is-active': activePreset === sc.id }"
            @click="activePreset = activePreset === sc.id ? 'all' : sc.id"
          >
            {{ sc.defaultEmoji }} {{ sc.shortName }}
          </view>
        </ot-hscroll>

        <!-- 激活了归属标的过滤时展示清除标签 + 排序切换 -->
        <view class="flex shrink-0 items-center gap-2 text-12px">
          <view
            v-if="activeSubject"
            class="flex cursor-pointer items-center gap-1 rounded-full bg-primary/12 px-2.5 py-0.5 text-primary font-500"
            @click="activeSubject = ''"
          >
            <text>{{ activeSubject }}</text>
            <view class="i-carbon-close text-12px" />
          </view>
          <view
            class="flex cursor-pointer items-center gap-1 text-muted hover:text-main"
            @click="sortBy = sortBy === 'due' ? 'cost' : sortBy === 'cost' ? 'created' : 'due'"
          >
            <view class="i-carbon-arrows-vertical" />
            <text>{{ { due: '按到期日', cost: '按日均成本', created: '按最新创建' }[sortBy] }}</text>
          </view>
        </view>
      </view>
    </view>

    <!-- 空状态引导 -->
    <view v-if="!loading && subscriptions.length === 0" class="ot-sub-empty">
      <view class="i-carbon-renew mx-auto mb-3 text-44px text-primary opacity-80" />
      <text class="block text-16px text-main font-600">还没有订阅或周期续费记录</text>
      <text class="mx-auto mt-1.5 block max-w-md text-13px text-muted leading-relaxed">
        统一管理数字会员（iCloud/88VIP/AI 订阅）与车险、医疗险、云服务器、宽带等浮动续费，自动折算日均成本并追踪历年价格波动。
      </text>
      <view class="mt-5 flex flex-wrap items-center justify-center gap-3">
        <wd-button type="primary" @click="openCreate">
          + 添加第一个项目
        </wd-button>
        <wd-button plain :loading="saving" @click="seedDemoData">
          导入演示样例体验
        </wd-button>
      </view>
    </view>

    <!-- 主体：宽屏左列表+右详情分栏 / 窄屏单栏列表 -->
    <view v-else class="ot-sub-workbench" :class="{ 'is-wide': wide }">
      <!-- 左侧项目卡片流 -->
      <view class="min-w-0 flex flex-col gap-2.5">
        <view v-if="filteredList.length === 0" class="border border-line rounded-14px bg-card py-12 text-center text-13px text-muted">
          当前筛选条件下没有匹配的项目
        </view>

        <view
          v-for="item in filteredList"
          :key="item.id"
          class="ot-sub-item"
          :class="{
            'is-selected': wide && selectedSubId === item.id,
            'is-archived': item.status === 'archived' || item.status === 'paused',
          }"
          @click="selectItem(item.id)"
        >
          <view
            class="ot-sub-item__icon"
            :style="{ background: getCardColor(item.color || getScenePreset(item.preset).color).gradient }"
          >
            {{ item.emoji || getScenePreset(item.preset).defaultEmoji }}
          </view>

          <view class="min-w-0 flex-1">
            <view class="flex items-center gap-1.5">
              <view v-if="item.pinned" class="i-carbon-pin-filled shrink-0 text-12px text-primary" />
              <text class="truncate text-15px text-main font-600">{{ item.title }}</text>
              <text v-if="item.status === 'trial'" class="rounded bg-purple-500/12 px-1.5 py-0.5 text-10px text-purple-600 font-600">试用</text>
              <text v-if="item.isPromo" class="rounded bg-orange-500/12 px-1.5 py-0.5 text-10px text-orange-600 font-600">特惠</text>
              <text v-if="pendingRebateSubIds.has(item.id)" class="rounded bg-emerald-500/12 px-1.5 py-0.5 text-10px text-emerald-600 font-600">待返现</text>
            </view>

            <view class="mt-1 flex flex-wrap items-center gap-x-2 gap-y-0.5 text-12px text-muted">
              <text v-if="item.vendor">{{ item.vendor }}</text>
              <text v-if="item.subjectTag" class="text-sub">{{ item.subjectTag }}</text>
              <text class="ot-mono" :class="summarizeDue(item, todayYmd).state === 'overdue' || summarizeDue(item, todayYmd).state === 'today' ? 'text-red-500 font-600' : summarizeDue(item, todayYmd).state === 'window' ? 'text-amber-500 font-500' : ''">
                {{ summarizeDue(item, todayYmd).label }}
              </text>
            </view>
          </view>

          <view class="shrink-0 text-right">
            <view class="flex items-baseline justify-end gap-1">
              <text class="ot-mono text-16px text-main font-700">{{ formatCents(item.expectedNetCents, item.currency) }}</text>
              <text class="text-11px text-muted">/{{ { day: '天', week: '周', month: '月', year: '年' }[item.cycleUnit] }}{{ item.cycleCount > 1 ? `×${item.cycleCount}` : '' }}</text>
            </view>
            <view class="mt-0.5 flex items-center justify-end gap-1.5 text-11px">
              <text
                v-if="itemYoyBadge(item)"
                class="ot-mono rounded px-1 font-600"
                :class="itemYoyBadge(item)!.down ? 'bg-emerald-500/12 text-emerald-600' : 'bg-orange-500/12 text-orange-500'"
              >
                {{ itemYoyBadge(item)!.text }}
              </text>
              <text class="ot-mono text-muted">{{ formatCents(Math.round(itemDailyCnyCents(item, usdRates)), 'CNY', true) }}/天</text>
            </view>
          </view>
        </view>
      </view>

      <!-- 右侧详情固定栏（仅宽屏渲染） -->
      <view v-if="wide && selectedSub" class="ot-sub-side">
        <sub-detail
          :sub="selectedSub"
          :records="selectedRecords"
          :usd-rates="usdRates"
          @edit-sub="openEditSub"
          @delete-sub="handleDeleteSub"
          @toggle-status="handleToggleStatus"
          @toggle-pin="handleTogglePin"
          @open-renew="s => openRenewModal(s)"
          @open-backfill="openBackfillModal"
          @open-edit-record="openEditRecordModal"
          @delete-record="handleDeleteRecord"
          @confirm-rebate="handleConfirmRebate"
          @update-perk-count="handleUpdatePerkCount"
          @open-quote-sandbox="openSandbox"
        />
      </view>
    </view>

    <!-- 窄屏底部详情抽屉 -->
    <wd-popup
      v-if="!wide"
      v-model="showMobileDrawer"
      position="bottom"
      :z-index="1000"
      custom-style="border-radius: 18px 18px 0 0; overflow: hidden;"
    >
      <view v-if="selectedSub" class="ot-sub-drawer bg-bg">
        <view class="flex shrink-0 items-center justify-between border-b border-line bg-card px-4 py-2.5">
          <text class="text-14px text-main font-600">项目详情与历年价格曲线</text>
          <view class="i-carbon-close cursor-pointer p-1 text-18px text-muted" @click="showMobileDrawer = false" />
        </view>
        <scroll-view scroll-y class="ot-sub-drawer__scroll">
          <view class="box-border p-3 pb-safe">
            <sub-detail
              :sub="selectedSub"
              :records="selectedRecords"
              :usd-rates="usdRates"
              @edit-sub="openEditSub"
              @delete-sub="handleDeleteSub"
              @toggle-status="handleToggleStatus"
              @toggle-pin="handleTogglePin"
              @open-renew="s => openRenewModal(s)"
              @open-backfill="openBackfillModal"
              @open-edit-record="openEditRecordModal"
              @delete-record="handleDeleteRecord"
              @confirm-rebate="handleConfirmRebate"
              @update-perk-count="handleUpdatePerkCount"
              @open-quote-sandbox="openSandbox"
            />
          </view>
        </scroll-view>
      </view>
    </wd-popup>

    <!-- 新增/编辑契约弹窗 -->
    <sub-editor
      v-model:visible="showEditor"
      :editing-sub="editingSub"
      :existing-tags="existingTags"
      :linked-whereis-ids="linkedWhereisIds"
      :saving="saving"
      @submit="handleSaveSub"
    />

    <!-- 一键续期 / 补录往期 / 编辑记录弹窗 -->
    <sub-renew-modal
      v-model:visible="showRenewModal"
      :mode="renewMode"
      :sub="renewTargetSub"
      :editing-record="editingRecord"
      :prefill-quote="prefillQuote"
      :reference-record="referenceRecordForModal"
      :usd-rates="usdRates"
      :saving="saving"
      @submit-renew="handleSubmitRenew"
      @submit-backfill="handleSubmitBackfill"
      @submit-edit="handleSubmitEditRecord"
    />

    <!-- 车险续保多保司报价对比沙盒 -->
    <sub-quote-sandbox
      v-model:visible="showQuoteSandbox"
      :sub="quoteTargetSub"
      :latest-record="quoteLatestRecord"
      :lowest-net-cents="quoteLowestNet"
      @save-quotes="handleSaveQuotes"
      @pick-quote="handlePickQuote"
    />
  </ot-tool-layout>
</template>

<style lang="scss" scoped>
.ot-sub-toolbar {
  padding: 12px 14px;
  border-radius: 14px;
  background: var(--ot-card);
  border: 1px solid var(--ot-border);
}

.ot-sub-search {
  display: flex;
  align-items: center;
  gap: 8px;
  min-width: 180px;
  height: 36px;
  padding: 0 12px;
  border-radius: 10px;
  background: var(--ot-fill);
}

.ot-sub-pill {
  display: inline-flex;
  align-items: center;
  height: 28px;
  padding: 0 11px;
  margin-right: 6px;
  border-radius: 999px;
  font-size: 12px;
  color: var(--ot-text-2);
  background: var(--ot-fill);
  cursor: pointer;
  transition: all 0.15s;

  &.is-active {
    color: #fff;
    background: var(--wot-color-theme);
  }
}

.ot-sub-empty {
  padding: 48px 20px;
  text-align: center;
  border-radius: 14px;
  background: var(--ot-card);
  border: 1px solid var(--ot-border);
}

.ot-sub-workbench {
  display: grid;
  grid-template-columns: 1fr;
  gap: 14px;
  align-items: start;

  &.is-wide {
    grid-template-columns: minmax(0, 1fr) 440px;
  }
}

.ot-sub-side {
  position: sticky;
  top: 72px;
}

.ot-sub-item {
  display: flex;
  align-items: center;
  gap: 12px;
  padding: 13px 14px;
  border-radius: 14px;
  background: var(--ot-card);
  border: 1px solid var(--ot-border);
  cursor: pointer;
  transition:
    border-color 0.15s,
    transform 0.15s;

  &:hover {
    border-color: rgba(79, 110, 247, 0.45);
  }

  &.is-selected {
    border-color: var(--wot-color-theme);
    box-shadow: 0 0 0 1px var(--wot-color-theme);
  }

  &.is-archived {
    opacity: 0.62;
  }
}

.ot-sub-item__icon {
  display: flex;
  flex-shrink: 0;
  align-items: center;
  justify-content: center;
  width: 40px;
  height: 40px;
  border-radius: 11px;
  font-size: 20px;
  color: #fff;
}

.ot-sub-drawer {
  display: flex;
  flex-direction: column;
  width: 100%;
  max-height: 88vh;
  box-sizing: border-box;
}

.ot-sub-drawer__scroll {
  width: 100%;
  max-height: calc(88vh - 48px);
  box-sizing: border-box;
}
</style>
