<script lang="ts" setup>
import type { IRenewPayload, ISubRecord, ISubRecordInput, ISubscription } from '@/api/subscription'
import type { BreakdownItem, PerkItem, QuoteDraft } from '../calc'
import { toast } from '@/utils/common'
import { addDays, addMonths, today as localToday } from '../../datecalc/date'
import {
  advanceCycle,
  centsToYuan,
  coverageDays,
  formatCents,
  getRateToCny,
  periodEndFromNextDue,
  yuanToCents,
} from '../calc'
import { CAR_INSURERS, NCD_FACTORS } from '../presets'

export type RecordModalMode = 'renew' | 'backfill' | 'edit'

const props = defineProps<{
  visible: boolean
  mode: RecordModalMode
  sub: ISubscription | null
  editingRecord: ISubRecord | null
  /** 比价沙盒选定转正时传入的报价 */
  prefillQuote: QuoteDraft | null
  /** 用于对比涨跌幅的上一期记录 */
  referenceRecord: ISubRecord | null
  usdRates?: Record<string, number>
  saving?: boolean
}>()

const emit = defineEmits<{
  'update:visible': [val: boolean]
  'submitRenew': [payload: IRenewPayload]
  'submitBackfill': [payload: ISubRecordInput]
  'submitEdit': [recordId: number, payload: ISubRecordInput]
}>()

const form = reactive({
  periodStart: '',
  periodEnd: '',
  nextDueDate: '',
  paidDate: '',
  vendor: '',
  insurerPhone: '',
  // 普通模式金额
  grossYuan: '',
  discountYuan: '0',
  rebateYuan: '0',
  // 车险分项金额
  useCarBreakdown: false,
  compulsoryYuan: '760',
  taxYuan: '0',
  commercialYuan: '',
  coverageDetail: '车损 + 三者300万 + 医保外用药',
  // 返现状态与汇率
  rebatePending: false,
  fxRateStr: '',
  // 归因元数据
  claimCountStr: '0',
  ncdFactorStr: '0.85',
  policyNo: '',
  insuredPerson: '',
  termCurrentStr: '',
  termTotalStr: '',
  note: '',
})

const perks = ref<PerkItem[]>([])
const newPerkLabel = ref('')
const newPerkTotal = ref('3')

const isCar = computed(() => props.sub?.preset === 'car_ins')
const isInsurance = computed(() => props.sub?.preset === 'insurance')
const isForeign = computed(() => props.sub && props.sub.currency !== 'CNY')

