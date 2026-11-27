<script lang="ts" setup>
import type { ISubRecord, ISubscription } from '@/api/subscription'
import type { QuoteDraft } from '../calc'
import { confirmDelete, toast } from '@/utils/common'
import { centsToYuan, formatCents, yuanToCents } from '../calc'
import { CAR_INSURERS } from '../presets'

const props = defineProps<{
  visible: boolean
  sub: ISubscription | null
  latestRecord: ISubRecord | null
  lowestNetCents: number | null
}>()

const emit = defineEmits<{
  'update:visible': [val: boolean]
  'saveQuotes': [quotes: QuoteDraft[]]
  'pickQuote': [quote: QuoteDraft]
}>()

const quotes = ref<QuoteDraft[]>([])
const saving = ref(false)

// 新增/编辑单条报价表单
const editingQuoteId = ref<string | null>(null)
const form = reactive({
  vendor: '',
  compulsoryYuan: '950',
  taxYuan: '0',
  commercialYuan: '',
  discountYuan: '0',
  rebateYuan: '',
  coverageNote: '车损 + 三者300万 + 医保外用药',
  perksSummary: '',
})

watch(() => props.visible, (open) => {
  if (open && props.sub) {
    quotes.value = (props.sub.quotes || []).map(q => ({ ...q }))
    resetForm()
  }
})

function resetForm() {
  editingQuoteId.value = null
  form.vendor = ''
  // 默认沿用上期交强和车船税方便快速录入
  const comp = props.latestRecord?.breakdown?.find(b => b.key === 'compulsory')
  const tax = props.latestRecord?.breakdown?.find(b => b.key === 'tax')
  form.compulsoryYuan = comp ? String(centsToYuan(comp.amountCents)) : '760'
  form.taxYuan = tax ? String(centsToYuan(tax.amountCents)) : '0'
  form.commercialYuan = ''
  form.discountYuan = '0'
  form.rebateYuan = ''
  form.coverageNote = '车损 + 三者300万 + 医保外用药'
  form.perksSummary = ''
}

const previewGrossCents = computed(() =>
  yuanToCents(form.compulsoryYuan) + yuanToCents(form.taxYuan) + yuanToCents(form.commercialYuan),
)

const previewNetCents = computed(() =>
  Math.max(0, previewGrossCents.value - yuanToCents(form.discountYuan) - yuanToCents(form.rebateYuan)),
)

const sortedQuotes = computed(() =>
  [...quotes.value].sort((a, b) => a.netCents - b.netCents),
)

function editQuote(q: QuoteDraft) {
  editingQuoteId.value = q.id
  form.vendor = q.vendor
  form.compulsoryYuan = q.compulsoryCents ? String(centsToYuan(q.compulsoryCents)) : '0'
  form.taxYuan = q.taxCents ? String(centsToYuan(q.taxCents)) : '0'
  form.commercialYuan = q.commercialCents ? String(centsToYuan(q.commercialCents)) : ''
  form.discountYuan = q.discountCents ? String(centsToYuan(q.discountCents)) : '0'
  form.rebateYuan = q.rebateCents ? String(centsToYuan(q.rebateCents)) : ''
  form.coverageNote = q.coverageNote || ''
  form.perksSummary = q.perksSummary || ''
}

function upsertLocalQuote() {
  if (!form.vendor.trim())
    return toast('请填写或选择报价保司')
  if (previewGrossCents.value <= 0)
    return toast('请填写保费金额')

  const item: QuoteDraft = {
    id: editingQuoteId.value || `q-${Date.now().toString(36)}`,
    vendor: form.vendor.trim(),
    compulsoryCents: yuanToCents(form.compulsoryYuan),
    taxCents: yuanToCents(form.taxYuan),
    commercialCents: yuanToCents(form.commercialYuan),
    discountCents: yuanToCents(form.discountYuan),
    rebateCents: yuanToCents(form.rebateYuan),
    netCents: previewNetCents.value,
    coverageNote: form.coverageNote.trim(),
    perksSummary: form.perksSummary.trim(),
    updatedAt: Math.floor(Date.now() / 1000),
  }

  const idx = quotes.value.findIndex(q => q.id === item.id)
  if (idx >= 0)
    quotes.value.splice(idx, 1, item)
  else
    quotes.value.push(item)

  resetForm()
  emit('saveQuotes', [...quotes.value])
}

