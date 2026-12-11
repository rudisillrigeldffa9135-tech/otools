import type { Env } from '../lib'
import { decryptJson, encryptJson } from '../crypto'
import { ApiError, now } from '../lib'
import { getStorageConfig, isProviderAvailableForConfig } from './config'
import { hfPut } from './hf'
import { tgSendChunk } from './tg'

const KEY_BACKUP_STATUS = 'storage_backup_status'

export interface BackupStatus {
  lastBackupAt: number
  lastStatus: 'ok' | 'error' | 'never'
  lastTargets: string[]
  lastSizeBytes: number
  lastMessage: string
}

export async function getBackupStatus(env: Env): Promise<BackupStatus> {
  try {
    const row = await env.DB.prepare('SELECT value FROM site_settings WHERE key = ?')
      .bind(KEY_BACKUP_STATUS)
      .first<{ value: string }>()
    if (row?.value)
      return JSON.parse(row.value) as BackupStatus
  }
  catch {}
  return {
    lastBackupAt: 0,
    lastStatus: 'never',
    lastTargets: [],
    lastSizeBytes: 0,
    lastMessage: '尚未执行过备份',
  }
}

async function saveBackupStatus(env: Env, status: BackupStatus) {
  await env.DB.prepare(
    `INSERT INTO site_settings (key, value, updated_at) VALUES (?, ?, ?)
     ON CONFLICT(key) DO UPDATE SET value = excluded.value, updated_at = excluded.updated_at`,
  ).bind(KEY_BACKUP_STATUS, JSON.stringify(status), now()).run()
}

const SKIP_TABLES = new Set(['d1_migrations', 'sessions', 'rate_limits', 'cache'])

/** 导出 D1 全库核心业务表并使用 VAULT_KEY（AES-GCM）加密 */
export async function exportEncryptedD1Snapshot(env: Env) {
  if (!env.VAULT_KEY)
    throw new ApiError(500, '未配置 VAULT_KEY，无法加密备份')

  const { results: tables } = await env.DB.prepare(
    `SELECT name FROM sqlite_master WHERE type = 'table' AND name NOT LIKE 'sqlite_%' ORDER BY name`,
  ).all<{ name: string }>()

  const data: Record<string, unknown[]> = {}
  let totalRows = 0
  for (const { name } of tables) {
    if (SKIP_TABLES.has(name))
      continue
    const { results } = await env.DB.prepare(`SELECT * FROM "${name.replace(/"/g, '')}"`).all()
    data[name] = results
    totalRows += results.length
  }

  const snapshot = {
    version: 1,
    exportedAt: now(),
    totalRows,
    tables: data,
  }
  const encrypted = await encryptJson(env.VAULT_KEY, 0, snapshot)
  return {
    encrypted,
    bytes: new TextEncoder().encode(encrypted),
    totalRows,
    tableCount: Object.keys(data).length,
  }
}

/** 解密 D1 快照（供校验或恢复工具使用） */
export async function decryptD1Snapshot(env: Env, encrypted: string) {
  if (!env.VAULT_KEY)
    throw new ApiError(500, '未配置 VAULT_KEY')
  return decryptJson<{ version: number, exportedAt: number, totalRows: number, tables: Record<string, unknown[]> }>(
    env.VAULT_KEY,
    0,
    encrypted,
  )
}

export async function runD1Backup(env: Env, force = false): Promise<BackupStatus> {
  const cfg = await getStorageConfig(env)
  const prev = await getBackupStatus(env)
  const t = now()
  if (!force) {
    if (!cfg.backupEnabled)
      return prev
    if (prev.lastBackupAt > 0 && t - prev.lastBackupAt < cfg.backupIntervalHours * 3600)
      return prev
  }

  const hasTg = isProviderAvailableForConfig(cfg, 'tg')
  const hasHf = isProviderAvailableForConfig(cfg, 'hf')
  if (!hasTg && !hasHf) {
    const errStatus: BackupStatus = {
      lastBackupAt: t,
      lastStatus: 'error',
      lastTargets: [],
      lastSizeBytes: 0,
      lastMessage: '未启用 Telegram 或 Hugging Face 存储，无法异地备份',
    }
    if (force)
      await saveBackupStatus(env, errStatus)
    return errStatus
  }

  try {
    const snap = await exportEncryptedD1Snapshot(env)
    const stamp = new Date(t * 1000).toISOString().replace(/[:T]/g, '-').slice(0, 19)
    const filename = `otools-d1-${stamp}.enc`
    const targets: string[] = []
    const errors: string[] = []

    if (hasTg) {
      try {
        await tgSendChunk(cfg, snap.bytes, filename, `🗄️ D1 数据库加密备份 (${snap.tableCount} 表 / ${snap.totalRows} 条)`)
        targets.push('tg')
      }
      catch (e) {
        errors.push(`TG: ${e instanceof Error ? e.message : String(e)}`)
      }
    }

    if (hasHf) {
      try {
        await hfPut(cfg, `backups/${filename}`, snap.bytes, { mime: 'application/octet-stream' })
        targets.push('hf')
      }
      catch (e) {
        errors.push(`HF: ${e instanceof Error ? e.message : String(e)}`)
      }
    }

    const status: BackupStatus = {
      lastBackupAt: t,
      lastStatus: targets.length ? 'ok' : 'error',
      lastTargets: targets,
      lastSizeBytes: snap.bytes.byteLength,
      lastMessage: targets.length
        ? `已备份 ${snap.tableCount} 张表（${snap.totalRows} 条记录）至 ${targets.join(' + ').toUpperCase()}${errors.length ? `；部分失败：${errors.join('；')}` : ''}`
        : `备份失败：${errors.join('；')}`,
    }
    await saveBackupStatus(env, status)
    return status
  }
  catch (e) {
    const errStatus: BackupStatus = {
      lastBackupAt: t,
      lastStatus: 'error',
      lastTargets: [],
      lastSizeBytes: 0,
      lastMessage: e instanceof Error ? e.message : '备份异常',
    }
    await saveBackupStatus(env, errStatus)
    return errStatus
  }
}