watch(() => props.visible, (open) => {
  if (!open || !props.sub)
    return
  const sub = props.sub
  const nowYmd = localToday()

  if (props.mode === 'edit' && props.editingRecord) {
    const rec = props.editingRecord
    form.periodStart = rec.periodStart
    form.periodEnd = rec.periodEnd
    form.nextDueDate = sub.nextDueDate
    form.paidDate = rec.paidDate
    form.vendor = rec.vendor || sub.vendor
    form.insurerPhone = sub.insurerPhone || ''

    const comp = rec.breakdown?.find(b => b.key === 'compulsory')
    const tax = rec.breakdown?.find(b => b.key === 'tax')
    const comm = rec.breakdown?.find(b => b.key === 'commercial')
    if (sub.preset === 'car_ins' && (comp || comm)) {
      form.useCarBreakdown = true
      form.compulsoryYuan = comp ? String(centsToYuan(comp.amountCents)) : '0'
      form.taxYuan = tax ? String(centsToYuan(tax.amountCents)) : '0'
      form.commercialYuan = comm ? String(centsToYuan(comm.amountCents)) : '0'
      form.coverageDetail = comm?.detail || '车损 + 三者300万 + 医保外用药'
    }
    else {
      form.useCarBreakdown = false
      form.grossYuan = String(centsToYuan(rec.grossCents))
    }

    form.discountYuan = String(centsToYuan(rec.discountCents))
    form.rebateYuan = String(centsToYuan(rec.rebateCents))
    form.rebatePending = rec.rebatePending
    form.fxRateStr = rec.fxRateToCny ? String(rec.fxRateToCny) : ''
    form.claimCountStr = rec.meta?.claimCount !== undefined ? String(rec.meta.claimCount) : ''
    form.ncdFactorStr = rec.meta?.ncdFactor !== undefined ? String(rec.meta.ncdFactor) : ''
    form.policyNo = rec.meta?.policyNo || ''
    form.insuredPerson = rec.meta?.insuredPerson || ''
    form.termCurrentStr = rec.meta?.termCurrent ? String(rec.meta.termCurrent) : ''
    form.termTotalStr = rec.meta?.termTotal ? String(rec.meta.termTotal) : ''
    form.note = rec.note || ''
    perks.value = (rec.perks || []).map(p => ({ ...p }))
    return
  }

  // renew 或 backfill 初始化
  if (props.mode === 'renew') {
    const start = sub.nextDueDate
    const nextDue = advanceCycle(start, sub.cycleUnit, sub.cycleCount, sub.anchorDay)
    form.periodStart = start
    form.nextDueDate = nextDue
    form.periodEnd = periodEndFromNextDue(start, nextDue)
    form.paidDate = nowYmd
  }
  else {
    // backfill 默认往前推一周期，方便直接补录上一年车险
    const prevStart = sub.cycleUnit === 'year'
      ? addMonths(sub.currentStart, -12 * sub.cycleCount)
      : sub.cycleUnit === 'month'
        ? addMonths(sub.currentStart, -sub.cycleCount)
        : addDays(sub.currentStart, -(sub.cycleUnit === 'week' ? 7 : 1) * sub.cycleCount)
    form.periodStart = prevStart
    const endNext = advanceCycle(form.periodStart, sub.cycleUnit, sub.cycleCount, sub.anchorDay)
    form.periodEnd = periodEndFromNextDue(form.periodStart, endNext)
    form.paidDate = form.periodStart
    form.nextDueDate = sub.nextDueDate
  }

  // 若来自比价沙盒选定方案，优先填入报价数据
  if (props.prefillQuote) {
    const q = props.prefillQuote
    form.vendor = q.vendor
    const presetIns = CAR_INSURERS.find(i => q.vendor.includes(i.shortName))
    form.insurerPhone = presetIns?.phone || sub.insurerPhone || ''
    form.useCarBreakdown = true
    form.compulsoryYuan = String(centsToYuan(q.compulsoryCents))
    form.taxYuan = String(centsToYuan(q.taxCents))
    form.commercialYuan = String(centsToYuan(q.commercialCents))
    form.discountYuan = String(centsToYuan(q.discountCents))
    form.rebateYuan = String(centsToYuan(q.rebateCents))
    form.coverageDetail = q.coverageNote || '车损 + 三者300万 + 医保外用药'
    form.rebatePending = q.rebateCents > 0
    perks.value = q.perksSummary
      ? [{ id: `pk-${Date.now()}`, label: q.perksSummary, deductNet: false, totalCount: 1, usedCount: 0 }]
      : []
  }
  else {
    form.vendor = sub.vendor || ''
    form.insurerPhone = sub.insurerPhone || ''
    form.useCarBreakdown = sub.preset === 'car_ins'
    const defaultGross = sub.isPromo && sub.regularPriceCents > 0 && props.mode === 'renew'
      ? sub.regularPriceCents
      : sub.expectedGrossCents
    const defaultDiscountOrRebate = Math.max(0, defaultGross - (sub.isPromo && sub.regularPriceCents > 0 && props.mode === 'renew' ? sub.regularPriceCents : sub.expectedNetCents))
    form.grossYuan = defaultGross ? String(centsToYuan(defaultGross)) : ''
    form.compulsoryYuan = '760'
    form.taxYuan = '0'
    form.commercialYuan = defaultGross > 76000 ? String(centsToYuan(defaultGross - 76000)) : ''
    form.discountYuan = '0'
    form.rebateYuan = defaultDiscountOrRebate ? String(centsToYuan(defaultDiscountOrRebate)) : '0'
    form.rebatePending = false
    perks.value = []
  }

  form.fxRateStr = sub.currency !== 'CNY' ? getRateToCny(sub.currency, props.usdRates).toFixed(4) : ''
  form.claimCountStr = sub.preset === 'car_ins' ? '0' : ''
  form.ncdFactorStr = sub.preset === 'car_ins' ? '0.85' : ''
  form.policyNo = ''
  form.insuredPerson = props.referenceRecord?.meta?.insuredPerson || ''
  form.termCurrentStr = props.referenceRecord?.meta?.termCurrent && props.mode === 'renew'
    ? String(props.referenceRecord.meta.termCurrent + 1)
    : ''
  form.termTotalStr = props.referenceRecord?.meta?.termTotal ? String(props.referenceRecord.meta.termTotal) : ''
  form.note = ''
})

