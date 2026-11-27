<script lang="ts" setup>
import type { ISubscription, ISubscriptionForm } from '@/api/subscription'
import type { IAccount, IAsset } from '@/api/whereis'
import type { BreakdownItem, CycleUnit, PerkItem, PresetType, PricingMode, RenewMode, SubStatus } from '../calc'
import dayjs from 'dayjs'
import { getWhereisOverview } from '@/api/whereis'
import { toast } from '@/utils/common'
import { today as localToday, parseYmd } from '../../datecalc/date'
import {
  advanceCycle,
  centsToYuan,
  coverageDays,
  formatCents,
  periodEndFromNextDue,
  yuanToCents,
} from '../calc'
import type { BrandTemplate } from '../presets'
import {
  CAR_INSURERS,
  CARD_COLORS,
  COMMON_CURRENCIES,
  getScenePreset,
  NCD_FACTORS,
  POPULAR_BRANDS,
  SCENE_PRESETS,
} from '../presets'

const props = defineProps<{
  visible: boolean
  editingSub: ISubscription | null
  existingTags: string[]
  linkedWhereisIds: number[]
  saving?: boolean
}>()

const emit = defineEmits<{
  'update:visible': [val: boolean]
  'submit': [form: ISubscriptionForm, editingId: number | null]
}>()

const REMIND_OPTIONS = [
  { days: 45, label: '提前45天' },
  { days: 30, label: '提前30天' },
  { days: 15, label: '提前15天' },
  { days: 7, label: '提前7天' },
  { days: 3, label: '提前3天' },
  { days: 1, label: '提前1天' },
  { days: 0, label: '当天' },
]

const CYCLE_QUICK = [
  { unit: 'month' as CycleUnit, count: 1, label: '每月' },
  { unit: 'month' as CycleUnit, count: 3, label: '每季' },
  { unit: 'year' as CycleUnit, count: 1, label: '每年' },
  { unit: 'week' as CycleUnit, count: 1, label: '每周' },
]

const form = reactive({
  preset: 'sub' as PresetType,
  title: '',
  emoji: '💳',
  color: 'blue',
  vendor: '',
  subjectTag: '',
  currency: 'CNY',
  pricingMode: 'fixed' as PricingMode,
  renewMode: 'auto' as RenewMode,
  cycleUnit: 'month' as CycleUnit,
  cycleCount: 1,
  status: 'active' as SubStatus,
  currentStart: '',
  nextDueDate: '',
  // 普通金额 / 折扣返现
  grossYuan: '',
  discountOrRebateYuan: '',
  showDiscountField: false,
  // 车险专属分项
  compulsoryYuan: '760',
  taxYuan: '0',
  commercialYuan: '',
  coverageDetail: '车损 + 三者300万 + 医保外用药',
  // 首期历史记录同步写入开关（仅新建时）
  recordFirstPeriod: true,
  paidDate: '',
  rebatePending: false,
  claimCountStr: '0',
  ncdFactorStr: '0.85',
  // 刺客价预警
  isPromo: false,
  regularPriceYuan: '',
  // 提醒与辅助信息
  remindDays: [7, 1] as number[],
  remindTime: '09:00',
  paymentMethod: '',
  cancelUrl: '',
  insurerPhone: '',
  whereisAssetId: null as number | null,
  note: '',
})

const showAdvanced = ref(false)
const initialPerks = ref<PerkItem[]>([])
const perkLabelInput = ref('')
const perkCountInput = ref('3')

// 从归属查询导入选择器
const showWhereisPicker = ref(false)
const loadingWhereis = ref(false)
const whereisCandidates = ref<{ asset: IAsset, account?: IAccount }[]>([])