function removeQuote(q: QuoteDraft) {
  confirmDelete('删除报价', `确定移除「${q.vendor}」的比价方案？`, () => {
    quotes.value = quotes.value.filter(x => x.id !== q.id)
    emit('saveQuotes', [...quotes.value])
  })
}

function close() {
  emit('update:visible', false)
}

function selectAndConvert(q: QuoteDraft) {
  saving.value = true
  emit('pickQuote', q)
  saving.value = false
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
    <view v-if="sub" class="ot-q-modal bg-card text-main">
      <!-- 标题栏 -->
      <view class="flex shrink-0 items-center justify-between gap-2 border-b border-line px-4 py-3">
        <view class="min-w-0 flex flex-1 items-baseline gap-2">
          <text class="shrink-0 text-16px font-600">续保多保司比价沙盒</text>
          <text class="min-w-0 truncate text-12px text-muted">{{ sub.title }}</text>
        </view>
        <view class="i-carbon-close shrink-0 cursor-pointer p-1 text-18px text-muted" @click="close" />
      </view>

      <scroll-view scroll-y class="ot-q-scroll">
        <view class="box-border px-4 py-3">
          <!-- 砍价底牌参考栏 -->
          <view class="mb-3 flex flex-wrap items-center gap-3 rounded-10px bg-fill px-3 py-2 text-12px">
            <view v-if="latestRecord">
              <text class="text-muted">上期净支出：</text>
              <text class="ot-mono text-main font-700">{{ formatCents(latestRecord.netCents, sub.currency) }}</text>
              <text v-if="latestRecord.vendor" class="ml-1 text-muted">({{ latestRecord.vendor }})</text>
            </view>
            <view v-if="lowestNetCents">
              <text class="text-muted">历史最低净价：</text>
              <text class="ot-mono text-emerald-600 font-700">{{ formatCents(lowestNetCents, sub.currency) }}</text>
            </view>
            <text v-if="!latestRecord && !lowestNetCents" class="text-muted">录入各保司账面价与业务员返点，自动按净成本排序</text>
          </view>

          <!-- 已录入的比价排名列表 -->
          <view v-if="sortedQuotes.length" class="mb-4 flex flex-col gap-2">
            <text class="text-12px text-muted font-600">报价净成本排行（由低到高）</text>
            <view
              v-for="(q, idx) in sortedQuotes"
              :key="q.id"
              class="ot-quote-card"
              :class="{ 'is-best': idx === 0 }"
            >
              <view class="flex items-start justify-between gap-2">
                <view class="min-w-0 flex-1">
                  <view class="flex flex-wrap items-center gap-1.5">
                    <text v-if="idx === 0" class="rounded bg-emerald-500 px-1.5 py-0.5 text-10px text-white font-600">最低净价</text>
                    <text class="text-14px font-600">{{ q.vendor }}</text>
                    <text
                      v-if="latestRecord"
                      class="ot-mono text-11px font-500"
                      :class="q.netCents <= latestRecord.netCents ? 'text-emerald-600' : 'text-orange-500'"
                    >
                      {{ q.netCents <= latestRecord.netCents ? `比上期省 ${formatCents(latestRecord.netCents - q.netCents)}` : `比上期涨 ${formatCents(q.netCents - latestRecord.netCents)}` }}
                    </text>
                  </view>
                  <view class="ot-mono mt-1 text-11px text-muted">
                    账面 {{ formatCents(q.compulsoryCents + q.taxCents + q.commercialCents) }}（交强 {{ centsToYuan(q.compulsoryCents) }} + 车船 {{ centsToYuan(q.taxCents) }} + 商业 {{ centsToYuan(q.commercialCents) }}）
                    <text v-if="q.discountCents + q.rebateCents > 0" class="text-emerald-600"> - 返利 {{ formatCents(q.discountCents + q.rebateCents) }}</text>
                  </view>
                  <text v-if="q.coverageNote" class="mt-0.5 block text-11px text-sub">险种：{{ q.coverageNote }}</text>
                  <text v-if="q.perksSummary" class="mt-0.5 block text-11px text-amber-600">赠品：{{ q.perksSummary }}</text>
                </view>

                <view class="shrink-0 text-right">
                  <text class="ot-mono block text-18px text-primary font-700">{{ formatCents(q.netCents) }}</text>
                  <text class="block text-10px text-muted">实际净支出</text>
                </view>
              </view>

              <view class="mt-2.5 flex items-center justify-end gap-2 border-t border-line pt-2">
                <view class="cursor-pointer text-12px text-muted hover:text-main" @click="editQuote(q)">
                  修改
                </view>
                <view class="cursor-pointer text-12px text-red-500" @click="removeQuote(q)">
                  移除
                </view>
                <wd-button size="small" type="primary" :loading="saving" @click="selectAndConvert(q)">
                  选定投保并入账
                </wd-button>
              </view>
            </view>
          </view>

          <!-- 添加/编辑报价表单 -->
          <view class="border border-line rounded-12px p-3">
            <view class="mb-2.5 flex items-center justify-between">
              <text class="text-13px font-600">{{ editingQuoteId ? '编辑报价方案' : '新增一家报价' }}</text>
              <text v-if="editingQuoteId" class="cursor-pointer text-12px text-primary" @click="resetForm">取消编辑</text>
            </view>

            <!-- 保司快捷选择 -->
            <view class="mb-2 flex flex-wrap gap-1.5">
              <view
                v-for="ins in CAR_INSURERS.slice(0, 6)"
                :key="ins.name"
                class="ot-ins-chip"
                :class="{ 'is-active': form.vendor === ins.name }"
                @click="form.vendor = ins.name"
              >
                {{ ins.shortName }}
              </view>
            </view>

            <view class="grid grid-cols-2 gap-2">
              <view class="col-span-2">
                <text class="mb-1 block text-11px text-muted">保司 / 渠道名称</text>
                <input v-model="form.vendor" class="ot-q-input" placeholder="如：平安支付宝直销 / 人保4S驻店">
              </view>
              <view>
                <text class="mb-1 block text-11px text-muted">交强险 (元)</text>
                <input v-model="form.compulsoryYuan" class="ot-q-input ot-mono" type="digit" placeholder="760">
              </view>
              <view>
                <text class="mb-1 block text-11px text-muted">车船税 (元，新能源填0)</text>
                <input v-model="form.taxYuan" class="ot-q-input ot-mono" type="digit" placeholder="0">
              </view>
              <view>
                <text class="mb-1 block text-11px text-muted">商业险报价 (元)</text>
                <input v-model="form.commercialYuan" class="ot-q-input ot-mono" type="digit" placeholder="如 2850">
              </view>
              <view>
                <text class="mb-1 block text-11px text-muted">现金返点 + 油卡折现 (元)</text>
                <input v-model="form.rebateYuan" class="ot-q-input ot-mono" type="digit" placeholder="如 450">
              </view>
              <view class="col-span-2">
                <text class="mb-1 block text-11px text-muted">险种组合备注</text>
                <input v-model="form.coverageNote" class="ot-q-input" placeholder="如：车损 + 三者300万 + 医保外">
              </view>
              <view class="col-span-2">
                <text class="mb-1 block text-11px text-muted">附赠软权益（洗车/代驾/补漆券等）</text>
                <input v-model="form.perksSummary" class="ot-q-input" placeholder="如：送 3 次代驾 + 6 次洗车 + 1 面补漆">
              </view>
            </view>

            <view class="mt-3 flex flex-wrap items-center justify-between gap-2">
              <view class="text-12px">
                <text class="text-muted">折算净保费：</text>
                <text class="ot-mono text-16px text-primary font-700">{{ formatCents(previewNetCents) }}</text>
                <text class="ml-1 text-11px text-muted">（账面 {{ formatCents(previewGrossCents) }}）</text>
              </view>
              <wd-button size="small" class="ml-auto shrink-0" @click="upsertLocalQuote">
                {{ editingQuoteId ? '更新此报价' : '+ 加入比价表' }}
              </wd-button>
            </view>
          </view>
        </view>
      </scroll-view>
    </view>
  </wd-popup>
</template>

<style lang="scss" scoped>
.ot-q-modal {
  display: flex;
  flex-direction: column;
  width: 100%;
  max-height: 88vh;
  box-sizing: border-box;
}

.ot-q-scroll {
  width: 100%;
  max-height: calc(88vh - 54px);
  box-sizing: border-box;
}
.ot-quote-card {
  padding: 12px;
  border-radius: 12px;
  background: var(--ot-fill);
  border: 1px solid var(--ot-border);

  &.is-best {
    border-color: #10b981;
    background: rgba(16, 185, 129, 0.06);
  }
}

.ot-ins-chip {
  padding: 3px 10px;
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

.ot-q-input {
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
</style>