function onPeriodStartChange(e: any) {
  const val = e.detail.value as string
  form.periodStart = val
  if (props.sub) {
    const next = advanceCycle(val, props.sub.cycleUnit, props.sub.cycleCount, props.sub.anchorDay)
    if (props.mode === 'renew')
      form.nextDueDate = next
    form.periodEnd = periodEndFromNextDue(val, next)
  }
}

function selectInsurer(name: string, phone: string) {
  form.vendor = name
  if (!form.insurerPhone)
    form.insurerPhone = phone
}

const computedGrossCents = computed(() => {
  if (form.useCarBreakdown) {
    return yuanToCents(form.compulsoryYuan) + yuanToCents(form.taxYuan) + yuanToCents(form.commercialYuan)
  }
  return yuanToCents(form.grossYuan)
})

const computedDiscountCents = computed(() => yuanToCents(form.discountYuan))
const computedRebateCents = computed(() => yuanToCents(form.rebateYuan))
const computedNetCents = computed(() =>
  Math.max(0, computedGrossCents.value - computedDiscountCents.value - computedRebateCents.value),
)

const computedDailyCents = computed(() => {
  if (!form.periodStart || !form.periodEnd)
    return 0
  return Math.round(computedNetCents.value / coverageDays(form.periodStart, form.periodEnd))
})

const yoyCompare = computed(() => {
  const ref = props.referenceRecord
  if (!ref || ref.netCents <= 0 || computedNetCents.value <= 0)
    return null
  if (props.mode === 'edit' && props.editingRecord?.id === ref.id)
    return null
  const delta = computedNetCents.value - ref.netCents
  const pct = Number(((delta / ref.netCents) * 100).toFixed(1))
  return { delta, pct, refNet: ref.netCents, refVendor: ref.vendor }
})

function addPerk() {
  const label = newPerkLabel.value.trim()
  if (!label)
    return toast('请输入附赠权益名称')
  const totalCount = Math.max(1, Math.floor(Number(newPerkTotal.value) || 1))
  perks.value.push({
    id: `pk-${Date.now().toString(36)}`,
    label,
    deductNet: false,
    totalCount,
    usedCount: 0,
  })
  newPerkLabel.value = ''
  newPerkTotal.value = '3'
}

function removePerk(idx: number) {
  perks.value.splice(idx, 1)
}

function close() {
  emit('update:visible', false)
}