watch(() => props.visible, (open) => {
  if (!open)
    return
  showWhereisPicker.value = false
  initialPerks.value = []
  const nowYmd = localToday()

  if (props.editingSub) {
    const s = props.editingSub
    form.preset = s.preset
    form.title = s.title
    form.emoji = s.emoji || getScenePreset(s.preset).defaultEmoji
    form.color = s.color || ''
    form.vendor = s.vendor || ''
    form.subjectTag = s.subjectTag || ''
    form.currency = s.currency || 'CNY'
    form.pricingMode = s.pricingMode
    form.renewMode = s.renewMode
    form.cycleUnit = s.cycleUnit
    form.cycleCount = s.cycleCount
    form.status = s.status
    form.currentStart = s.currentStart
    form.nextDueDate = s.nextDueDate
    form.grossYuan = s.expectedGrossCents ? String(centsToYuan(s.expectedGrossCents)) : ''
    const diff = Math.max(0, s.expectedGrossCents - s.expectedNetCents)
    form.discountOrRebateYuan = diff > 0 ? String(centsToYuan(diff)) : ''
    form.showDiscountField = diff > 0
    form.compulsoryYuan = '760'
    form.taxYuan = '0'
    form.commercialYuan = s.expectedGrossCents > 76000 ? String(centsToYuan(s.expectedGrossCents - 76000)) : String(centsToYuan(s.expectedGrossCents))
    form.isPromo = s.isPromo
    form.regularPriceYuan = s.regularPriceCents ? String(centsToYuan(s.regularPriceCents)) : ''
    form.remindDays = [...(s.remindDays || [7, 1])]
    form.remindTime = s.remindTime || '09:00'
    form.paymentMethod = s.paymentMethod || ''
    form.cancelUrl = s.cancelUrl || ''
    form.insurerPhone = s.insurerPhone || ''
    form.whereisAssetId = s.whereisAssetId
    form.note = s.note || ''
    showAdvanced.value = !!(s.paymentMethod || s.cancelUrl || s.note || s.isPromo)
  }
  else {
    applyPreset('sub', true)
    form.currentStart = nowYmd
    form.paidDate = nowYmd
    form.nextDueDate = advanceCycle(nowYmd, form.cycleUnit, form.cycleCount, parseYmd(nowYmd).d)
    form.title = ''
    form.vendor = ''
    form.subjectTag = ''
    form.currency = 'CNY'
    form.status = 'active'
    form.grossYuan = ''
    form.discountOrRebateYuan = ''
    form.showDiscountField = false
    form.compulsoryYuan = '760'
    form.taxYuan = '0'
    form.commercialYuan = ''
    form.recordFirstPeriod = true
    form.rebatePending = false
    form.isPromo = false
    form.regularPriceYuan = ''
    form.paymentMethod = ''
    form.cancelUrl = ''
    form.insurerPhone = ''
    form.whereisAssetId = null
    form.note = ''
    showAdvanced.value = false
  }
})

function applyPreset(id: PresetType, isInit = false) {
  const p = getScenePreset(id)
  form.preset = id
  form.pricingMode = p.defaultPricing
  form.renewMode = p.defaultRenew
  form.cycleUnit = p.defaultCycleUnit
  form.cycleCount = p.defaultCycleCount
  form.remindDays = [...p.defaultRemindDays]
  if (isInit || !props.editingSub) {
    form.emoji = p.defaultEmoji
    form.color = p.color
  }
  if (form.currentStart) {
    form.nextDueDate = advanceCycle(form.currentStart, form.cycleUnit, form.cycleCount, parseYmd(form.currentStart).d)
  }
}

function applyBrand(b: BrandTemplate) {
  applyPreset(b.preset)
  form.title = b.name
  form.vendor = b.vendor
  form.emoji = b.emoji
  form.color = b.color
  form.currency = b.currency
  form.cycleUnit = b.cycleUnit
  form.cycleCount = b.cycleCount
  if (b.suggestedYuan !== undefined)
    form.grossYuan = String(b.suggestedYuan)
  if (b.cancelUrl)
    form.cancelUrl = b.cancelUrl
  if (form.currentStart) {
    form.nextDueDate = advanceCycle(form.currentStart, form.cycleUnit, form.cycleCount, parseYmd(form.currentStart).d)
  }
}

async function openWhereisImport() {
  showWhereisPicker.value = !showWhereisPicker.value
  if (!showWhereisPicker.value)
    return
  loadingWhereis.value = true
  try {
    const res = await getWhereisOverview()
    const accMap = new Map((res.accounts || []).map(a => [a.id, a]))
    const linked = new Set(props.linkedWhereisIds)
    whereisCandidates.value = (res.assets || [])
      .filter(a => ['subscription', 'domain', 'server'].includes(a.category) && !linked.has(a.id))
      .map(asset => ({ asset, account: accMap.get(asset.accountId) }))
  }
  catch {
    toast('读取归属查询列表失败')
  }
  finally {
    loadingWhereis.value = false
  }
}

function pickWhereisAsset(item: { asset: IAsset, account?: IAccount }) {
  const { asset, account } = item
  const mappedPreset: PresetType = asset.category === 'subscription' ? 'sub' : 'cloud'
  applyPreset(mappedPreset)
  form.title = asset.name
  form.vendor = account?.platform || ''
  form.whereisAssetId = asset.id
  if (asset.costCycle) {
    const numMatch = asset.costCycle.match(/(\d+(?:\.\d+)?)/)
    if (numMatch)
      form.grossYuan = numMatch[1]
    if (asset.costCycle.includes('$') || /usd/i.test(asset.costCycle))
      form.currency = 'USD'
    if (asset.costCycle.includes('月')) {
      form.cycleUnit = 'month'
      form.cycleCount = 1
    }
    else if (asset.costCycle.includes('年')) {
      form.cycleUnit = 'year'
      form.cycleCount = 1
    }
  }
  if (asset.expireAt > 0) {
    const expYmd = dayjs(asset.expireAt * 1000).format('YYYY-MM-DD')
    form.nextDueDate = expYmd
  }
  showWhereisPicker.value = false
  toast('已带入归属资产信息，请核对金额与周期')
}

