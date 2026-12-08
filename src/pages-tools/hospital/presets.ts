import type { EntryType, ExpenseKind, LabMetricItem, MedOrderType, MedRoute } from './types'

export const ENTRY_TYPE_META: Record<EntryType, { label: string, icon: string, color: string }> = {
  io: { label: '出入量', icon: 'i-carbon-rain-drop', color: '#0ea5e9' },
  vital: { label: '生命体征', icon: 'i-carbon-activity', color: '#ef4444' },
  lab: { label: '血象检验', icon: 'i-carbon-microscope', color: '#f59e0b' },
  round: { label: '查房记录', icon: 'i-carbon-stethoscope', color: '#4f6ef7' },
  talk: { label: '医患谈话', icon: 'i-carbon-chat', color: '#8b5cf6' },
  nursing: { label: '护理记录', icon: 'i-carbon-favorite', color: '#10b981' },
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

export interface LabPanelTemplate {
  key: string
  name: string
  items: Array<Omit<LabMetricItem, 'value' | 'flag'>>
}

/** 临床常见血象与检验报告模板 */
export const LAB_PANEL_TEMPLATES: LabPanelTemplate[] = [
  {
    key: 'cbc',
    name: '血常规 + CRP',
    items: [
      { key: 'wbc', name: '白细胞 WBC', unit: '×10⁹/L', refRange: '3.5~9.5' },
      { key: 'neut_pct', name: '中性粒细胞%', unit: '%', refRange: '40~75' },
      { key: 'hgb', name: '血红蛋白 HGB', unit: 'g/L', refRange: '115~175' },
      { key: 'plt', name: '血小板 PLT', unit: '×10⁹/L', refRange: '125~350' },
      { key: 'rbc', name: '红细胞 RBC', unit: '×10¹²/L', refRange: '3.8~5.8' },
      { key: 'crp', name: 'C反应蛋白 CRP', unit: 'mg/L', refRange: '0~10' },
    ],
  },
  {
    key: 'infection',
    name: '感染炎症指标',
    items: [
      { key: 'crp', name: 'C反应蛋白 CRP', unit: 'mg/L', refRange: '0~10' },
      { key: 'pct', name: '降钙素原 PCT', unit: 'ng/mL', refRange: '<0.05' },
      { key: 'esr', name: '血沉 ESR', unit: 'mm/h', refRange: '0~20' },
      { key: 'il6', name: '白介素-6 IL-6', unit: 'pg/mL', refRange: '<7' },
    ],
  },
  {
    key: 'biochem',
    name: '肝肾功 + 电解质',
    items: [
      { key: 'alt', name: '谷丙转氨酶 ALT', unit: 'U/L', refRange: '7~40' },
      { key: 'ast', name: '谷草转氨酶 AST', unit: 'U/L', refRange: '13~35' },
      { key: 'alb', name: '白蛋白 ALB', unit: 'g/L', refRange: '40~55' },
      { key: 'tbil', name: '总胆红素 TBIL', unit: 'μmol/L', refRange: '3.4~20.5' },
      { key: 'crea', name: '肌酐 CREA', unit: 'μmol/L', refRange: '41~111' },
      { key: 'k', name: '血钾 K+', unit: 'mmol/L', refRange: '3.5~5.3' },
      { key: 'na', name: '血钠 Na+', unit: 'mmol/L', refRange: '137~147' },
    ],
  },
  {
    key: 'coag',
    name: '凝血功能',
    items: [
      { key: 'pt', name: '凝血酶原时间 PT', unit: 's', refRange: '9.5~13.5' },
      { key: 'aptt', name: 'APTT', unit: 's', refRange: '22~36' },
      { key: 'inr', name: 'INR', unit: '', refRange: '0.8~1.2' },
      { key: 'ddimer', name: 'D-二聚体', unit: 'mg/L', refRange: '<0.5' },
    ],
  },
  {
    key: 'cardiac',
    name: '心肌损伤 / 心衰',
    items: [
      { key: 'ctni', name: '肌钙蛋白I cTnI', unit: 'ng/mL', refRange: '<0.04' },
      { key: 'bnp', name: 'BNP / NT-proBNP', unit: 'pg/mL', refRange: '<125' },
      { key: 'ckmb', name: '肌酸激酶同工酶 CK-MB', unit: 'U/L', refRange: '0~24' },
      { key: 'myo', name: '肌红蛋白 MYO', unit: 'ng/mL', refRange: '0~70' },
    ],
  },
  {
    key: 'metabolic',
    name: '血糖 / 甲状腺',
    items: [
      { key: 'glu', name: '空腹血糖 GLU', unit: 'mmol/L', refRange: '3.9~6.1' },
      { key: 'hba1c', name: '糖化血红蛋白 HbA1c', unit: '%', refRange: '4.0~6.0' },
      { key: 'tsh', name: '促甲状腺激素 TSH', unit: 'mIU/L', refRange: '0.27~4.2' },
    ],
  },
  {
    key: 'imaging',
    name: '影像 / B超 / CT',
    items: [],
  },
]
