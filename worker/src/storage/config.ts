import type { Env } from '../lib'
import type { StorageConfig, StorageRoutingMode } from './types'
import { decryptJson, encryptJson } from '../crypto'
import { ApiError, now } from '../lib'

const KEY_STORAGE_CFG = 'storage_config'
const KEY_STORAGE_SECRETS = 'storage_secrets'

export const DEFAULT_AUTO_THRESHOLD = 20 * 1024 * 1024 // 20 MB
export const DEFAULT_TG_CHUNK_SIZE = 18 * 1024 * 1024 // 18 MB（严格低于 Bot API 20 MB getFile 限制）
export const R2_FREE_QUOTA_BYTES = 10 * 1024 * 1024 * 1024 // 10 GB
export const HF_FREE_QUOTA_BYTES = 100 * 1024 * 1024 * 1024 // 100 GB
export const DEFAULT_HF_AI_MODEL = 'Qwen/Qwen2.5-7B-Instruct'
export const DEFAULT_DRIVE_QUOTA_BYTES = 50 * 1024 * 1024 * 1024 // 50 GB
export const DEFAULT_FILES_QUOTA_BYTES = 5 * 1024 * 1024 * 1024 // 5 GB
export const DEFAULT_FILES_MAX_COUNT = 200
export const DEFAULT_IMAGES_QUOTA_BYTES = 5 * 1024 * 1024 * 1024 // 5 GB
export const DEFAULT_IMAGES_MAX_COUNT = 2000

export function isProviderAvailableForConfig(cfg: StorageConfig, id: 'hf' | 'tg'): boolean {
  if (id === 'hf')
    return Boolean(cfg.hfEnabled && cfg.hfToken && cfg.hfRepo)
  return Boolean(cfg.tgEnabled && cfg.tgBotToken && cfg.tgChatId)
}

interface StoredPlainConfig {
  routingMode?: StorageRoutingMode
  userRoutingMode?: StorageRoutingMode
  driveQuotaBytes?: number
  filesQuotaBytes?: number
  filesMaxCount?: number
  imagesQuotaBytes?: number
  imagesMaxCount?: number
  autoThresholdBytes?: number
  autoTgThresholdBytes?: number
  hfEnabled?: boolean
  hfRepo?: string
  tgEnabled?: boolean
  tgChatId?: string
  tgChunkSize?: number
  backupEnabled?: boolean
  backupIntervalHours?: number
  tgNotifyEnabled?: boolean
  tgWebhookEnabled?: boolean
  tgOwnerUserId?: number
  tgAllowedUserIds?: string
  r2ColdMigrateThresholdPct?: number
  r2ColdMigrateDays?: number
  r2ColdMigrateTarget?: 'hf' | 'tg'
  hfAiEnabled?: boolean
  hfAiModel?: string
  hfSpaceUrl?: string
}

interface StoredSecrets {
  hfToken?: string
  tgBotToken?: string
  tgWebhookSecret?: string
  hfSpaceSecret?: string
}

let cached: { value: StorageConfig, expiresAt: number } | null = null

export function invalidateStorageConfigCache() {
  cached = null
}

export function maskSecret(token: string) {
  const s = token.trim()
  if (!s)
    return ''
  if (s.length <= 8)
    return '****'
  return `${s.slice(0, 4)}****${s.slice(-4)}`
}

