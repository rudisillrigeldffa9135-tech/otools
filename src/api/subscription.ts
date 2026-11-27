import type {
  BreakdownItem,
  CycleUnit,
  PerkItem,
  PresetType,
  PricingMode,
  QuoteDraft,
  RecordDomainMeta,
  RenewMode,
  SubStatus,
} from '@/pages-tools/sub/calc'
import { http } from '@/http/http'

export interface ISubscription {
  id: number
  preset: PresetType
  pricingMode: PricingMode
  renewMode: RenewMode
  cycleUnit: CycleUnit
  cycleCount: number
  anchorDay: number
  currency: string
  status: SubStatus
  startDate: string
  currentStart: string
  nextDueDate: string
  remindDays: number[]
  remindTime: string
  nextRemindAt: number | null
  whereisAssetId: number | null
  color: string
  pinned: boolean
  sort: number
  title: string
  emoji: string
  vendor: string
  subjectTag: string
  expectedGrossCents: number
  expectedNetCents: number
  regularPriceCents: number
  isPromo: boolean
  paymentMethod: string
  cancelUrl: string
  insurerPhone: string
  quotes: QuoteDraft[]
  note: string
  createdAt: number
  updatedAt: number
}

export interface ISubRecord {
  id: number
  subscriptionId: number
  periodStart: string
  periodEnd: string
  paidDate: string
  currency: string
  rebatePending: boolean
  vendor: string
  grossCents: number
  discountCents: number
  rebateCents: number
  netCents: number
  fxRateToCny?: number
  breakdown: BreakdownItem[]
  perks: PerkItem[]
  meta: RecordDomainMeta
  note: string
  createdAt: number
  updatedAt: number
}

export interface ISubOverview {
  subscriptions: ISubscription[]
  records: ISubRecord[]
}

export interface ISubRecordInput {
  periodStart?: string
  periodEnd?: string
  paidDate?: string
  currency?: string
  vendor?: string
  grossCents?: number
  discountCents?: number
  rebateCents?: number
  netCents?: number
  rebatePending?: boolean
  fxRateToCny?: number
  breakdown?: BreakdownItem[]
  perks?: PerkItem[]
  meta?: RecordDomainMeta
  note?: string
}

export interface ISubscriptionForm {
  title?: string
  emoji?: string
  preset?: PresetType
  pricingMode?: PricingMode
  renewMode?: RenewMode
  cycleUnit?: CycleUnit
  cycleCount?: number
  anchorDay?: number
  currency?: string
  status?: SubStatus
  startDate?: string
  currentStart?: string
  nextDueDate?: string
  remindDays?: number[]
  remindTime?: string
  whereisAssetId?: number | null
  color?: string
  pinned?: boolean
  sort?: number
  vendor?: string
  subjectTag?: string
  expectedGrossCents?: number
  expectedNetCents?: number
  regularPriceCents?: number
  isPromo?: boolean
  paymentMethod?: string
  cancelUrl?: string
  insurerPhone?: string
  quotes?: QuoteDraft[]
  note?: string
  /** 新建时若已支付当期费用，可一并创建首期历史记录 */
  initialRecord?: ISubRecordInput | null
}

export interface IRenewPayload extends ISubRecordInput {
  nextDueDate?: string
  insurerPhone?: string
  isPromo?: boolean
  clearQuotes?: boolean
}

function tz() {
  return new Date().getTimezoneOffset()
}

export function getSubOverview() {
  return http.get<ISubOverview>('/subscriptions')
}

export function createSubscription(data: ISubscriptionForm) {
  return http.post<{ subscription: ISubscription, initialRecord: ISubRecord | null }>('/subscriptions', {
    ...data,
    tzOffset: tz(),
  })
}

export function updateSubscription(id: number, data: ISubscriptionForm) {
  return http.put<ISubscription>(`/subscriptions/${id}`, {
    ...data,
    tzOffset: tz(),
  })
}

export function deleteSubscription(id: number) {
  return http.delete<null>(`/subscriptions/${id}`)
}

export function renewSubscription(id: number, data: IRenewPayload) {
  return http.post<{ subscription: ISubscription, record: ISubRecord }>(`/subscriptions/${id}/renew`, {
    ...data,
    tzOffset: tz(),
  })
}

export function createSubRecord(subId: number, data: ISubRecordInput) {
  return http.post<ISubRecord>(`/subscriptions/${subId}/records`, data)
}

export function updateSubRecord(recordId: number, data: ISubRecordInput) {
  return http.put<ISubRecord>(`/subscription-records/${recordId}`, data)
}

export function deleteSubRecord(recordId: number) {
  return http.delete<null>(`/subscription-records/${recordId}`)
}
