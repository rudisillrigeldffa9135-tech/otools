export type MedScheduleType = 'daily' | 'interval' | 'weekly' | 'prn'

export type MedMealTiming = 'any' | 'before_meal' | 'after_meal' | 'with_meal' | 'empty' | 'morning_fasting' | 'bedtime'

export type MedIconType = 'pill' | 'capsule' | 'drop' | 'spray' | 'syrup' | 'patch'

export type MedColor = 'emerald' | 'blue' | 'amber' | 'rose' | 'violet' | 'cyan'

export interface MedSlot {
  key: string
  label: string
  time?: string
}

export interface MedItemSecret {
  name: string
  dosage: string
  mealTiming: MedMealTiming
  slots: MedSlot[]
  /** interval 模式：每隔几天（如 2=隔天一次，7=每周一次） */
  intervalDays?: number
  /** interval 模式：起始日期 YYYY-MM-DD */
  startDay?: string
  /** weekly 模式：星期几列表（1=周一 .. 7=周日） */
  weekdays?: number[]
  color: MedColor
  icon: MedIconType
  note: string
  stock: number | null
}

export interface MedItem extends MedItemSecret {
  id: number
  scheduleType: MedScheduleType
  active: boolean
  sort: number
  createdAt: number
  updatedAt: number
}

export interface MedLogSecret {
  medName: string
  doseText: string
  note: string
}

export interface MedLog extends MedLogSecret {
  id: number
  medId: number
  day: string
  slotKey: string
  takenAt: number
  createdAt: number
}

export interface MedOverview {
  items: MedItem[]
  logs: MedLog[]
}
