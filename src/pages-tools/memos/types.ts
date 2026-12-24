export type MemoStatus = 'active' | 'archived'

export type MemoVisibility = 'private' | 'protected' | 'public'

export type MemoFilter = 'all' | 'pinned' | 'media' | 'todo'

export interface MemoAttachment {
  key: string
  provider: 'r2' | 'hf' | 'tg'
  mime: string
  size: number
  meta?: string
}

export interface MemoSecret {
  content: string
  tags: string[]
  attachments: MemoAttachment[]
}

export interface MemoItem extends MemoSecret {
  id: number
  userId: number
  authorName?: string
  status: MemoStatus
  visibility: MemoVisibility
  pinned: boolean
  hasMedia: boolean
  hasTodo: boolean
  day: string
  shareCode: string | null
  shareExpiresAt: number
  shareLocked: boolean
  createdAt: number
  updatedAt: number
}

export interface MemoTagStat {
  tag: string
  count: number
}

export interface MemoHeatmapDay {
  day: string
  count: number
}

export interface MemoListResponse {
  items: MemoItem[]
  total: number
  tags: MemoTagStat[]
  heatmap: MemoHeatmapDay[]
  stats: {
    totalActive: number
    totalDays: number
    totalTags: number
  }
}

export interface MemoShareInfo {
  id: number
  shareCode: string | null
  shareExpiresAt: number
  shareLocked: boolean
  sharePassword: string | null
}

export interface SharedMemoPayload {
  content: string
  tags: string[]
  visibility: MemoVisibility
  authorName: string
  createdAt: number
  shareExpiresAt: number
  attachmentCount: number
}