export function normalizeHfRepo(raw: string) {
  const s = raw.trim().replace(/^https?:\/\/huggingface\.co\//i, '').replace(/^\/+|\/+$/g, '')
  if (!s)
    return ''
  // 支持 buckets/owner/name、datasets/owner/name 或 owner/name（默认视为 datasets）
  const parts = s.split('/').filter(Boolean)
  if (parts.length === 2)
    return `datasets/${parts[0]}/${parts[1]}`
  if (parts.length === 3 && (parts[0] === 'buckets' || parts[0] === 'datasets'))
    return `${parts[0]}/${parts[1]}/${parts[2]}`
  throw new ApiError(400, 'Hugging Face 仓库格式不正确，请填写 owner/repo、datasets/owner/repo 或 buckets/owner/repo')
}

export function normalizeTgChatId(raw: string) {
  const s = raw.trim()
  if (!s)
    return ''
  if (!/^(?:-?\d+|@\w{5,})$/.test(s))
    throw new ApiError(400, 'Telegram Chat ID 格式不正确，私有频道一般为 -100 开头的数字')
  return s
}

export async function getStorageConfig(env: Env): Promise<StorageConfig> {
  const t = Date.now()
  if (cached && cached.expiresAt > t)
    return cached.value

  let plain: StoredPlainConfig = {}
  let secrets: StoredSecrets = {}

  try {
    const { results } = await env.DB.prepare(
      'SELECT key, value FROM site_settings WHERE key IN (?, ?)',
    ).bind(KEY_STORAGE_CFG, KEY_STORAGE_SECRETS).all<{ key: string, value: string }>()

    for (const row of results) {
      if (row.key === KEY_STORAGE_CFG && row.value) {
        plain = JSON.parse(row.value) as StoredPlainConfig
      }
      else if (row.key === KEY_STORAGE_SECRETS && row.value) {
        if (row.value.startsWith('v1.') && env.VAULT_KEY)
          secrets = await decryptJson<StoredSecrets>(env.VAULT_KEY, 0, row.value)
        else
          secrets = JSON.parse(row.value) as StoredSecrets
      }
    }
  }
  catch {
    // 迁移未执行或解密异常时降级为环境变量配置
  }

  const routingMode: StorageRoutingMode = (plain.routingMode === 'r2' || plain.routingMode === 'hf' || plain.routingMode === 'tg' || plain.routingMode === 'auto')
    ? plain.routingMode
    : 'r2'

  const userRoutingMode: StorageRoutingMode = (plain.userRoutingMode === 'r2' || plain.userRoutingMode === 'hf' || plain.userRoutingMode === 'tg' || plain.userRoutingMode === 'auto')
    ? plain.userRoutingMode
    : 'tg'

  const hfToken = (secrets.hfToken || env.HF_TOKEN || '').trim()
  const hfRepo = (plain.hfRepo || env.HF_REPO || '').trim()
  const tgBotToken = (secrets.tgBotToken || env.TG_BOT_TOKEN || '').trim()
  const tgChatId = (plain.tgChatId || env.TG_CHAT_ID || '').trim()

  const cfg: StorageConfig = {
    routingMode,
    userRoutingMode,
    driveQuotaBytes: Number.isFinite(plain.driveQuotaBytes) && (plain.driveQuotaBytes ?? -1) >= 0
      ? Number(plain.driveQuotaBytes)
      : (Number(env.DRIVE_QUOTA_BYTES) > 0 ? Number(env.DRIVE_QUOTA_BYTES) : DEFAULT_DRIVE_QUOTA_BYTES),
    filesQuotaBytes: Number.isFinite(plain.filesQuotaBytes) && (plain.filesQuotaBytes ?? -1) >= 0
      ? Number(plain.filesQuotaBytes)
      : DEFAULT_FILES_QUOTA_BYTES,
    filesMaxCount: Number.isFinite(plain.filesMaxCount) && (plain.filesMaxCount ?? -1) >= 0
      ? Number(plain.filesMaxCount)
      : DEFAULT_FILES_MAX_COUNT,
    imagesQuotaBytes: Number.isFinite(plain.imagesQuotaBytes) && (plain.imagesQuotaBytes ?? -1) >= 0
      ? Number(plain.imagesQuotaBytes)
      : DEFAULT_IMAGES_QUOTA_BYTES,
    imagesMaxCount: Number.isFinite(plain.imagesMaxCount) && (plain.imagesMaxCount ?? -1) >= 0
      ? Number(plain.imagesMaxCount)
      : DEFAULT_IMAGES_MAX_COUNT,
    autoThresholdBytes: Number.isFinite(plain.autoThresholdBytes) && (plain.autoThresholdBytes ?? 0) > 0
      ? Number(plain.autoThresholdBytes)
      : DEFAULT_AUTO_THRESHOLD,
    autoTgThresholdBytes: Number.isFinite(plain.autoTgThresholdBytes) && (plain.autoTgThresholdBytes ?? 0) >= 0
      ? Number(plain.autoTgThresholdBytes)
      : 0,
    hfEnabled: plain.hfEnabled ?? Boolean(hfToken && hfRepo),
    hfRepo,
    hfToken,
    tgEnabled: plain.tgEnabled ?? Boolean(tgBotToken && tgChatId),
    tgBotToken,
    tgChatId,
    tgChunkSize: Number.isFinite(plain.tgChunkSize) && (plain.tgChunkSize ?? 0) >= 1024 * 1024 && (plain.tgChunkSize ?? 0) <= 19 * 1024 * 1024
      ? Number(plain.tgChunkSize)
      : DEFAULT_TG_CHUNK_SIZE,
    backupEnabled: Boolean(plain.backupEnabled),
    backupIntervalHours: Number.isFinite(plain.backupIntervalHours) && (plain.backupIntervalHours ?? 0) >= 1
      ? Number(plain.backupIntervalHours)
      : 24,
    tgNotifyEnabled: Boolean(plain.tgNotifyEnabled),
    tgWebhookEnabled: Boolean(plain.tgWebhookEnabled),
    tgWebhookSecret: (secrets.tgWebhookSecret || '').trim(),
    tgOwnerUserId: Number.isInteger(plain.tgOwnerUserId) && (plain.tgOwnerUserId ?? 0) > 0
      ? Number(plain.tgOwnerUserId)
      : 1,
    tgAllowedUserIds: (plain.tgAllowedUserIds || '').trim(),
    r2ColdMigrateThresholdPct: Number.isFinite(plain.r2ColdMigrateThresholdPct) && (plain.r2ColdMigrateThresholdPct ?? 0) >= 0
      ? Math.min(99, Number(plain.r2ColdMigrateThresholdPct))
      : 0,
    r2ColdMigrateDays: Number.isFinite(plain.r2ColdMigrateDays) && (plain.r2ColdMigrateDays ?? 0) >= 1
      ? Number(plain.r2ColdMigrateDays)
      : 30,
    r2ColdMigrateTarget: plain.r2ColdMigrateTarget === 'tg' ? 'tg' : 'hf',
    hfAiEnabled: Boolean(plain.hfAiEnabled),
    hfAiModel: (plain.hfAiModel || DEFAULT_HF_AI_MODEL).trim(),
    hfSpaceUrl: (plain.hfSpaceUrl || '').trim().replace(/\/+$/, ''),
    hfSpaceSecret: (secrets.hfSpaceSecret || '').trim(),
  }

  cached = { value: cfg, expiresAt: t + 5000 }
  return cfg
}

export interface SaveStoragePayload {
  routingMode?: StorageRoutingMode
  userRoutingMode?: StorageRoutingMode
  driveQuotaBytes?: number
  filesQuotaBytes?: number
  filesMaxCount?: number
  imagesQuotaBytes?: number
  imagesMaxCount?: number
  autoThresholdBytes?: number
  autoTgThresholdBytes?: number
  hfEnabled?: boolean
  hfRepo?: string
  hfToken?: string
  clearHfToken?: boolean
  tgEnabled?: boolean
  tgBotToken?: string
  clearTgBotToken?: boolean
  tgChatId?: string
  tgChunkSize?: number
  backupEnabled?: boolean
  backupIntervalHours?: number
  tgNotifyEnabled?: boolean
  tgWebhookEnabled?: boolean
  tgWebhookSecret?: string
  tgOwnerUserId?: number
  tgAllowedUserIds?: string
  r2ColdMigrateThresholdPct?: number
  r2ColdMigrateDays?: number
  r2ColdMigrateTarget?: 'hf' | 'tg'
  hfAiEnabled?: boolean
  hfAiModel?: string
  hfSpaceUrl?: string
  hfSpaceSecret?: string
}

export async function saveStorageConfig(env: Env, body: SaveStoragePayload): Promise<StorageConfig> {
  const current = await getStorageConfig(env)

  const routingMode = body.routingMode ?? current.routingMode
  if (!['r2', 'hf', 'tg', 'auto'].includes(routingMode))
    throw new ApiError(400, '存储路由模式不正确')

  const userRoutingMode = body.userRoutingMode ?? current.userRoutingMode
  if (!['r2', 'hf', 'tg', 'auto'].includes(userRoutingMode))
    throw new ApiError(400, '普通用户存储路由模式不正确')

  const driveQuotaBytes = body.driveQuotaBytes !== undefined
    ? Math.max(0, Math.floor(Number(body.driveQuotaBytes) || 0))
    : current.driveQuotaBytes
  const filesQuotaBytes = body.filesQuotaBytes !== undefined
    ? Math.max(0, Math.floor(Number(body.filesQuotaBytes) || 0))
    : current.filesQuotaBytes
  const filesMaxCount = body.filesMaxCount !== undefined
    ? Math.max(0, Math.floor(Number(body.filesMaxCount) || 0))
    : current.filesMaxCount
  const imagesQuotaBytes = body.imagesQuotaBytes !== undefined
    ? Math.max(0, Math.floor(Number(body.imagesQuotaBytes) || 0))
    : current.imagesQuotaBytes
  const imagesMaxCount = body.imagesMaxCount !== undefined
    ? Math.max(0, Math.floor(Number(body.imagesMaxCount) || 0))
    : current.imagesMaxCount

  const autoThresholdBytes = body.autoThresholdBytes !== undefined
    ? Math.max(1024 * 1024, Math.min(5 * 1024 * 1024 * 1024, Number(body.autoThresholdBytes) || DEFAULT_AUTO_THRESHOLD))
    : current.autoThresholdBytes

  const autoTgThresholdBytes = body.autoTgThresholdBytes !== undefined
    ? Math.max(0, Math.min(5 * 1024 * 1024 * 1024, Number(body.autoTgThresholdBytes) || 0))
    : current.autoTgThresholdBytes

  const hfRepo = body.hfRepo !== undefined ? normalizeHfRepo(body.hfRepo) : current.hfRepo
  const tgChatId = body.tgChatId !== undefined ? normalizeTgChatId(body.tgChatId) : current.tgChatId

  const tgChunkSize = body.tgChunkSize !== undefined
    ? Math.max(1024 * 1024, Math.min(19 * 1024 * 1024, Number(body.tgChunkSize) || DEFAULT_TG_CHUNK_SIZE))
    : current.tgChunkSize

  const hfEnabled = body.hfEnabled !== undefined ? Boolean(body.hfEnabled) : current.hfEnabled
  const tgEnabled = body.tgEnabled !== undefined ? Boolean(body.tgEnabled) : current.tgEnabled

  let hfToken = current.hfToken
  if (body.clearHfToken)
    hfToken = ''
  else if (typeof body.hfToken === 'string' && body.hfToken.trim())
    hfToken = body.hfToken.trim()

  let tgBotToken = current.tgBotToken
  if (body.clearTgBotToken)
    tgBotToken = ''
  else if (typeof body.tgBotToken === 'string' && body.tgBotToken.trim())
    tgBotToken = body.tgBotToken.trim()

  const tgWebhookSecret = typeof body.tgWebhookSecret === 'string' && body.tgWebhookSecret.trim()
    ? body.tgWebhookSecret.trim()
    : current.tgWebhookSecret || crypto.randomUUID().replace(/-/g, '')

  const hfSpaceSecret = typeof body.hfSpaceSecret === 'string' && body.hfSpaceSecret.trim()
    ? body.hfSpaceSecret.trim()
    : current.hfSpaceSecret

  const backupEnabled = body.backupEnabled !== undefined ? Boolean(body.backupEnabled) : current.backupEnabled
  const backupIntervalHours = body.backupIntervalHours !== undefined
    ? Math.max(1, Math.min(720, Number(body.backupIntervalHours) || 24))
    : current.backupIntervalHours
  const tgNotifyEnabled = body.tgNotifyEnabled !== undefined ? Boolean(body.tgNotifyEnabled) : current.tgNotifyEnabled
  const tgWebhookEnabled = body.tgWebhookEnabled !== undefined ? Boolean(body.tgWebhookEnabled) : current.tgWebhookEnabled
  const tgOwnerUserId = body.tgOwnerUserId !== undefined
    ? Math.max(1, Math.floor(Number(body.tgOwnerUserId) || 1))
    : current.tgOwnerUserId
  const tgAllowedUserIds = body.tgAllowedUserIds !== undefined
    ? body.tgAllowedUserIds.trim()
    : current.tgAllowedUserIds
  const r2ColdMigrateThresholdPct = body.r2ColdMigrateThresholdPct !== undefined
    ? Math.max(0, Math.min(99, Math.floor(Number(body.r2ColdMigrateThresholdPct) || 0)))
    : current.r2ColdMigrateThresholdPct
  const r2ColdMigrateDays = body.r2ColdMigrateDays !== undefined
    ? Math.max(1, Math.min(3650, Math.floor(Number(body.r2ColdMigrateDays) || 30)))
    : current.r2ColdMigrateDays
  const r2ColdMigrateTarget = body.r2ColdMigrateTarget === 'tg'
    ? 'tg'
    : (body.r2ColdMigrateTarget === 'hf' ? 'hf' : current.r2ColdMigrateTarget)
  const hfAiEnabled = body.hfAiEnabled !== undefined ? Boolean(body.hfAiEnabled) : current.hfAiEnabled
  const hfAiModel = body.hfAiModel !== undefined
    ? (body.hfAiModel.trim() || DEFAULT_HF_AI_MODEL)
    : current.hfAiModel
  const hfSpaceUrl = body.hfSpaceUrl !== undefined
    ? body.hfSpaceUrl.trim().replace(/\/+$/, '')
    : current.hfSpaceUrl
  if (hfSpaceUrl && !/^https?:\/\/.+/.test(hfSpaceUrl))
    throw new ApiError(400, 'HF Space 地址必须以 http:// 或 https:// 开头')

  if (hfEnabled && (!hfRepo || !hfToken))
    throw new ApiError(400, '启用 Hugging Face 存储前请填写仓库路径与 Access Token')
  if (tgEnabled && (!tgChatId || !tgBotToken))
    throw new ApiError(400, '启用 Telegram 存储前请填写 Bot Token 与频道 Chat ID')

  const plainObj: StoredPlainConfig = {
    routingMode,
    userRoutingMode,
    driveQuotaBytes,
    filesQuotaBytes,
    filesMaxCount,
    imagesQuotaBytes,
    imagesMaxCount,
    autoThresholdBytes,
    autoTgThresholdBytes,
    hfEnabled,
    hfRepo,
    tgEnabled,
    tgChatId,
    tgChunkSize,
    backupEnabled,
    backupIntervalHours,
    tgNotifyEnabled,
    tgWebhookEnabled,
    tgOwnerUserId,
    tgAllowedUserIds,
    r2ColdMigrateThresholdPct,
    r2ColdMigrateDays,
    r2ColdMigrateTarget,
    hfAiEnabled,
    hfAiModel,
    hfSpaceUrl,
  }
  const secretObj: StoredSecrets = { hfToken, tgBotToken, tgWebhookSecret, hfSpaceSecret }
  const secretStr = env.VAULT_KEY
    ? await encryptJson(env.VAULT_KEY, 0, secretObj)
    : JSON.stringify(secretObj)

  const t = now()
  await env.DB.batch([
    env.DB.prepare(
      `INSERT INTO site_settings (key, value, updated_at) VALUES (?, ?, ?)
       ON CONFLICT(key) DO UPDATE SET value = excluded.value, updated_at = excluded.updated_at`,
    ).bind(KEY_STORAGE_CFG, JSON.stringify(plainObj), t),
    env.DB.prepare(
      `INSERT INTO site_settings (key, value, updated_at) VALUES (?, ?, ?)
       ON CONFLICT(key) DO UPDATE SET value = excluded.value, updated_at = excluded.updated_at`,
    ).bind(KEY_STORAGE_SECRETS, secretStr, t),
  ])

  invalidateStorageConfigCache()
  return getStorageConfig(env)
}

export async function getStorageOverview(env: Env) {
  const cfg = await getStorageConfig(env)

  let driveStats: Array<{ storage_provider: string, bytes: number, count: number }> = []
  try {
    const res = await env.DB.prepare(
      `SELECT storage_provider, COALESCE(SUM(size), 0) AS bytes, COUNT(*) AS count
       FROM drive_nodes WHERE is_dir = 0 GROUP BY storage_provider`,
    ).all<{ storage_provider: string, bytes: number, count: number }>()
    driveStats = res.results
  }
  catch {
    // 兼容未迁移 0021 的情况
    const res = await env.DB.prepare(
      'SELECT COALESCE(SUM(size), 0) AS bytes, COUNT(*) AS count FROM drive_nodes WHERE is_dir = 0',
    ).first<{ bytes: number, count: number }>()
    if (res)
      driveStats = [{ storage_provider: 'r2', bytes: res.bytes, count: res.count }]
  }

  let filesStats: Array<{ storage_provider: string, bytes: number, count: number }> = []
  try {
    const res = await env.DB.prepare(
      'SELECT storage_provider, COALESCE(SUM(size), 0) AS bytes, COUNT(*) AS count FROM files WHERE burned = 0 GROUP BY storage_provider',
    ).all<{ storage_provider: string, bytes: number, count: number }>()
    filesStats = res.results
  }
  catch {
    const res = await env.DB.prepare(
      'SELECT COALESCE(SUM(size), 0) AS bytes, COUNT(*) AS count FROM files WHERE burned = 0',
    ).first<{ bytes: number, count: number }>().catch(() => ({ bytes: 0, count: 0 }))
    if (res)
      filesStats = [{ storage_provider: 'r2', bytes: res.bytes, count: res.count }]
  }

  let imagesStats: Array<{ storage_provider: string, bytes: number, count: number }> = []
  try {
    const res = await env.DB.prepare(
      'SELECT storage_provider, COALESCE(SUM(size), 0) AS bytes, COUNT(*) AS count FROM images GROUP BY storage_provider',
    ).all<{ storage_provider: string, bytes: number, count: number }>()
    imagesStats = res.results
  }
  catch {
    const res = await env.DB.prepare(
      'SELECT COALESCE(SUM(size), 0) AS bytes, COUNT(*) AS count FROM images',
    ).first<{ bytes: number, count: number }>().catch(() => ({ bytes: 0, count: 0 }))
    if (res)
      imagesStats = [{ storage_provider: 'r2', bytes: res.bytes, count: res.count }]
  }

  const chunkRow = await env.DB.prepare(
    'SELECT COUNT(*) AS count, COALESCE(SUM(chunk_size), 0) AS bytes FROM storage_chunks',
  ).first<{ count: number, bytes: number }>().catch(() => ({ count: 0, bytes: 0 }))

  const byDrive = new Map(driveStats.map(s => [s.storage_provider || 'r2', s]))
  const byFiles = new Map(filesStats.map(s => [s.storage_provider || 'r2', s]))
  const byImages = new Map(imagesStats.map(s => [s.storage_provider || 'r2', s]))

  const r2Drive = byDrive.get('r2') || { bytes: 0, count: 0 }
  const hfDrive = byDrive.get('hf') || { bytes: 0, count: 0 }
  const tgDrive = byDrive.get('tg') || { bytes: 0, count: 0 }

  const r2Files = byFiles.get('r2') || { bytes: 0, count: 0 }
  const hfFiles = byFiles.get('hf') || { bytes: 0, count: 0 }
  const tgFiles = byFiles.get('tg') || { bytes: 0, count: 0 }

  const r2Images = byImages.get('r2') || { bytes: 0, count: 0 }
  const hfImages = byImages.get('hf') || { bytes: 0, count: 0 }
  const tgImages = byImages.get('tg') || { bytes: 0, count: 0 }

  const r2TotalUsed = r2Drive.bytes + r2Files.bytes + r2Images.bytes
  const hfTotalUsed = hfDrive.bytes + hfFiles.bytes + hfImages.bytes
  const tgTotalUsed = tgDrive.bytes + tgFiles.bytes + tgImages.bytes

  return {
    config: {
      routingMode: cfg.routingMode,
      userRoutingMode: cfg.userRoutingMode,
      driveQuotaBytes: cfg.driveQuotaBytes,
      filesQuotaBytes: cfg.filesQuotaBytes,
      filesMaxCount: cfg.filesMaxCount,
      imagesQuotaBytes: cfg.imagesQuotaBytes,
      imagesMaxCount: cfg.imagesMaxCount,
      autoThresholdBytes: cfg.autoThresholdBytes,
      autoTgThresholdBytes: cfg.autoTgThresholdBytes,
      hfEnabled: cfg.hfEnabled,
      hfRepo: cfg.hfRepo,
      hfTokenConfigured: Boolean(cfg.hfToken),
      hfTokenMasked: maskSecret(cfg.hfToken),
      tgEnabled: cfg.tgEnabled,
      tgChatId: cfg.tgChatId,
      tgBotTokenConfigured: Boolean(cfg.tgBotToken),
      tgBotTokenMasked: maskSecret(cfg.tgBotToken),
      tgChunkSize: cfg.tgChunkSize,
      backupEnabled: cfg.backupEnabled,
      backupIntervalHours: cfg.backupIntervalHours,
      tgNotifyEnabled: cfg.tgNotifyEnabled,
      tgWebhookEnabled: cfg.tgWebhookEnabled,
      tgWebhookSecretConfigured: Boolean(cfg.tgWebhookSecret),
      tgOwnerUserId: cfg.tgOwnerUserId,
      tgAllowedUserIds: cfg.tgAllowedUserIds,
      r2ColdMigrateThresholdPct: cfg.r2ColdMigrateThresholdPct,
      r2ColdMigrateDays: cfg.r2ColdMigrateDays,
      r2ColdMigrateTarget: cfg.r2ColdMigrateTarget,
      hfAiEnabled: cfg.hfAiEnabled,
      hfAiModel: cfg.hfAiModel,
      hfSpaceUrl: cfg.hfSpaceUrl,
      hfSpaceSecretConfigured: Boolean(cfg.hfSpaceSecret),
    },
    providers: {
      r2: {
        available: Boolean(env.FILES),
        usedBytes: r2TotalUsed,
        limitBytes: R2_FREE_QUOTA_BYTES,
        fileCount: r2Drive.count + r2Files.count + r2Images.count,
        breakdown: {
          driveBytes: r2Drive.bytes,
          driveCount: r2Drive.count,
          filesBytes: r2Files.bytes,
          filesCount: r2Files.count,
          imagesBytes: r2Images.bytes,
          imagesCount: r2Images.count,
        },
      },
      hf: {
        available: Boolean(cfg.hfEnabled && cfg.hfRepo && cfg.hfToken),
        repo: cfg.hfRepo,
        usedBytes: hfTotalUsed,
        limitBytes: HF_FREE_QUOTA_BYTES,
        fileCount: hfDrive.count + hfFiles.count + hfImages.count,
      },
      tg: {
        available: Boolean(cfg.tgEnabled && cfg.tgBotToken && cfg.tgChatId),
        chatId: cfg.tgChatId,
        usedBytes: tgTotalUsed,
        limitBytes: 0, // 理论上无限容量
        fileCount: tgDrive.count + tgFiles.count + tgImages.count,
        chunkCount: chunkRow?.count ?? 0,
        chunkBytes: chunkRow?.bytes ?? 0,
      },
    },
  }
}
