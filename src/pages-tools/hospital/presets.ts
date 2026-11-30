import type { EntryType, ExpenseKind, MedOrderType, MedRoute } from './types'

export const ENTRY_TYPE_META: Record<EntryType, { label: string, icon: string, color: string }> = {
  io: { label: '出入量', icon: 'i-carbon-rain-drop', color: '#0ea5e9' },
  vital: { label: '生命体征', icon: 'i-carbon-activity', color: '#ef4444' },
  round: { label: '查房记录', icon: 'i-carbon-stethoscope', color: '#4f6ef7' },
  talk: { label: '医患谈话', icon: 'i-carbon-chat', color: '#8b5cf6' },
  nursing: { label: '护理记录', icon: 'i-carbon-favorite', color: '#10b981' },
  lab: { label: '检查检验', icon: 'i-carbon-microscope', color: '#f59e0b' },
  expense: { label: '费用押金', icon: 'i-carbon-currency', color: '#14b8a6' },
}

export const IO_IN_CATEGORIES = ['饮水', '流食/粥汤', '静脉输液', '鼻饲/营养液', '水果/其他']
export const IO_OUT_CATEGORIES = ['尿量', '大便', '引流液', '呕吐物', '其他出量']

export const IO_QUICK_PRESETS: Array<{ label: string, direction: 'in' | 'out', category: string, volumeMl: number }> = [
  { label: '纸杯水 +200ml', direction: 'in', category: '饮水', volumeMl: 200 },
  { label: '半瓶水 +250ml', direction: 'in', category: '饮水', volumeMl: 250 },
  { label: '输液 +500ml', direction: 'in', category: '静脉输液', volumeMl: 500 },
  { label: '排尿 -200ml', direction: 'out', category: '尿量', volumeMl: 200 },
  { label: '排尿 -350ml', direction: 'out', category: '尿量', volumeMl: 350 },
  { label: '引流 -100ml', direction: 'out', category: '引流液', volumeMl: 100 },
]

export const NURSING_CATEGORIES = ['翻身拍背', '伤口换药', '管道维护', '雾化吸痰', '留置针/导尿管更换', '皮肤护理', '其他护理']

export const MED_ROUTE_OPTIONS: Array<{ value: MedRoute, label: string }> = [
  { value: 'oral', label: '口服' },
  { value: 'iv', label: '静脉滴注' },
  { value: 'im', label: '肌肉注射' },
  { value: 'sc', label: '皮下注射' },
  { value: 'external', label: '外用/雾化' },
  { value: 'other', label: '其他' },
]

export const MED_ORDER_OPTIONS: Array<{ value: MedOrderType, label: string }> = [
  { value: 'long', label: '长期医嘱' },
  { value: 'temp', label: '临时医嘱' },
]

export const MED_FREQ_SUGGESTIONS = ['qd (每日1次)', 'bid (每日2次)', 'tid (每日3次)', 'q8h (每8小时)', 'qn (每晚)', 'prn (必要时)', 'st (立即)']

export const EXPENSE_KIND_OPTIONS: Array<{ value: ExpenseKind, label: string }> = [
  { value: 'deposit', label: '预交押金' },
  { value: 'charge', label: '每日费用/自费' },
  { value: 'refund', label: '退费/结算退款' },
]

export const EXPENSE_CATEGORIES = ['住院押金', '每日清单', '药品费', '检查检验费', '手术/耗材费', '护工/陪护费', '餐食/杂费']
