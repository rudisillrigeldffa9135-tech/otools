import type { DriveNodeRow } from '../drive'
import type { Env } from '../lib'
import { driveObjectKey, MAX_DIRECT_UPLOAD_SIZE, nodeStorageRef } from '../drive'
import { now } from '../lib'
import { getStorageConfig, R2_FREE_QUOTA_BYTES } from './config'
import { isProviderAvailable, storageDelete, storageGet, storagePut } from './router'

const KEY_COLD_MIGRATE_AT = 'storage_last_cold_migrate'

export interface ColdMigrateResult {
  ran: boolean
  migratedCount: number
  freedBytes: number
  target: 'hf' | 'tg'
  reason: string
}

/** 检查 R2 空间使用率并在超过阈值时将长期未访问的网盘旧文件自动下沉到 HF/TG */
export async function runR2ColdMigration(env: Env, force = false): Promise<ColdMigrateResult> {
  const cfg = await getStorageConfig(env)
  const target = cfg.r2ColdMigrateTarget
  if (!force && cfg.r2ColdMigrateThresholdPct <= 0) {
    return { ran: false, migratedCount: 0, freedBytes: 0, target, reason: '未开启自动冷迁移' }
  }
  if (!env.FILES) {
    return { ran: false, migratedCount: 0, freedBytes: 0, target, reason: '未绑定 R2 存储' }
  }
  if (!isProviderAvailable(env, cfg, target)) {
    return { ran: false, migratedCount: 0, freedBytes: 0, target, reason: `目标存储 ${target.toUpperCase()} 未启用` }
  }

  const t = now()
  if (!force) {
    const lastRow = await env.DB.prepare('SELECT value FROM site_settings WHERE key = ?')
      .bind(KEY_COLD_MIGRATE_AT)
      .first<{ value: string }>()
      .catch(() => null)
    const lastAt = Number(lastRow?.value || 0)
    if (lastAt > 0 && t - lastAt < 6 * 3600) {
      return { ran: false, migratedCount: 0, freedBytes: 0, target, reason: '距上次冷迁移不足 6 小时' }
    }
  }

  const driveR2 = await env.DB.prepare(
    `SELECT COALESCE(SUM(size), 0) AS bytes FROM drive_nodes WHERE is_dir = 0 AND storage_provider = 'r2'`,
  ).first<{ bytes: number }>().catch(() => ({ bytes: 0 }))
  const filesR2 = await env.DB.prepare(
    'SELECT COALESCE(SUM(size), 0) AS bytes FROM files WHERE burned = 0',
  ).first<{ bytes: number }>().catch(() => ({ bytes: 0 }))
  const imagesR2 = await env.DB.prepare(
    'SELECT COALESCE(SUM(size), 0) AS bytes FROM images',
  ).first<{ bytes: number }>().catch(() => ({ bytes: 0 }))

  const usedBytes = (driveR2?.bytes ?? 0) + (filesR2?.bytes ?? 0) + (imagesR2?.bytes ?? 0)
  const thresholdBytes = Math.floor((R2_FREE_QUOTA_BYTES * (cfg.r2ColdMigrateThresholdPct || 80)) / 100)

  if (!force && usedBytes < thresholdBytes) {
    return { ran: false, migratedCount: 0, freedBytes: 0, target, reason: 'R2 用量尚未达到预警阈值' }
  }

  const cutoff = t - cfg.r2ColdMigrateDays * 86400
  const maxSize = target === 'hf' ? MAX_DIRECT_UPLOAD_SIZE : 100 * 1024 * 1024
  const { results: candidates } = await env.DB.prepare(
    `SELECT * FROM drive_nodes
     WHERE is_dir = 0 AND trashed_at = 0 AND storage_provider = 'r2' AND r2_key != ''
       AND updated_at <= ? AND size <= ?
     ORDER BY updated_at ASC LIMIT 5`,
  ).bind(cutoff, maxSize).all<DriveNodeRow>()

  let migratedCount = 0
  let freedBytes = 0

  for (const node of candidates) {
    const oldRef = nodeStorageRef(node)
    const obj = await storageGet(env, oldRef)
    if (!obj || !obj.body)
      continue
    const newKey = driveObjectKey(node.user_id)
    const newRef = await storagePut(env, target, newKey, obj.body, { mime: node.mime, fileName: node.name })
    try {
      await env.DB.prepare(
        `UPDATE drive_nodes SET r2_key = ?, storage_provider = ?, storage_meta = ?, updated_at = ?
         WHERE id = ? AND user_id = ?`,
      ).bind(newRef.key, newRef.provider, newRef.meta || '', t, node.id, node.user_id).run()
      // 检查是否仍有其他节点复用旧 key（秒传）
      const stillUsed = await env.DB.prepare('SELECT 1 FROM drive_nodes WHERE r2_key = ? LIMIT 1').bind(oldRef.key).first()
      if (!stillUsed)
        await storageDelete(env, [oldRef]).catch(() => {})
      migratedCount++
      freedBytes += node.size
    }
    catch {
      await storageDelete(env, [newRef]).catch(() => {})
    }
  }

  await env.DB.prepare(
    `INSERT INTO site_settings (key, value, updated_at) VALUES (?, ?, ?)
     ON CONFLICT(key) DO UPDATE SET value = excluded.value, updated_at = excluded.updated_at`,
  ).bind(KEY_COLD_MIGRATE_AT, String(t), t).run()

  return {
    ran: true,
    migratedCount,
    freedBytes,
    target,
    reason: migratedCount ? `已将 ${migratedCount} 个冷文件迁移至 ${target.toUpperCase()}` : '暂无符合条件的冷文件',
  }
}