function setCycleQuick(unit: CycleUnit, count: number) {
  form.cycleUnit = unit
  form.cycleCount = count
  if (form.currentStart) {
    form.nextDueDate = advanceCycle(form.currentStart, unit, count, parseYmd(form.currentStart).d)
  }
}

function onStartDateChange(e: any) {
  form.currentStart = e.detail.value
  if (!props.editingSub)
    form.paidDate = form.currentStart
  form.nextDueDate = advanceCycle(form.currentStart, form.cycleUnit, form.cycleCount, parseYmd(form.currentStart).d)
}

function toggleRemindDay(d: number) {
  const idx = form.remindDays.indexOf(d)
  if (idx >= 0)
    form.remindDays.splice(idx, 1)
  else
    form.remindDays.push(d)
}

function addInitialPerk() {
  const label = perkLabelInput.value.trim()
  if (!label)
    return toast('请输入附赠权益名称')
  initialPerks.value.push({
    id: `pk-${Date.now().toString(36)}`,
    label,
    deductNet: false,
    totalCount: Math.max(1, Math.floor(Number(perkCountInput.value) || 1)),
    usedCount: 0,
  })
  perkLabelInput.value = ''
  perkCountInput.value = '3'
}

const isCar = computed(() => form.preset === 'car_ins')

const computedGrossCents = computed(() => {
  if (isCar.value && !props.editingSub) {
    return yuanToCents(form.compulsoryYuan) + yuanToCents(form.taxYuan) + yuanToCents(form.commercialYuan)
  }
  return yuanToCents(form.grossYuan)
})

const computedRebateCents = computed(() => yuanToCents(form.discountOrRebateYuan))
const computedNetCents = computed(() => Math.max(0, computedGrossCents.value - computedRebateCents.value))

const computedDailyCents = computed(() => {
  if (!form.currentStart || !form.nextDueDate)
    return 0
  const end = periodEndFromNextDue(form.currentStart, form.nextDueDate)
  return Math.round(computedNetCents.value / coverageDays(form.currentStart, end))
})

const currencyIdx = computed(() => Math.max(0, COMMON_CURRENCIES.indexOf(form.currency)))

function close() {
  emit('update:visible', false)
}

function submit() {
  if (!form.title.trim())
    return toast('请填写订阅或保单名称')
  if (!form.currentStart || !form.nextDueDate)
    return toast('请选择起期与下次续费日期')

  const anchorDay = parseYmd(form.currentStart).d
  const payload: ISubscriptionForm = {
    preset: form.preset,
    title: form.title.trim(),
    emoji: form.emoji.trim() || getScenePreset(form.preset).defaultEmoji,
    color: form.color,
    vendor: form.vendor.trim(),
    subjectTag: form.subjectTag.trim(),
    currency: form.currency,
    pricingMode: form.pricingMode,
    renewMode: form.renewMode,
    cycleUnit: form.cycleUnit,
    cycleCount: Math.max(1, Math.floor(Number(form.cycleCount) || 1)),
    anchorDay,
    status: form.status,
    startDate: props.editingSub ? props.editingSub.startDate : form.currentStart,
    currentStart: form.currentStart,
    nextDueDate: form.nextDueDate,
    expectedGrossCents: computedGrossCents.value,
    expectedNetCents: computedNetCents.value,
    isPromo: form.isPromo,
    regularPriceCents: form.isPromo ? yuanToCents(form.regularPriceYuan) : 0,
    remindDays: [...form.remindDays],
    remindTime: form.remindTime,
    paymentMethod: form.paymentMethod.trim(),
    cancelUrl: form.cancelUrl.trim(),
    insurerPhone: form.insurerPhone.trim(),
    whereisAssetId: form.whereisAssetId,
    note: form.note.trim(),
  }

  // 新建且非免费试用时，若开启「同步记入本期账单」则一并创建首条历史记录
  if (!props.editingSub && form.recordFirstPeriod && form.status !== 'trial' && computedGrossCents.value > 0) {
    const breakdown: BreakdownItem[] | undefined = isCar.value
      ? [
          { key: 'compulsory', label: '交强险', amountCents: yuanToCents(form.compulsoryYuan) },
          { key: 'tax', label: '车船税', amountCents: yuanToCents(form.taxYuan) },
          { key: 'commercial', label: '商业险', amountCents: yuanToCents(form.commercialYuan), detail: form.coverageDetail.trim() },
        ]
      : undefined

    payload.initialRecord = {
      periodStart: form.currentStart,
      periodEnd: periodEndFromNextDue(form.currentStart, form.nextDueDate),
      paidDate: form.paidDate || form.currentStart,
      currency: form.currency,
      vendor: form.vendor.trim(),
      grossCents: computedGrossCents.value,
      discountCents: 0,
      rebateCents: computedRebateCents.value,
      netCents: computedNetCents.value,
      rebatePending: form.rebatePending && computedRebateCents.value > 0,
      breakdown,
      perks: initialPerks.value,
      meta: isCar.value
        ? {
            claimCount: Math.max(0, Math.floor(Number(form.claimCountStr) || 0)),
            ...(Number(form.ncdFactorStr) > 0 ? { ncdFactor: Number(form.ncdFactorStr) } : {}),
            ...(form.isPromo ? { isPromo: true } : {}),
          }
        : (form.isPromo ? { isPromo: true } : undefined),
      note: form.note.trim(),
    }
  }

  emit('submit', payload, props.editingSub?.id ?? null)
}
</script>

