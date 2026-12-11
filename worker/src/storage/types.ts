export type StorageProviderId = 'r2' | 'hf' | 'tg'

export type StorageRoutingMode = 'r2' | 'hf' | 'tg' | 'auto'

export interface StorageObjectRef {
  provider: StorageProviderId
  key: string
  meta?: string
}

export interface StorageReadResult {
  body: ReadableStream<Uint8Array> | null
  size: number
  etag?: string
}

export interface StorageChunkRecord {
  id?: number
  object_key: string
  chunk_index: number
  chunk_size: number
  offset_start: number
  offset_end: number
  remote_id: string
  message_id: number
  created_at: number
}

export interface StorageConfig {
  routingMode: StorageRoutingMode
  /** 普通用户（非管理员）所有存储工具默认写入策略，默认 'tg' */
  userRoutingMode: StorageRoutingMode
  /** 各工具每用户存储上限（0 表示不限制） */
  driveQuotaBytes: number
  filesQuotaBytes: number
  filesMaxCount: number
  imagesQuotaBytes: number
  imagesMaxCount: number
  /** auto 模式下超过该阈值（字节）自动路由到 HF（若可用），默认 20 MB */
  autoThresholdBytes: number
  /** 超大文件阈值（字节），auto 模式下超过该值且 TG 可用时路由到 TG，0 表示不自动转 TG */
  autoTgThresholdBytes: number
  hfEnabled: boolean
  /** 格式：buckets/owner/name 或 datasets/owner/name 或 owner/name */
  hfRepo: string
  hfToken: string
  tgEnabled: boolean
  tgBotToken: string
  tgChatId: string
  /** Telegram 分片大小（字节），默认 18 MB（严格低于 Bot API 20 MB getFile 下载限制） */
  tgChunkSize: number
  /** D1 自动加密备份开关与周期（小时，默认 24） */
  backupEnabled: boolean
  backupIntervalHours: number
  /** TG 通知推送开关（待办/订阅/纪念日/安全告警） */
  tgNotifyEnabled: boolean
  /** TG 双向 Bot Webhook 开关、校验密钥、绑定用户 ID 与允许的 TG 用户 ID 列表（逗号分隔） */
  tgWebhookEnabled: boolean
  tgWebhookSecret: string
  tgOwnerUserId: number
  tgAllowedUserIds: string
  /** R2 空间预警自动冷迁移（阈值百分比 0=关闭，闲置天数，目标后端） */
  r2ColdMigrateThresholdPct: number
  r2ColdMigrateDays: number
  r2ColdMigrateTarget: 'hf' | 'tg'
  /** Hugging Face Inference AI 模型与开关 */
  hfAiEnabled: boolean
  hfAiModel: string
  /** Hugging Face Space 重型异步任务外挂 URL 与共享密钥 */
  hfSpaceUrl: string
  hfSpaceSecret: string
}

export interface StorageProbeResult {
  ok: boolean
  provider: StorageProviderId
  message: string
  detail?: Record<string, unknown>
}
