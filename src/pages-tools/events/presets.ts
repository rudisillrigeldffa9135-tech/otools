import type { EventFieldDefinition, EventMode } from './types'

export interface EventCategoryPreset {
  presetKey: string
  name: string
  description: string
  icon: string
  color: string
  eventMode: EventMode
  fieldsSchema: EventFieldDefinition[]
}

export const EVENT_CATEGORY_PRESETS: EventCategoryPreset[] = [
  {
    presetKey: 'health',
    name: '健康记录',
    description: '日常体征监测、症状记录、用药与体检指标追踪',
    icon: 'i-carbon-activity',
    color: '#ef4444',
    eventMode: 'point',
    fieldsSchema: [
      {
        key: 'indicator_type',
        label: '指标/事件类型',
        type: 'select',
        required: true,
        showInTable: true,
        options: [
          { label: '血压', value: 'blood_pressure', color: '#ef4444' },
          { label: '血糖', value: 'blood_sugar', color: '#f59e0b' },
          { label: '体温', value: 'temperature', color: '#f97316' },
          { label: '体重', value: 'weight', color: '#3b82f6' },
          { label: '心率', value: 'heart_rate', color: '#ec4899' },
          { label: '睡眠', value: 'sleep', color: '#8b5cf6' },
          { label: '症状/就诊', value: 'symptom', color: '#10b981' },
        ],
      },
      {
        key: 'primary_value',
        label: '主数值',
        type: 'number',
        unit: '',
        placeholder: '如 120 / 36.5 / 68.5',
        showInTable: true,
      },
      {
        key: 'secondary_value',
        label: '次数值（如舒张压）',
        type: 'number',
        unit: '',
        placeholder: '可选，如 80',
        showInTable: true,
      },
      {
        key: 'condition_score',
        label: '状态评估',
        type: 'rating',
        max: 5,
        showInTable: true,
      },
      {
        key: 'medicated',
        label: '是否已用药',
        type: 'boolean',
        showInTable: true,
      },
      {
        key: 'medication_detail',
        label: '用药或症状详情',
        type: 'textarea',
        placeholder: '记录药物名称、剂量或具体不适描述...',
      },
    ],
  },
  {
    presetKey: 'hospitalization',
    name: '住院记录',
    description: '住院周期、医院科室、诊断费用、医保报销及出院医嘱复查',
    icon: 'i-carbon-hospital',
    color: '#8b5cf6',
    eventMode: 'range',
    fieldsSchema: [
      {
        key: 'hospital_name',
        label: '医院名称',
        type: 'text',
        required: true,
        placeholder: '如：北京协和医院',
        showInTable: true,
      },
      {
        key: 'department',
        label: '就诊科室',
        type: 'select',
        showInTable: true,
        options: [
          { label: '内科', value: 'internal', color: '#3b82f6' },
          { label: '外科', value: 'surgery', color: '#ef4444' },
          { label: '骨科', value: 'orthopedics', color: '#f59e0b' },
          { label: '急诊/ICU', value: 'emergency', color: '#dc2626' },
          { label: '其他科室', value: 'other', color: '#6b7280' },
        ],
      },
      {
        key: 'diagnosis',
        label: '入院/出院诊断',
        type: 'text',
        placeholder: '主要诊断结论',
        showInTable: true,
      },
      {
        key: 'total_cost',
        label: '总医疗费用',
        type: 'number',
        unit: '元',
        placeholder: '0.00',
        showInTable: true,
      },
      {
        key: 'insurance_covered',
        label: '医保报销金额',
        type: 'number',
        unit: '元',
        placeholder: '0.00',
        showInTable: true,
      },
      {
        key: 'discharge_status',
        label: '出院情况',
        type: 'select',
        showInTable: true,
        options: [
          { label: '痊愈', value: 'recovered', color: '#10b981' },
          { label: '好转', value: 'improved', color: '#3b82f6' },
          { label: '转院', value: 'transferred', color: '#f59e0b' },
          { label: '住院中', value: 'ongoing', color: '#8b5cf6' },
        ],
      },
      {
        key: 'followup_date',
        label: '建议复查日期',
        type: 'date',
      },
      {
        key: 'discharge_orders',
        label: '出院医嘱清单',
        type: 'checklist',
      },
    ],
  },
  {
    presetKey: 'travel',
    name: '旅游记录',
    description: '出行目的地、行程天数、同行人、交通方式、花费与打卡清单',
    icon: 'i-carbon-plane',
    color: '#06b6d4',
    eventMode: 'range',
    fieldsSchema: [
      {
        key: 'destination',
        label: '目的地',
        type: 'text',
        required: true,
        placeholder: '如：云南大理 / 日本京都',
        showInTable: true,
      },
      {
        key: 'transport',
        label: '交通方式',
        type: 'multi_select',
        showInTable: true,
        options: [
          { label: '飞机', value: 'flight', color: '#06b6d4' },
          { label: '高铁/火车', value: 'train', color: '#3b82f6' },
          { label: '自驾', value: 'drive', color: '#10b981' },
          { label: '轮船/其他', value: 'other', color: '#8b5cf6' },
        ],
      },
      {
        key: 'companions',
        label: '同行人员',
        type: 'text',
        placeholder: '如：家人 / 朋友 / 独自',
        showInTable: true,
      },
      {
        key: 'total_cost',
        label: '总花费',
        type: 'number',
        unit: '元',
        placeholder: '0.00',
        showInTable: true,
      },
      {
        key: 'satisfaction',
        label: '体验评分',
        type: 'rating',
        max: 5,
        showInTable: true,
      },
      {
        key: 'highlights',
        label: '行程打卡清单',
        type: 'checklist',
      },
    ],
  },
  {
    presetKey: 'milestone',
    name: '通用事件 / 里程碑',
    description: '适用于工作节点、重要生活事件、车辆保养、项目复盘等自定义场景',
    icon: 'i-carbon-flag',
    color: '#10b981',
    eventMode: 'both',
    fieldsSchema: [
      {
        key: 'importance',
        label: '重要程度',
        type: 'rating',
        max: 5,
        showInTable: true,
      },
      {
        key: 'cost_or_hours',
        label: '投入成本 / 耗时',
        type: 'number',
        unit: '',
        placeholder: '可填金额或小时数',
        showInTable: true,
      },
      {
        key: 'completed',
        label: '是否已闭环',
        type: 'boolean',
        showInTable: true,
      },
      {
        key: 'action_items',
        label: '待办 / 复盘清单',
        type: 'checklist',
      },
    ],
  },
]

export const EVENT_ICON_OPTIONS = [
  { key: 'i-carbon-activity', label: '健康' },
  { key: 'i-carbon-hospital', label: '医疗/住院' },
  { key: 'i-carbon-plane', label: '旅游/出行' },
  { key: 'i-carbon-flag', label: '里程碑' },
  { key: 'i-carbon-wallet', label: '财务' },
  { key: 'i-carbon-car', label: '车辆' },
  { key: 'i-carbon-portfolio', label: '工作' },
  { key: 'i-carbon-book', label: '学习' },
  { key: 'i-carbon-calendar', label: '日程' },
  { key: 'i-carbon-star', label: '生活' },
]

export const EVENT_COLOR_OPTIONS = [
  '#ef4444',
  '#f97316',
  '#f59e0b',
  '#10b981',
  '#06b6d4',
  '#3b82f6',
  '#8b5cf6',
  '#ec4899',
]