<template>
  <wd-popup
    :model-value="visible"
    position="center"
    :z-index="1100"
    custom-style="width: min(94vw, 560px); border-radius: 16px; overflow: hidden;"
    @close="close"
  >
    <view class="ot-ed-modal bg-card text-main">
      <!-- 标题栏 -->
      <view class="flex shrink-0 items-center justify-between border-b border-line px-4 py-3">
        <text class="text-16px font-600">{{ editingSub ? '编辑订阅与续费项目' : '新增订阅 / 续费契约' }}</text>
        <view class="i-carbon-close cursor-pointer p-1 text-18px text-muted" @click="close" />
      </view>

      <scroll-view scroll-y class="ot-ed-scroll">
        <view class="box-border px-4 py-3">
          <!-- 新建时：快捷品牌库 + 从归属查询导入 -->
          <template v-if="!editingSub">
            <view class="mb-2 flex items-center justify-between">
              <text class="text-12px text-muted font-600">场景类型</text>
              <view
                class="flex cursor-pointer items-center gap-1 text-12px text-primary"
                @click="openWhereisImport"
              >
                <view class="i-carbon-import-export" />
                <text>从「归属查询」导入</text>
              </view>
            </view>

            <!-- 归属查询资产选择抽屉 -->
            <view v-if="showWhereisPicker" class="mb-3 border border-primary/30 rounded-10px bg-fill p-2.5">
              <text v-if="loadingWhereis" class="text-12px text-muted">加载归属资产中…</text>
              <text v-else-if="!whereisCandidates.length" class="text-12px text-muted">暂无未关联的订阅/域名/服务器资产</text>
              <view v-else class="max-h-36 flex flex-col gap-1.5 overflow-y-auto">
                <view
                  v-for="cand in whereisCandidates"
                  :key="cand.asset.id"
                  class="flex cursor-pointer items-center justify-between rounded-8px bg-card px-2.5 py-1.5 text-12px hover:border-primary"
                  @click="pickWhereisAsset(cand)"
                >
                  <view class="min-w-0">
                    <text class="font-600">{{ cand.asset.name }}</text>
                    <text v-if="cand.account" class="ml-1.5 text-muted">@{{ cand.account.platform }}</text>
                  </view>
                  <text class="ot-mono shrink-0 text-11px text-primary">{{ cand.asset.costCycle || '导入' }}</text>
                </view>
              </view>
            </view>

            <!-- 五大场景胶囊 -->
            <view class="grid grid-cols-3 mb-3 gap-1.5 sm:grid-cols-5">
              <view
                v-for="sc in SCENE_PRESETS"
                :key="sc.id"
                class="ot-ed-scene"
                :class="{ 'is-active': form.preset === sc.id }"
                @click="applyPreset(sc.id)"
              >
                <text class="text-15px">{{ sc.defaultEmoji }}</text>
                <text class="text-12px font-500">{{ sc.shortName }}</text>
              </view>
            </view>

            <!-- 常用模板一键填充 -->
            <ot-hscroll class="mb-3 whitespace-nowrap">
              <view
                v-for="b in POPULAR_BRANDS"
                :key="b.name"
                class="ot-ed-brand"
                @click="applyBrand(b)"
              >
                <text>{{ b.emoji }}</text>
                <text>{{ b.name }}</text>
              </view>
            </ot-hscroll>
          </template>

          <!-- 图标、名称、服务商、归属标的 -->
          <view class="mb-3 flex gap-2">
            <view class="w-16 shrink-0">
              <text class="ot-ed-label">图标</text>
              <input v-model="form.emoji" class="ot-ed-input text-center text-18px" :maxlength="4" placeholder="💳">
            </view>
            <view class="min-w-0 flex-1">
              <text class="ot-ed-label">项目名称 *</text>
              <input
                v-model="form.title"
                class="ot-ed-input"
                :placeholder="isCar ? '如：Model Y 年度车险' : '如：iCloud+ 200GB / 阿里云香港'"
              >
            </view>
          </view>

          <!-- 主题色条 -->
          <view class="mb-3 flex flex-wrap items-center gap-1.5">
            <text class="mr-1 text-11px text-muted">卡片色</text>
            <view
              v-for="c in CARD_COLORS"
              :key="c.id"
              class="h-5 w-5 flex cursor-pointer items-center justify-center rounded-full"
              :style="{ background: c.gradient }"
              @click="form.color = c.id"
            >
              <view v-if="form.color === c.id" class="i-carbon-checkmark text-12px text-white" />
            </view>
          </view>

          <view class="grid grid-cols-1 mb-3 gap-2.5 sm:grid-cols-2">
            <view>
              <text class="ot-ed-label">{{ isCar ? '当前承保保司' : '服务商 / 平台' }}</text>
              <view v-if="isCar" class="mb-1 flex flex-wrap gap-1">
                <view
                  v-for="ins in CAR_INSURERS.slice(0, 5)"
                  :key="ins.name"
                  class="ot-ed-mini-chip"
                  :class="{ 'is-active': form.vendor === ins.name }"
                  @click="form.vendor = ins.name; if (!form.insurerPhone) form.insurerPhone = ins.phone"
                >
                  {{ ins.shortName }}
                </view>
              </view>
              <input v-model="form.vendor" class="ot-ed-input" :placeholder="isCar ? '如：平安车险' : '如：Apple / 阿里云'">
            </view>
            <view>
              <text class="ot-ed-label">归属标的标签（某车/某人/某项目）</text>
              <view v-if="existingTags.length" class="mb-1 flex flex-wrap gap-1">
                <view
                  v-for="tg in existingTags.slice(0, 4)"
                  :key="tg"
                  class="ot-ed-mini-chip"
                  :class="{ 'is-active': form.subjectTag === tg }"
                  @click="form.subjectTag = tg"
                >
                  {{ tg }}
                </view>
              </view>
              <input v-model="form.subjectTag" class="ot-ed-input" :placeholder="isCar ? '如：🚗 京A·88888' : '如：👨‍👩‍👧 家人 / 💻 个人基建'">
            </view>
          </view>

          <!-- 金额与周期核心区 -->
          <view class="mb-3 border border-line rounded-12px p-3">
            <view class="mb-2 flex flex-wrap items-center justify-between gap-2">
              <view class="flex items-center gap-2">
                <text class="text-13px font-600">{{ isCar && !editingSub ? '本期车险保费与返现' : '周期金额' }}</text>
                <picker :range="COMMON_CURRENCIES" :value="currencyIdx" @change="(e: any) => (form.currency = COMMON_CURRENCIES[e.detail.value])">
                  <view class="flex cursor-pointer items-center gap-0.5 rounded bg-fill px-2 py-0.5 text-12px font-600">
                    <text class="ot-mono">{{ form.currency }}</text>
                    <view class="i-carbon-chevron-down text-11px text-muted" />
                  </view>
                </picker>
              </view>
              <text class="ot-mono text-13px text-primary font-700">净成本 {{ formatCents(computedNetCents, form.currency) }}（日均 {{ formatCents(computedDailyCents, form.currency, true) }}）</text>
            </view>

            <!-- 新建车险时直接提供三项拆填 -->
            <template v-if="isCar && !editingSub">
              <view class="grid grid-cols-3 gap-2">
                <view>
                  <text class="ot-ed-label">交强险</text>
                  <input v-model="form.compulsoryYuan" class="ot-ed-input ot-mono" type="digit" placeholder="760">
                </view>
                <view>
                  <text class="ot-ed-label">车船税</text>
                  <input v-model="form.taxYuan" class="ot-ed-input ot-mono" type="digit" placeholder="0">
                </view>
                <view>
                  <text class="ot-ed-label">商业险</text>
                  <input v-model="form.commercialYuan" class="ot-ed-input ot-mono" type="digit" placeholder="2800">
                </view>
              </view>
              <view class="grid grid-cols-2 mt-2 gap-2">
                <view>
                  <text class="ot-ed-label">返现 + 油卡京东卡抵扣</text>
                  <input v-model="form.discountOrRebateYuan" class="ot-ed-input ot-mono" type="digit" placeholder="如 450">
                </view>
                <view>
                  <text class="ot-ed-label">商业险险种简述</text>
                  <input v-model="form.coverageDetail" class="ot-ed-input" placeholder="车损+三者300万">
                </view>
              </view>
              <view v-if="computedRebateCents > 0" class="mt-2 flex items-center justify-between rounded-8px bg-amber-500/10 px-2.5 py-1.5 text-12px">
                <text class="text-amber-700 font-500 dark:text-amber-400">返现待业务员转账（7天后自动提醒核对）</text>
                <wd-switch v-model="form.rebatePending" size="18px" />
              </view>
            </template>

            <!-- 普通订阅或编辑契约预计金额 -->
            <template v-else>
              <view class="grid grid-cols-2 gap-2">
                <view :class="form.showDiscountField ? '' : 'col-span-2'">
                  <text class="ot-ed-label">账面金额 ({{ form.currency }})</text>
                  <input v-model="form.grossYuan" class="ot-ed-input ot-mono" type="digit" placeholder="0.00">
                </view>
                <view v-if="form.showDiscountField">
                  <text class="ot-ed-label">优惠 / 返现 / 拆卖回血</text>
                  <input v-model="form.discountOrRebateYuan" class="ot-ed-input ot-mono" type="digit" placeholder="如联合会员回血 45">
                </view>
              </view>
              <view v-if="!form.showDiscountField" class="mt-1.5">
                <text class="cursor-pointer text-11px text-primary" @click="form.showDiscountField = true">+ 有返现或联名拆卖回血抵扣？</text>
              </view>
            </template>

            <!-- 周期选择 -->
            <view class="mt-3 flex flex-wrap items-center gap-1.5">
              <text class="text-11px text-muted">计费周期：</text>
              <view
                v-for="cq in CYCLE_QUICK"
                :key="cq.label"
                class="ot-ed-mini-chip"
                :class="{ 'is-active': form.cycleUnit === cq.unit && form.cycleCount === cq.count }"
                @click="setCycleQuick(cq.unit, cq.count)"
              >
                {{ cq.label }}
              </view>
              <view class="ml-auto flex items-center gap-1 text-12px">
                <text class="text-muted">每</text>
                <input
                  :value="String(form.cycleCount)"
                  class="ot-ed-input ot-mono w-11 text-center h-7!"
                  type="number"
                  @input="(e: any) => { form.cycleCount = Math.max(1, Number(e.detail.value) || 1) }"
                >
                <picker
                  :range="['天', '周', '个月', '年']"
                  :value="['day', 'week', 'month', 'year'].indexOf(form.cycleUnit)"
                  @change="(e: any) => setCycleQuick((['day', 'week', 'month', 'year'] as CycleUnit[])[e.detail.value], Number(form.cycleCount) || 1)"
                >
                  <view class="ot-ed-mini-chip">
                    {{ { day: '天', week: '周', month: '个月', year: '年' }[form.cycleUnit] }} ▾
                  </view>
                </picker>
              </view>
            </view>

            <!-- 起期与下次续费日 -->
            <view class="grid grid-cols-2 mt-2.5 gap-2">
              <view>
                <text class="ot-ed-label">本期起算 / 起保日期</text>
                <picker mode="date" :value="form.currentStart" @change="onStartDateChange">
                  <view class="ot-ed-picker ot-mono">
                    <text>{{ form.currentStart }}</text>
                    <view class="i-carbon-calendar text-muted" />
                  </view>
                </picker>
              </view>
              <view>
                <text class="ot-ed-label">下次续费 / 终保日期</text>
                <picker mode="date" :value="form.nextDueDate" @change="(e: any) => (form.nextDueDate = e.detail.value)">
                  <view class="ot-ed-picker ot-mono">
                    <text>{{ form.nextDueDate }}</text>
                    <view class="i-carbon-calendar text-muted" />
                  </view>
                </picker>
              </view>
            </view>

            <!-- 定额/浮动 与 自动/手动 -->
            <view class="mt-2.5 flex flex-col gap-2 border-t border-line pt-2.5 text-12px sm:flex-row sm:flex-wrap sm:items-center sm:justify-between">
              <view class="flex flex-wrap items-center gap-1.5">
                <text class="shrink-0 text-muted">价格：</text>
                <ot-segmented
                  v-model="form.pricingMode"
                  size="small"
                  :options="[{ value: 'fixed', label: '固定定额' }, { value: 'variable', label: '每期浮动' }]"
                />
              </view>
              <view class="flex flex-wrap items-center gap-1.5">
                <text class="shrink-0 text-muted">续期：</text>
                <ot-segmented
                  v-model="form.renewMode"
                  size="small"
                  :options="[{ value: 'auto', label: '自动扣款' }, { value: 'manual', label: '手动续签' }]"
                />
              </view>
            </view>

            <!-- 状态切换 -->
            <view class="mt-2.5 flex flex-col items-start gap-1.5 text-12px sm:flex-row sm:items-center sm:justify-between">
              <text class="shrink-0 text-muted">当前状态：</text>
              <ot-segmented
                v-model="form.status"
                size="small"
                :options="[
                  { value: 'active', label: '生效中' },
                  { value: 'trial', label: '免费试用' },
                  { value: 'paused', label: '已暂停' },
                  { value: 'archived', label: '已归档' },
                ]"
              />
            </view>
          </view>

          <!-- 新建车险时：归因与附赠软权益一步录入 -->
          <view v-if="!editingSub && isCar" class="mb-3 border border-line rounded-12px p-3">
            <view class="mb-2 flex items-center justify-between">
              <text class="text-13px font-600">车险归因与附赠权益（选填）</text>
              <view class="flex items-center gap-1 text-12px text-muted">
                <text>记入本年台账</text>
                <wd-switch v-model="form.recordFirstPeriod" size="18px" />
              </view>
            </view>
            <view class="grid grid-cols-3 gap-2">
              <view>
                <text class="ot-ed-label">上年出险次数</text>
                <input v-model="form.claimCountStr" class="ot-ed-input ot-mono" type="number" placeholder="0">
              </view>
              <view>
                <text class="ot-ed-label">NCD 折扣系数</text>
                <input v-model="form.ncdFactorStr" class="ot-ed-input ot-mono" type="digit" placeholder="0.85">
              </view>
              <view>
                <text class="ot-ed-label">报案电话</text>
                <input v-model="form.insurerPhone" class="ot-ed-input ot-mono" placeholder="如 95511">
              </view>
            </view>
            <view class="mt-1.5 flex flex-wrap gap-1">
              <view
                v-for="f in NCD_FACTORS.slice(0, 5)"
                :key="f.value"
                class="ot-ed-mini-chip"
                :class="{ 'is-active': Number(form.ncdFactorStr) === f.value }"
                @click="form.ncdFactorStr = String(f.value)"
              >
                NCD {{ f.value }}
              </view>
            </view>

            <!-- 软权益快添 -->
            <view class="mt-2.5 border-t border-line pt-2">
              <text class="ot-ed-label">附赠洗车 / 代驾 / 保养券（方便日常打卡核销）</text>
              <view v-if="initialPerks.length" class="mb-1.5 flex flex-wrap gap-1.5">
                <view
                  v-for="(pk, i) in initialPerks"
                  :key="pk.id"
                  class="flex items-center gap-1 rounded bg-fill px-2 py-1 text-11px"
                >
                  <text>{{ pk.label }} ×{{ pk.totalCount }}</text>
                  <view class="i-carbon-close cursor-pointer text-muted" @click="initialPerks.splice(i, 1)" />
                </view>
              </view>
              <view class="flex items-center gap-1.5">
                <input v-model="perkLabelInput" class="ot-ed-input flex-1" placeholder="如：免费代驾 / 洗车券">
                <input v-model="perkCountInput" class="ot-ed-input ot-mono w-13 text-center" type="number">
                <wd-button size="small" @click="addInitialPerk">
                  + 权益
                </wd-button>
              </view>
            </view>
          </view>

          <!-- 到期提醒与防背刺设置 -->
          <view class="mb-3 border border-line rounded-12px p-3">
            <view class="mb-2 flex items-center justify-between">
              <text class="text-13px font-600">到期与询价提醒</text>
              <picker mode="time" :value="form.remindTime" @change="(e: any) => (form.remindTime = e.detail.value)">
                <view class="ot-mono flex cursor-pointer items-center gap-1 text-12px text-muted">
                  <view class="i-carbon-time" />
                  <text>{{ form.remindTime }}</text>
                </view>
              </picker>
            </view>
            <view class="flex flex-wrap gap-1.5">
              <view
                v-for="ro in REMIND_OPTIONS"
                :key="ro.days"
                class="ot-ed-mini-chip"
                :class="{ 'is-active': form.remindDays.includes(ro.days) }"
                @click="toggleRemindDay(ro.days)"
              >
                {{ ro.label }}
              </view>
            </view>

            <!-- 首期特惠防刺客开关 -->
            <view class="mt-2.5 flex items-center justify-between border-t border-line pt-2.5">
              <view>
                <text class="block text-12px font-500">首年/首月特惠刺客价预警</text>
                <text class="block text-11px text-muted">如云服务器首年 ¥68 次年暴涨至 ¥680</text>
              </view>
              <wd-switch v-model="form.isPromo" size="18px" />
            </view>
            <view v-if="form.isPromo" class="mt-2">
              <text class="ot-ed-label">下期恢复原价 ({{ form.currency }}，用于暴涨预警与现金流测算)</text>
              <input v-model="form.regularPriceYuan" class="ot-ed-input ot-mono" type="digit" placeholder="如 680">
            </view>
          </view>

          <!-- 折叠更多：扣款方式、退订指引、备注 -->
          <view class="mb-2">
            <view class="flex cursor-pointer items-center gap-1 text-12px text-muted" @click="showAdvanced = !showAdvanced">
              <view :class="showAdvanced ? 'i-carbon-chevron-down' : 'i-carbon-chevron-right'" />
              <text>扣款渠道、退订链接与备注（选填）</text>
            </view>
            <view v-if="showAdvanced" class="mt-2 flex flex-col gap-2 border border-line rounded-12px p-3">
              <view class="grid grid-cols-2 gap-2">
                <view>
                  <text class="ot-ed-label">扣款渠道</text>
                  <input v-model="form.paymentMethod" class="ot-ed-input" placeholder="如：微信自动扣费 / 招行信用卡">
                </view>
                <view>
                  <text class="ot-ed-label">客服 / 报案电话</text>
                  <input v-model="form.insurerPhone" class="ot-ed-input ot-mono" placeholder="选填">
                </view>
              </view>
              <view>
                <text class="ot-ed-label">退订路径或续费网址</text>
                <input v-model="form.cancelUrl" class="ot-ed-input" placeholder="如 https://... 或 App Store → 订阅">
              </view>
              <view>
                <text class="ot-ed-label">备注</text>
                <input v-model="form.note" class="ot-ed-input" placeholder="长期备注信息">
              </view>
            </view>
          </view>
        </view>
      </scroll-view>

      <!-- 底部操作栏 -->
      <view class="flex shrink-0 flex-wrap items-center justify-between gap-2 border-t border-line px-4 py-3">
        <view v-if="!editingSub && form.status !== 'trial'" class="flex items-center gap-1.5 text-12px text-muted">
          <wd-switch v-model="form.recordFirstPeriod" size="18px" />
          <text>同步记入首期历史账单</text>
        </view>
        <view v-else />
        <view class="ml-auto flex shrink-0 items-center gap-2">
          <wd-button plain size="medium" @click="close">
            取消
          </wd-button>
          <wd-button type="primary" size="medium" :loading="saving" @click="submit">
            {{ editingSub ? '保存修改' : '创建项目' }}
          </wd-button>
        </view>
      </view>
    </view>
  </wd-popup>
