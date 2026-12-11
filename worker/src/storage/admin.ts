import type { Env } from '../lib'
import type { StorageProviderId, StorageRoutingMode } from './types'
import { requireAdmin } from '../auth'
import { ApiError, readJson } from '../lib'
import { exportEncryptedD1Snapshot, getBackupStatus, runD1Backup } from './backup'
import { runR2ColdMigration } from './cold-migrate'
import { getStorageOverview, saveStorageConfig } from './config'
import { probeStorageProvider } from './router'
import { registerTgWebhook } from './tg-webhook'

export async function getAdminStorage(req: Request, env: Env) {
  await requireAdmin(req, env)
  const [overview, backupStatus] = await Promise.all([
    getStorageOverview(env),
    getBackupStatus(env),
  ])
  return { ...overview, backupStatus }
}

export async function updateAdminStorage(req: Request, env: Env) {
  await requireAdmin(req, env)
  const body = await readJson(req)
  await saveStorageConfig(env, {
    routingMode: body.routingMode as StorageRoutingMode | undefined,
    userRoutingMode: body.userRoutingMode as StorageRoutingMode | undefined,
    driveQuotaBytes: body.driveQuotaBytes !== undefined ? Number(body.driveQuotaBytes) : undefined,
    filesQuotaBytes: body.filesQuotaBytes !== undefined ? Number(body.filesQuotaBytes) : undefined,
    filesMaxCount: body.filesMaxCount !== undefined ? Number(body.filesMaxCount) : undefined,
    imagesQuotaBytes: body.imagesQuotaBytes !== undefined ? Number(body.imagesQuotaBytes) : undefined,
    imagesMaxCount: body.imagesMaxCount !== undefined ? Number(body.imagesMaxCount) : undefined,
    autoThresholdBytes: body.autoThresholdBytes !== undefined ? Number(body.autoThresholdBytes) : undefined,
    autoTgThresholdBytes: body.autoTgThresholdBytes !== undefined ? Number(body.autoTgThresholdBytes) : undefined,
    hfEnabled: body.hfEnabled !== undefined ? Boolean(body.hfEnabled) : undefined,
    hfRepo: typeof body.hfRepo === 'string' ? body.hfRepo : undefined,
    hfToken: typeof body.hfToken === 'string' ? body.hfToken : undefined,
    clearHfToken: Boolean(body.clearHfToken),
    tgEnabled: body.tgEnabled !== undefined ? Boolean(body.tgEnabled) : undefined,
    tgBotToken: typeof body.tgBotToken === 'string' ? body.tgBotToken : undefined,
    clearTgBotToken: Boolean(body.clearTgBotToken),
    tgChatId: typeof body.tgChatId === 'string' ? body.tgChatId : undefined,
    tgChunkSize: body.tgChunkSize !== undefined ? Number(body.tgChunkSize) : undefined,
    backupEnabled: body.backupEnabled !== undefined ? Boolean(body.backupEnabled) : undefined,
    backupIntervalHours: body.backupIntervalHours !== undefined ? Number(body.backupIntervalHours) : undefined,
    tgNotifyEnabled: body.tgNotifyEnabled !== undefined ? Boolean(body.tgNotifyEnabled) : undefined,
    tgWebhookEnabled: body.tgWebhookEnabled !== undefined ? Boolean(body.tgWebhookEnabled) : undefined,
    tgWebhookSecret: typeof body.tgWebhookSecret === 'string' ? body.tgWebhookSecret : undefined,
    tgOwnerUserId: body.tgOwnerUserId !== undefined ? Number(body.tgOwnerUserId) : undefined,
    tgAllowedUserIds: typeof body.tgAllowedUserIds === 'string' ? body.tgAllowedUserIds : undefined,
    r2ColdMigrateThresholdPct: body.r2ColdMigrateThresholdPct !== undefined ? Number(body.r2ColdMigrateThresholdPct) : undefined,
    r2ColdMigrateDays: body.r2ColdMigrateDays !== undefined ? Number(body.r2ColdMigrateDays) : undefined,
    r2ColdMigrateTarget: body.r2ColdMigrateTarget === 'tg' ? 'tg' : (body.r2ColdMigrateTarget === 'hf' ? 'hf' : undefined),
    hfAiEnabled: body.hfAiEnabled !== undefined ? Boolean(body.hfAiEnabled) : undefined,
    hfAiModel: typeof body.hfAiModel === 'string' ? body.hfAiModel : undefined,
    hfSpaceUrl: typeof body.hfSpaceUrl === 'string' ? body.hfSpaceUrl : undefined,
    hfSpaceSecret: typeof body.hfSpaceSecret === 'string' ? body.hfSpaceSecret : undefined,
  })
  const [overview, backupStatus] = await Promise.all([
    getStorageOverview(env),
    getBackupStatus(env),
  ])
  return { ...overview, backupStatus }
}

export async function probeAdminStorage(req: Request, env: Env) {
  await requireAdmin(req, env)
  const body = await readJson(req)
  const provider = body.provider as StorageProviderId
  if (provider !== 'r2' && provider !== 'hf' && provider !== 'tg')
    throw new ApiError(400, '不支持的存储类型')
  return probeStorageProvider(env, provider, {
    hfRepo: typeof body.hfRepo === 'string' ? body.hfRepo : undefined,
    hfToken: typeof body.hfToken === 'string' ? body.hfToken : undefined,
    tgBotToken: typeof body.tgBotToken === 'string' ? body.tgBotToken : undefined,
    tgChatId: typeof body.tgChatId === 'string' ? body.tgChatId : undefined,
  })
}

export async function triggerAdminBackup(req: Request, env: Env) {
  await requireAdmin(req, env)
  return runD1Backup(env, true)
}

export async function downloadAdminBackup(req: Request, env: Env) {
  await requireAdmin(req, env)
  const snap = await exportEncryptedD1Snapshot(env)
  const stamp = new Date().toISOString().replace(/[:T]/g, '-').slice(0, 19)
  return new Response(snap.bytes, {
    status: 200,
    headers: {
      'Content-Type': 'application/octet-stream',
      'Content-Disposition': `attachment; filename="otools-d1-${stamp}.enc"`,
      'Cache-Control': 'no-store',
    },
  })
}

export async function triggerAdminColdMigrate(req: Request, env: Env) {
  await requireAdmin(req, env)
  return runR2ColdMigration(env, true)
}

export async function registerAdminTgWebhook(req: Request, env: Env) {
  await requireAdmin(req, env)
  return registerTgWebhook(req, env)
}
