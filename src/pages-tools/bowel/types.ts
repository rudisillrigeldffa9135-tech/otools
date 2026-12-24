export type BowelKind = 'stool' | 'urine'

/** 布里斯托大便分类 1~7 型 */
export type BristolType = 1 | 2 | 3 | 4 | 5 | 6 | 7

export type StoolColor = 'brown' | 'yellow' | 'dark' | 'green' | 'red' | 'pale'

export type StoolFeeling = 'smooth' | 'strain' | 'urgent' | 'pain' | 'incomplete'

export type UrineColor = 'clear' | 'pale_yellow' | 'yellow' | 'dark_yellow' | 'amber' | 'red'

export type UrineVolume = 'low' | 'normal' | 'high'

export interface BowelAttachment {
  key: string
  provider: 'r2' | 'hf' | 'tg'
  mime: string
  size: number
  meta?: string
}

export interface BowelLogSecret {
  bristol?: BristolType
  stoolColor?: StoolColor
  feeling?: StoolFeeling
  urineColor?: UrineColor
  urineVolume?: UrineVolume
  symptoms: string[]
  durationSec?: number
  note: string
  attachments: BowelAttachment[]
}

export interface BowelLog extends BowelLogSecret {
  id: number
  kind: BowelKind
  day: string
  loggedAt: number
  createdAt: number
}

export interface BowelOverview {
  logs: BowelLog[]
}
