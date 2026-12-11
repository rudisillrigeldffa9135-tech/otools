import { http } from '@/http/http'

export interface ISiteConfig {
  adminOrigin: string
  shareOrigin: string
}

export interface IAdminSiteSettings extends ISiteConfig {
  currentOrigin: string
}

export interface ISiteProbeResult {
  ok: boolean
  status: number
  reason: string
}

export type StorageProviderId = 'r2' | 'hf' | 'tg'
export type StorageRoutingMode = 'r2' | 'hf' | 'tg' | 'auto'

export interface IStorageOverview {
  config: {
    routingMode: StorageRoutingMode
    userRoutingMode: StorageRoutingMode
    driveQuotaBytes: number
    filesQuotaBytes: number
    filesMaxCount: number
    imagesQuotaBytes: number
    imagesMaxCount: number
    autoThresholdBytes: number
    autoTgThresholdBytes: number
    hfEnabled: boolean
    hfRepo: string
    hfTokenConfigured: boolean
    hfTokenMasked: string
    tgEnabled: boolean
    tgChatId: string
    tgBotTokenConfigured: boolean
    tgBotTokenMasked: string
    tgChunkSize: number
    backupEnabled: boolean
    backupIntervalHours: number
    tgNotifyEnabled: boolean
    tgWebhookEnabled: boolean
    tgWebhookSecretConfigured: boolean
    tgOwnerUserId: number
    tgAllowedUserIds: string
    r2ColdMigrateThresholdPct: number
    r2ColdMigrateDays: number
    r2ColdMigrateTarget: 'hf' | 'tg'
    hfAiEnabled: boolean
    hfAiModel: string
    hfSpaceUrl: string
    hfSpaceSecretConfigured: boolean
  }
  backupStatus?: {
    lastBackupAt: number
    lastStatus: 'ok' | 'error' | 'never'
    lastTargets: string[]
    lastSizeBytes: number
    lastMessage: string
  }
  providers: {
    r2: {
      available: boolean
      usedBytes: number
      limitBytes: number
      fileCount: number
      breakdown: {
        driveBytes: number
        driveCount: number
        filesBytes: number
        filesCount: number
        imagesBytes: number
        imagesCount: number
      }
    }
    hf: {
      available: boolean
      repo: string
      usedBytes: number
      limitBytes: number
      fileCount: number
    }
    tg: {
      available: boolean
      chatId: string
      usedBytes: number
      limitBytes: number
      fileCount: number
      chunkCount: number
      chunkBytes: number
    }
  }
}

export interface IStorageProbeResult {
  ok: boolean
  provider: StorageProviderId
  message: string
  detail?: Record<string, unknown>
}

export function getPublicSiteConfig() {
  return http.get<ISiteConfig>('/site/config', undefined, undefined, { hideErrorToast: true })
}

export function getAdminSiteSettings() {
  return http.get<IAdminSiteSettings>('/admin/site')
}

export function updateAdminSiteSettings(data: ISiteConfig) {
  return http.put<IAdminSiteSettings>('/admin/site', data)
}

export function probeShareOrigin(origin: string) {
  return http.post<ISiteProbeResult>('/admin/site/probe', { origin }, undefined, { hideErrorToast: true })
}

export function getAdminStorage() {
  return http.get<IStorageOverview>('/admin/storage')
}

export function updateAdminStorage(data: {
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
  tgOwnerUserId?: number
  tgAllowedUserIds?: string
  r2ColdMigrateThresholdPct?: number
  r2ColdMigrateDays?: number
  r2ColdMigrateTarget?: 'hf' | 'tg'
  hfAiEnabled?: boolean
  hfAiModel?: string
  hfSpaceUrl?: string
  hfSpaceSecret?: string
}) {
  return http.put<IStorageOverview>('/admin/storage', data)
}

export function triggerAdminBackup() {
  return http.post<NonNullable<IStorageOverview['backupStatus']>>('/admin/storage/backup')
}

export function triggerAdminColdMigrate() {
  return http.post<{ ran: boolean, migratedCount: number, freedBytes: number, target: string, reason: string }>('/admin/storage/cold-migrate')
}

export function registerAdminTgWebhook() {
  return http.post<{ ok: boolean, webhookUrl: string, pendingUpdateCount?: number, lastErrorMessage?: string }>('/admin/storage/tg-webhook')
}

export function probeAdminStorage(data: {
  provider: StorageProviderId
  hfRepo?: string
  hfToken?: string
  tgBotToken?: string
  tgChatId?: string
}) {
  return http.post<IStorageProbeResult>('/admin/storage/probe', data, undefined, { hideErrorToast: true })
}