function submit() {
  if (!props.sub)
    return
  if (!form.periodStart || !form.periodEnd)
    return toast('请选择生效起止日期')
  if (form.periodEnd < form.periodStart)
    return toast('止期不能早于起期')

  const breakdown: BreakdownItem[] | undefined = form.useCarBreakdown
    ? [
        { key: 'compulsory', label: '交强险', amountCents: yuanToCents(form.compulsoryYuan) },
        { key: 'tax', label: '车船税', amountCents: yuanToCents(form.taxYuan) },
        { key: 'commercial', label: '商业险', amountCents: yuanToCents(form.commercialYuan), detail: form.coverageDetail.trim() },
      ]
    : undefined

  const meta = {
    ...(form.claimCountStr !== '' ? { claimCount: Math.max(0, Math.floor(Number(form.claimCountStr) || 0)) } : {}),
    ...(form.ncdFactorStr !== '' && Number(form.ncdFactorStr) > 0 ? { ncdFactor: Number(form.ncdFactorStr) } : {}),
    ...(form.policyNo.trim() ? { policyNo: form.policyNo.trim() } : {}),
    ...(form.insuredPerson.trim() ? { insuredPerson: form.insuredPerson.trim() } : {}),
    ...(Number(form.termCurrentStr) > 0 ? { termCurrent: Math.floor(Number(form.termCurrentStr)) } : {}),
    ...(Number(form.termTotalStr) > 0 ? { termTotal: Math.floor(Number(form.termTotalStr)) } : {}),
  }

  const basePayload: ISubRecordInput = {
    periodStart: form.periodStart,
    periodEnd: form.periodEnd,
    paidDate: form.paidDate || form.periodStart,
    currency: props.sub.currency,
    vendor: form.vendor.trim(),
    grossCents: computedGrossCents.value,
    discountCents: computedDiscountCents.value,
    rebateCents: computedRebateCents.value,
    netCents: computedNetCents.value,
    rebatePending: form.rebatePending && computedRebateCents.value > 0,
    ...(isForeign.value && Number(form.fxRateStr) > 0 ? { fxRateToCny: Number(form.fxRateStr) } : {}),
    breakdown,
    perks: perks.value,
    meta,
    note: form.note.trim(),
  }

  if (props.mode === 'renew') {
    emit('submitRenew', {
      ...basePayload,
      nextDueDate: form.nextDueDate || advanceCycle(form.periodStart, props.sub.cycleUnit, props.sub.cycleCount, props.sub.anchorDay),
      insurerPhone: form.insurerPhone.trim(),
      clearQuotes: true,
    })
  }
  else if (props.mode === 'backfill') {
    emit('submitBackfill', basePayload)
  }
  else if (props.mode === 'edit' && props.editingRecord) {
    emit('submitEdit', props.editingRecord.id, basePayload)
  }
}

const modalTitle = computed(() => {
  if (props.mode === 'renew')
    return props.sub?.preset === 'car_ins' ? '确认本期续保并入账' : '确认本期续费'
  if (props.mode === 'backfill')
    return '补录往期历史账单'
  return '编辑账期记录'
})
</script>