</template>

<style lang="scss" scoped>
.ot-ed-modal {
  display: flex;
  flex-direction: column;
  width: 100%;
  max-height: 88vh;
  box-sizing: border-box;
}

.ot-ed-scroll {
  width: 100%;
  max-height: calc(88vh - 124px);
  box-sizing: border-box;
}
.ot-ed-scene {
  display: flex;
  flex-direction: column;
  align-items: center;
  gap: 2px;
  padding: 8px 4px;
  border-radius: 10px;
  background: var(--ot-fill);
  border: 1px solid var(--ot-border);
  cursor: pointer;

  &.is-active {
    color: var(--wot-color-theme);
    border-color: var(--wot-color-theme);
    background: rgba(79, 110, 247, 0.08);
  }
}

.ot-ed-brand {
  display: inline-flex;
  align-items: center;
  gap: 5px;
  height: 28px;
  padding: 0 10px;
  margin-right: 6px;
  border-radius: 999px;
  font-size: 12px;
  color: var(--ot-text-2);
  background: var(--ot-fill);
  border: 1px solid var(--ot-border);
  cursor: pointer;
}

.ot-ed-label {
  display: block;
  margin-bottom: 4px;
  font-size: 11px;
  color: var(--ot-text-3);
}

.ot-ed-input,
.ot-ed-picker {
  display: flex;
  align-items: center;
  justify-content: space-between;
  width: 100%;
  height: 36px;
  padding: 0 10px;
  box-sizing: border-box;
  border-radius: 8px;
  font-size: 13px;
  color: var(--ot-text);
  background: var(--ot-fill);
  border: 1px solid var(--ot-border);
}

.ot-ed-mini-chip {
  padding: 2px 9px;
  border-radius: 999px;
  font-size: 11px;
  color: var(--ot-text-2);
  background: var(--ot-fill);
  border: 1px solid var(--ot-border);
  cursor: pointer;

  &.is-active {
    color: #fff;
    background: var(--wot-color-theme);
    border-color: var(--wot-color-theme);
  }
}
</style>
