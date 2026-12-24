export type MedScheduleType = 'daily' | 'prn'

export type MedMealTiming = 'any' | 'before_meal' | 'after_meal' | 'with_meal' | 'empty' | 'bedtime'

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