<template>
  <wd-popup
    :model-value="visible"
    position="center"
    :z-index="1100"
    custom-style="width: min(94vw, 540px); border-radius: 16px; overflow: hidden;"
    @close="close"
  >
    <view v-if="sub" class="ot-rm-modal bg-card text-main">
      <!-- 顶栏 -->
      <view class="flex shrink-0 items-center justify-between gap-2 border-b border-line px-4 py-3">
        <view class="min-w-0 flex flex-1 items-baseline gap-2">
          <text class="shrink-0 text-16px font-600">{{ modalTitle }}</text>
          <text class="min-w-0 truncate text-12px text-muted">{{ sub.title }}</text>
        </view>
        <view class="i-carbon-close shrink-0 cursor-pointer p-1 text-18px text-muted" @click="close" />
      </view>

      <scroll-view scroll-y class="ot-rm-scroll">
        <view class="box-border px-4 py-3">
          <!-- 实时净支出 & 同比涨跌预览卡 -->
          <view class="mb-3 rounded-12px bg-fill p-3">
            <view class="flex flex-wrap items-baseline justify-between gap-1">
              <text class="text-12px text-muted">本期实际净支出（账面 - 立减 - 返现）</text>
              <text class="ot-mono text-22px text-primary font-700">{{ formatCents(computedNetCents, sub.currency) }}</text>
            </view>
            <view class="mt-1 flex flex-wrap items-center justify-between gap-2 text-12px">
              <text class="ot-mono text-muted">折合日均 {{ formatCents(computedDailyCents, sub.currency, true) }}/天</text>
              <text
                v-if="yoyCompare"
                class="ot-mono font-600"
                :class="yoyCompare.delta <= 0 ? 'text-emerald-600' : 'text-orange-500'"
              >
                {{ yoyCompare.delta <= 0 ? `↓ 比上期省 ${formatCents(Math.abs(yoyCompare.delta), sub.currency)} (${yoyCompare.pct}%)` : `↑ 比上期涨 ${formatCents(yoyCompare.delta, sub.currency)} (+${yoyCompare.pct}%)` }}
              </text>
            </view>
          </view>

          <!-- 服务商 / 承保保司 -->
          <view class="mb-3">
            <text class="ot-rm-label">{{ isCar ? '本期承保保司 / 渠道' : '本期服务商 / 渠道' }}</text>
            <view v-if="isCar" class="mb-1.5 flex flex-wrap gap-1.5">
              <view
                v-for="ins in CAR_INSURERS.slice(0, 6)"
                :key="ins.name"
                class="ot-rm-chip"
                :class="{ 'is-active': form.vendor === ins.name }"
                @click="selectInsurer(ins.name, ins.phone)"
              >
                {{ ins.shortName }}
              </view>
            </view>
            <input v-model="form.vendor" class="ot-rm-input" :placeholder="isCar ? '如：平安车险（支付宝直销）' : '服务商名称'">
          </view>

          <!-- 账期与付款日期 -->
          <view class="grid grid-cols-2 mb-3 gap-2.5">
            <view>
              <text class="ot-rm-label">生效起期</text>
              <picker mode="date" :value="form.periodStart" @change="onPeriodStartChange">
                <view class="ot-rm-picker ot-mono">
                  <text>{{ form.periodStart || '选择日期' }}</text>
                  <view class="i-carbon-calendar text-muted" />
                </view>
              </picker>
            </view>
            <view>
              <text class="ot-rm-label">终止止期</text>
              <picker mode="date" :value="form.periodEnd" @change="(e: any) => (form.periodEnd = e.detail.value)">
                <view class="ot-rm-picker ot-mono">
                  <text>{{ form.periodEnd || '选择日期' }}</text>
                  <view class="i-carbon-calendar text-muted" />
                </view>
              </picker>
            </view>
            <view>
              <text class="ot-rm-label">实际付款日（可早于起保日）</text>
              <picker mode="date" :value="form.paidDate" @change="(e: any) => (form.paidDate = e.detail.value)">
                <view class="ot-rm-picker ot-mono">
                  <text>{{ form.paidDate || '选择日期' }}</text>
                  <view class="i-carbon-calendar text-muted" />
                </view>
              </picker>
            </view>
            <view v-if="mode === 'renew'">
              <text class="ot-rm-label">顺延后下次到期日</text>
              <picker mode="date" :value="form.nextDueDate" @change="(e: any) => (form.nextDueDate = e.detail.value)">
                <view class="ot-rm-picker ot-mono">
                  <text>{{ form.nextDueDate || '选择日期' }}</text>
                  <view class="i-carbon-calendar text-muted" />
                </view>
              </picker>
            </view>
          </view>

          <!-- 金额拆解区 -->
          <view class="mb-3 border border-line rounded-12px p-3">
            <view class="mb-2 flex items-center justify-between">
              <text class="text-13px font-600">费用与返现明细 ({{ sub.currency }})</text>
              <view v-if="isCar" class="flex items-center gap-1 text-12px text-muted" @click="form.useCarBreakdown = !form.useCarBreakdown">
                <text>{{ form.useCarBreakdown ? '按险种拆填' : '合并填总额' }}</text>
                <view class="i-carbon-arrows-vertical text-primary" />
              </view>
            </view>

            <template v-if="form.useCarBreakdown">
              <view class="grid grid-cols-3 gap-2">
                <view>
                  <text class="ot-rm-label">交强险</text>
                  <input v-model="form.compulsoryYuan" class="ot-rm-input ot-mono" type="digit" placeholder="760">
                </view>
                <view>
                  <text class="ot-rm-label">车船税</text>
                  <input v-model="form.taxYuan" class="ot-rm-input ot-mono" type="digit" placeholder="0">
                </view>
                <view>
                  <text class="ot-rm-label">商业险</text>
                  <input v-model="form.commercialYuan" class="ot-rm-input ot-mono" type="digit" placeholder="2800">
                </view>
              </view>
              <view class="mt-2">
                <text class="ot-rm-label">商业险投保险种简述</text>
                <input v-model="form.coverageDetail" class="ot-rm-input" placeholder="如：车损 + 三者300万 + 医保外用药">
              </view>
            </template>
            <template v-else>
              <view>
                <text class="ot-rm-label">账面原价 / 保单总额</text>
                <input v-model="form.grossYuan" class="ot-rm-input ot-mono" type="digit" placeholder="0.00">
              </view>
            </template>

            <view class="grid grid-cols-2 mt-2 gap-2">
              <view>
                <text class="ot-rm-label">官方立减 / 优惠券</text>
                <input v-model="form.discountYuan" class="ot-rm-input ot-mono" type="digit" placeholder="0">
              </view>
              <view>
                <text class="ot-rm-label">返现 / 油卡京东卡 / 拆卖回血</text>
                <input v-model="form.rebateYuan" class="ot-rm-input ot-mono" type="digit" placeholder="0">
              </view>
            </view>

            <!-- 返现待到账追踪开关 -->
            <view v-if="computedRebateCents > 0" class="mt-2.5 flex items-center justify-between rounded-8px bg-amber-500/10 px-2.5 py-2">
              <view class="min-w-0 pr-2">
                <text class="block text-12px text-amber-700 font-600 dark:text-amber-400">返现尚未到账（待追讨提醒）</text>
                <text class="block text-11px text-muted">开启后挂起待到账状态，7 天未确认将自动发通知提醒</text>
              </view>
              <wd-switch v-model="form.rebatePending" size="20px" />
            </view>

            <view v-if="isForeign" class="mt-2">
              <text class="ot-rm-label">锁定入账汇率 (1 {{ sub.currency }} = ? CNY)</text>
              <input v-model="form.fxRateStr" class="ot-rm-input ot-mono" type="digit" placeholder="7.25">
            </view>
          </view>

          <!-- 车险 / 家庭险 涨跌归因与保单信息 -->
          <view v-if="isCar || isInsurance" class="mb-3 border border-line rounded-12px p-3">
            <text class="mb-2 block text-13px font-600">{{ isCar ? '保费涨跌归因与保单信息（选填）' : '被保人与缴费进度（选填）' }}</text>

            <template v-if="isCar">
              <view class="grid grid-cols-2 gap-2">
                <view>
                  <text class="ot-rm-label">上年出险次数</text>
                  <input v-model="form.claimCountStr" class="ot-rm-input ot-mono" type="number" placeholder="0">
                </view>
                <view>
                  <text class="ot-rm-label">商业险 NCD 折扣系数</text>
                  <input v-model="form.ncdFactorStr" class="ot-rm-input ot-mono" type="digit" placeholder="0.85">
                </view>
              </view>
              <view class="mt-1.5 flex flex-wrap gap-1">
                <view
                  v-for="f in NCD_FACTORS.slice(0, 5)"
                  :key="f.value"
                  class="ot-rm-chip text-11px!"
                  :class="{ 'is-active': Number(form.ncdFactorStr) === f.value }"
                  @click="form.ncdFactorStr = String(f.value)"
                >
                  {{ f.value }}
                </view>
              </view>
              <view class="grid grid-cols-2 mt-2 gap-2">
                <view>
                  <text class="ot-rm-label">保单号</text>
                  <input v-model="form.policyNo" class="ot-rm-input ot-mono" placeholder="选填">
                </view>
                <view v-if="mode === 'renew'">
                  <text class="ot-rm-label">理赔报案电话</text>
                  <input v-model="form.insurerPhone" class="ot-rm-input ot-mono" placeholder="如 95511">
                </view>
              </view>
            </template>

            <template v-else>
              <view class="grid grid-cols-3 gap-2">
                <view>
                  <text class="ot-rm-label">被保人</text>
                  <input v-model="form.insuredPerson" class="ot-rm-input" placeholder="如 本人/妈妈">
                </view>
                <view>
                  <text class="ot-rm-label">当前第几期</text>
                  <input v-model="form.termCurrentStr" class="ot-rm-input ot-mono" type="number" placeholder="如 5">
                </view>
                <view>
                  <text class="ot-rm-label">总缴费期数</text>
                  <input v-model="form.termTotalStr" class="ot-rm-input ot-mono" type="number" placeholder="如 20">
                </view>
              </view>
            </template>
          </view>

          <!-- 附赠软权益核销清单（洗车/代驾/保养券） -->
          <view class="mb-3 border border-line rounded-12px p-3">
            <text class="mb-1 block text-13px font-600">附赠软权益打卡清单（洗车/代驾/保养券等，选填）</text>
            <text class="mb-2 block text-11px text-muted">不扣减现金净保费，保存后可在详情页随用随点 +1 核销</text>

            <view v-if="perks.length" class="mb-2 flex flex-col gap-1.5">
              <view v-for="(pk, idx) in perks" :key="pk.id" class="flex items-center justify-between rounded-8px bg-fill px-2.5 py-1.5 text-12px">
                <text class="text-main">{{ pk.label }}（共 {{ pk.totalCount }} 次，已用 {{ pk.usedCount }} 次）</text>
                <view class="i-carbon-close cursor-pointer text-muted hover:text-red-500" @click="removePerk(idx)" />
              </view>
            </view>

            <view class="flex items-center gap-1.5">
              <input v-model="newPerkLabel" class="ot-rm-input min-w-0 flex-1" placeholder="如：免费代驾 / 精洗车券">
              <input v-model="newPerkTotal" class="ot-rm-input ot-mono w-14 shrink-0 text-center" type="number" placeholder="次数">
              <text class="shrink-0 text-12px text-muted">次</text>
              <wd-button size="small" class="shrink-0" @click="addPerk">
                添加
              </wd-button>
            </view>
          </view>

          <!-- 备注 -->
          <view class="mb-2">
            <text class="ot-rm-label">本期备注</text>
            <input v-model="form.note" class="ot-rm-input" placeholder="如：含代驾包、业务员小王微信返现">
          </view>
        </view>
      </scroll-view>

      <!-- 底栏 -->
      <view class="flex shrink-0 items-center justify-end gap-2 border-t border-line px-4 py-3">
        <wd-button plain size="medium" @click="close">
          取消
        </wd-button>
        <wd-button type="primary" size="medium" :loading="saving" @click="submit">
          保存记录
        </wd-button>
      </view>
    </view>
  </wd-popup>
</template>

<style lang="scss" scoped>
.ot-rm-modal {
  display: flex;
  flex-direction: column;
  width: 100%;
  max-height: 88vh;
  box-sizing: border-box;
}

.ot-rm-scroll {
  width: 100%;
  max-height: calc(88vh - 116px);
  box-sizing: border-box;
}
.ot-rm-label {
  display: block;
  margin-bottom: 4px;
  font-size: 11px;
  color: var(--ot-text-3);
}

.ot-rm-input,
.ot-rm-picker {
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

.ot-rm-chip {
  padding: 2px 9px;
  border-radius: 999px;
  font-size: 12px;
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
