import type { Env, SessionUser } from './lib'
import type { StorageObjectRef, StorageProviderId } from './storage/types'
import { optionalUser, requireUser } from './auth'
import { hashPassword, randomToken, sha256Hex, toBase64, verifyPassword } from './crypto'
import { sanitizeName } from './files'
import { ApiError, isUniqueViolation, now, pbkdf2Iterations, readJson, str } from './lib'
import { normalizeCode, randomPasteCode } from './paste'
import { assertNotLimited, clientKey, recordFailure } from './ratelimit'
import { getStorageConfig } from './storage/config'
import { assertAnyStorageAvailable, isProviderAvailable, resolveTargetProviderForUser, storageDelete, storageGet, storagePut } from './storage/router'
import { saveStorageChunks, tgSendChunk } from './storage/tg'

/**
 * 轻网盘：逻辑目录树存 D1，文件实体存 R2（drive/{userId}/{uuid}）。
 * - 逻辑树与物理 Blob 解耦，支持目录快速移动/重命名/回收站与 SHA-256 秒传
 * - 大文件支持 R2 Multipart 分片上传，突破 Workers 单次请求体限制
 * - 支持短期签名直链 + Range 断点续传（在线音视频播放）
 * - 支持公开外链分享与 WebDAV 独立凭证管理
 */

export const DEFAULT_DRIVE_QUOTA = 5 * 1024 * 1024 * 1024 // 5 GB
export const MAX_DIRECT_UPLOAD_SIZE = 50 * 1024 * 1024 // 50 MB
export const MAX_MULTIPART_FILE_SIZE = 5 * 1024 * 1024 * 1024 // 5 GB
export const MAX_TEXT_PREVIEW_BYTES = 512 * 1024 // 512 KB
export const TRASH_RETENTION_SECONDS = 30 * 86400 // 30 天
const DOWNLOAD_TOKEN_TTL = 30 * 60
const SHARE_WINDOW = 10 * 60

export interface DriveNodeRow {
  id: number
  user_id: number
  parent_id: number
  is_dir: number
  name: string
  size: number
  mime: string
  sha256: string
  r2_key: string
  storage_provider?: StorageProviderId
  storage_meta?: string
  trashed_at: number
  created_at: number
  updated_at: number
}

export interface DriveShareRow {
  id: number
  code: string
  user_id: number
  node_id: number
  password_hash: string
  expires_at: number
  downloads: number
  created_at: number
}

export interface WebdavTokenRow {
  id: number
  user_id: number
  name: string
  username: string
  secret_hash: string
  root_node_id: number
  readonly: number
  last_used_at: number
  created_at: number
}

export function driveBucket(env: Env) {
  if (!env.FILES)
    throw new ApiError(503, '服务器尚未开通 R2 存储，轻网盘暂不可用，请联系管理员')
  return env.FILES
}

export function nodeStorageRef(node: Pick<DriveNodeRow, 'r2_key' | 'storage_provider' | 'storage_meta'>): StorageObjectRef {
  return {
    provider: node.storage_provider || 'r2',
    key: node.r2_key,
    meta: node.storage_meta || '',
  }
}

export function driveQuotaLimit(env: Env) {
  const n = Number(env.DRIVE_QUOTA_BYTES)
  return Number.isFinite(n) && n > 0 ? n : DEFAULT_DRIVE_QUOTA
}

export function driveObjectKey(userId: number, id = crypto.randomUUID()) {
  return `drive/${userId}/${id}`
}

export function sanitizeDriveName(raw: string) {
  const cleaned = sanitizeName(raw)
  if (!cleaned || cleaned === '.' || cleaned === '..')
    throw new ApiError(400, '名称不合法')
  return cleaned
}

export function sanitizeMime(mime: string | null | undefined) {
  const m = (mime || '').split(';')[0].trim().toLowerCase()
  return /^[\w.+-]+\/[\w.+-]+$/.test(m) ? m : 'application/octet-stream'
}

export function toNodeDto(row: DriveNodeRow) {
  return {
    id: row.id,
    parentId: row.parent_id,
    isDir: !!row.is_dir,
    name: row.name,
    size: row.size,
    mime: row.mime,
    sha256: row.sha256,
    storageProvider: (row.storage_provider || 'r2') as StorageProviderId,
    trashedAt: row.trashed_at || null,
    createdAt: row.created_at,
    updatedAt: row.updated_at,
  }
}

export async function getQuotaInfo(env: Env, userId: number) {
  const [row, cfg] = await Promise.all([
    env.DB.prepare(
      'SELECT COALESCE(SUM(size), 0) AS used, COUNT(*) AS count FROM drive_nodes WHERE user_id = ? AND is_dir = 0',
    ).bind(userId).first<{ used: number, count: number }>(),
    getStorageConfig(env),
  ])
  return {
    used: row?.used ?? 0,
    total: cfg.driveQuotaBytes,
    count: row?.count ?? 0,
  }
}

export async function checkQuota(env: Env, userId: number, addBytes: number) {
  if (addBytes <= 0)
    return
  const quota = await getQuotaInfo(env, userId)
  if (quota.total > 0 && quota.used + addBytes > quota.total)
    throw new ApiError(400, '网盘空间不足，请先清理文件或回收站')
}

export async function getActiveNode(env: Env, userId: number, nodeId: number) {
  if (!Number.isInteger(nodeId) || nodeId <= 0)
    throw new ApiError(400, '无效的文件节点')
  const row = await env.DB.prepare(
    'SELECT * FROM drive_nodes WHERE id = ? AND user_id = ? AND trashed_at = 0',
  ).bind(nodeId, userId).first<DriveNodeRow>()
  if (!row)
    throw new ApiError(404, '文件或文件夹不存在')
  return row
}

async function ensureParentDir(env: Env, userId: number, parentId: number) {
  if (parentId === 0)
    return null
  const dir = await getActiveNode(env, userId, parentId)
  if (!dir.is_dir)
    throw new ApiError(400, '目标父节点不是文件夹')
  return dir
}

async function buildBreadcrumbs(env: Env, userId: number, folderId: number, stopAtId = 0) {
  const crumbs: { id: number, name: string }[] = []
  let cur = folderId
  const seen = new Set<number>()
  while (cur > 0 && cur !== stopAtId && !seen.has(cur) && crumbs.length < 32) {
    seen.add(cur)
    const row = await env.DB.prepare(
      'SELECT id, parent_id, name FROM drive_nodes WHERE id = ? AND user_id = ? AND trashed_at = 0',
    ).bind(cur, userId).first<{ id: number, parent_id: number, name: string }>()
    if (!row)
      break
    crumbs.unshift({ id: row.id, name: row.name })
    cur = row.parent_id
  }
  return crumbs
}

/** 收集节点及其所有后代 ID（用于递归移动检查、回收站、彻底删除） */
async function collectSubtreeIds(env: Env, userId: number, rootIds: number[], trashedFilter?: number) {
  const all = new Set<number>()
  const frontier = [...new Set(rootIds.filter(id => Number.isInteger(id) && id > 0))]
  while (frontier.length) {
    const batch = frontier.splice(0, 80)
    const fresh: number[] = []
    for (const id of batch) {
      if (!all.has(id)) {
        all.add(id)
        fresh.push(id)
      }
    }
    if (!fresh.length)
      continue
    const placeholders = fresh.map(() => '?').join(',')
    const extra = trashedFilter === undefined ? '' : ' AND trashed_at = ?'
    const args: unknown[] = [userId, ...fresh]
    if (trashedFilter !== undefined)
      args.push(trashedFilter)
    const { results } = await env.DB.prepare(
      `SELECT id FROM drive_nodes WHERE user_id = ? AND parent_id IN (${placeholders})${extra}`,
    ).bind(...args).all<{ id: number }>()
    for (const r of results) {
      if (!all.has(r.id))
        frontier.push(r.id)
    }
  }
  return [...all]
}

async function deleteUnusedStorageObjects(env: Env, refs: StorageObjectRef[]) {
  const byKey = new Map<string, StorageObjectRef>()
  for (const r of refs) {
    if (r.key)
      byKey.set(`${r.provider}:${r.key}`, r)
  }
  const unique = [...byKey.values()]
  if (!unique.length)
    return
  const toDelete: StorageObjectRef[] = []
  const keys = unique.map(u => u.key)
  for (let i = 0; i < keys.length; i += 80) {
    const chunk = keys.slice(i, i + 80)
    const { results } = await env.DB.prepare(
      `SELECT r2_key FROM drive_nodes WHERE r2_key IN (${chunk.map(() => '?').join(',')})`,
    ).bind(...chunk).all<{ r2_key: string }>()
    const stillUsed = new Set(results.map(r => r.r2_key))
    for (const u of unique) {
      if (chunk.includes(u.key) && !stillUsed.has(u.key))
        toDelete.push(u)
    }
  }
  await storageDelete(env, toDelete)
}

async function resolveUniqueName(env: Env, userId: number, parentId: number, desired: string) {
  const { results } = await env.DB.prepare(
    'SELECT name FROM drive_nodes WHERE user_id = ? AND parent_id = ? AND trashed_at = 0',
  ).bind(userId, parentId).all<{ name: string }>()
  const existing = new Set(results.map(r => r.name))
  if (!existing.has(desired))
    return desired
  const dot = desired.lastIndexOf('.')
  const base = dot > 0 ? desired.slice(0, dot) : desired
  const ext = dot > 0 ? desired.slice(dot) : ''
  for (let i = 1; i < 1000; i++) {
    const candidate = `${base} (${i})${ext}`
    if (!existing.has(candidate))
      return candidate
  }
  return `${base} (${Date.now()})${ext}`
}

/* ---------------- 目录浏览与基础操作 ---------------- */

export async function listNodes(req: Request, env: Env) {
  const user = await requireUser(req, env)
  const url = new URL(req.url)
  const trashed = url.searchParams.get('trashed') === '1'
  const q = (url.searchParams.get('q') || '').trim()
  const parentId = Number(url.searchParams.get('parentId') || 0)
  if (!Number.isInteger(parentId) || parentId < 0)
    throw new ApiError(400, '目录参数不正确')

  let rows: DriveNodeRow[] = []
  let breadcrumbs: { id: number, name: string }[] = []

  if (trashed) {
    const res = await env.DB.prepare(
      `SELECT * FROM drive_nodes WHERE user_id = ? AND trashed_at > 0
       ORDER BY trashed_at DESC, is_dir DESC, name ASC LIMIT 500`,
    ).bind(user.id).all<DriveNodeRow>()
    rows = res.results
  }
  else if (q) {
    const like = `%${q.replace(/[%_]/g, '\\$&')}%`
    const res = await env.DB.prepare(
      `SELECT * FROM drive_nodes WHERE user_id = ? AND trashed_at = 0 AND name LIKE ? ESCAPE '\\'
       ORDER BY is_dir DESC, updated_at DESC, id DESC LIMIT 200`,
    ).bind(user.id, like).all<DriveNodeRow>()
    rows = res.results
  }
  else {
    await ensureParentDir(env, user.id, parentId)
    const res = await env.DB.prepare(
      `SELECT * FROM drive_nodes WHERE user_id = ? AND parent_id = ? AND trashed_at = 0
       ORDER BY is_dir DESC, name COLLATE NOCASE ASC`,
    ).bind(user.id, parentId).all<DriveNodeRow>()
    rows = res.results
    if (parentId > 0)
      breadcrumbs = await buildBreadcrumbs(env, user.id, parentId)
  }

  const quota = await getQuotaInfo(env, user.id)
  const cfg = await getStorageConfig(env)
  const availableProviders: StorageProviderId[] = (['r2', 'hf', 'tg'] as StorageProviderId[])
    .filter(id => isProviderAvailable(env, cfg, id))
  const items = await Promise.all(rows.map(async (r) => {
    const dto = toNodeDto(r)
    if (!r.is_dir && !r.trashed_at) {
      const token = await createDownloadToken(env, r.id, user.id)
      const qToken = encodeURIComponent(token)
      return {
        ...dto,
        downloadPath: `/api/drive/raw/${r.id}?t=${qToken}`,
        previewPath: `/api/drive/raw/${r.id}?t=${qToken}&inline=1`,
      }
    }
    return dto
  }))
  return {
    items,
    breadcrumbs,
    quota,
    storage: {
      routingMode: cfg.routingMode,
      availableProviders,
    },
  }
}

export async function createDirNode(env: Env, userId: number, parentId: number, rawName: string) {
  await ensureParentDir(env, userId, parentId)
  const name = sanitizeDriveName(rawName)
  const t = now()
  try {
    const row = await env.DB.prepare(
      `INSERT INTO drive_nodes (user_id, parent_id, is_dir, name, size, mime, sha256, r2_key, trashed_at, created_at, updated_at)
       VALUES (?, ?, 1, ?, 0, 'inode/directory', '', '', 0, ?, ?) RETURNING *`,
    ).bind(userId, parentId, name, t, t).first<DriveNodeRow>()
    return row!
  }
  catch (e) {
    if (isUniqueViolation(e))
      throw new ApiError(409, `当前目录下已存在「${name}」`)
    throw e
  }
}

export async function createFolder(req: Request, env: Env) {
  const user = await requireUser(req, env)
  const body = await readJson(req)
  const parentId = Number(body.parentId ?? 0)
  if (!Number.isInteger(parentId) || parentId < 0)
    throw new ApiError(400, '父目录参数不正确')
  const name = str(body.name, '文件夹名称', { required: true, max: 200 })
  const row = await createDirNode(env, user.id, parentId, name)
  return toNodeDto(row)
}

export async function renameNode(req: Request, env: Env, params: Record<string, string>) {
  const user = await requireUser(req, env)
  const id = Number(params.id)
  const node = await getActiveNode(env, user.id, id)
  const body = await readJson(req)
  const name = sanitizeDriveName(str(body.name, '新名称', { required: true, max: 200 }))
  if (name === node.name)
    return toNodeDto(node)
  try {
    const updated = await env.DB.prepare(
      'UPDATE drive_nodes SET name = ?, updated_at = ? WHERE id = ? AND user_id = ? RETURNING *',
    ).bind(name, now(), id, user.id).first<DriveNodeRow>()
    return toNodeDto(updated!)
  }
  catch (e) {
    if (isUniqueViolation(e))
      throw new ApiError(409, `当前目录下已存在「${name}」`)
    throw e
  }
}

function parseIds(raw: unknown): number[] {
  if (!Array.isArray(raw) || !raw.length)
    throw new ApiError(400, '请选择至少一个项目')
  const ids = raw.map(Number).filter(n => Number.isInteger(n) && n > 0)
  if (!ids.length)
    throw new ApiError(400, '项目参数不正确')
  return [...new Set(ids)]
}

export async function moveNodeTo(env: Env, userId: number, nodeId: number, targetParentId: number, newName?: string, overwrite = false) {
  const node = await getActiveNode(env, userId, nodeId)
  await ensureParentDir(env, userId, targetParentId)
  if (node.is_dir && targetParentId > 0) {
    if (targetParentId === node.id)
      throw new ApiError(400, '不能移动到自身目录下')
    const subtree = await collectSubtreeIds(env, userId, [node.id], 0)
    if (subtree.includes(targetParentId))
      throw new ApiError(400, '不能移动到自身子目录下')
  }
  const finalName = newName ? sanitizeDriveName(newName) : node.name
  const conflict = await env.DB.prepare(
    'SELECT * FROM drive_nodes WHERE user_id = ? AND parent_id = ? AND name = ? AND trashed_at = 0 AND id != ?',
  ).bind(userId, targetParentId, finalName, node.id).first<DriveNodeRow>()
  if (conflict) {
    if (!overwrite)
      throw new ApiError(409, `目标目录下已存在「${finalName}」`)
    await purgeNodesByIds(env, userId, [conflict.id])
  }
  const updated = await env.DB.prepare(
    'UPDATE drive_nodes SET parent_id = ?, name = ?, updated_at = ? WHERE id = ? AND user_id = ? RETURNING *',
  ).bind(targetParentId, finalName, now(), node.id, userId).first<DriveNodeRow>()
  return updated!
}

export async function moveNodes(req: Request, env: Env) {
  const user = await requireUser(req, env)
  const body = await readJson(req)
  const ids = parseIds(body.ids)
  const targetParentId = Number(body.targetParentId ?? 0)
  if (!Number.isInteger(targetParentId) || targetParentId < 0)
    throw new ApiError(400, '目标目录参数不正确')
  for (const id of ids)
    await moveNodeTo(env, user.id, id, targetParentId)
  return null
}

async function copySingleTree(env: Env, userId: number, src: DriveNodeRow, targetParentId: number, desiredName: string): Promise<number> {
  const t = now()
  const name = await resolveUniqueName(env, userId, targetParentId, desiredName)
  const created = await env.DB.prepare(
    `INSERT INTO drive_nodes (user_id, parent_id, is_dir, name, size, mime, sha256, r2_key, storage_provider, storage_meta, trashed_at, created_at, updated_at)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 0, ?, ?) RETURNING *`,
  ).bind(userId, targetParentId, src.is_dir, name, src.size, src.mime, src.sha256, src.r2_key, src.storage_provider || 'r2', src.storage_meta || '', t, t).first<DriveNodeRow>()
  if (src.is_dir) {
    const { results } = await env.DB.prepare(
      'SELECT * FROM drive_nodes WHERE user_id = ? AND parent_id = ? AND trashed_at = 0',
    ).bind(userId, src.id).all<DriveNodeRow>()
    for (const child of results)
      await copySingleTree(env, userId, child, created!.id, child.name)
  }
  return created!.id
}

export async function copyNodeTo(env: Env, userId: number, nodeId: number, targetParentId: number, newName?: string, overwrite = false) {
  const src = await getActiveNode(env, userId, nodeId)
  await ensureParentDir(env, userId, targetParentId)
  if (src.is_dir && targetParentId > 0) {
    const subtree = await collectSubtreeIds(env, userId, [src.id], 0)
    if (subtree.includes(targetParentId))
      throw new ApiError(400, '不能复制到自身子目录下')
  }
  // 统计复制所需空间（不包含目录自身）
  const subtreeIds = await collectSubtreeIds(env, userId, [src.id], 0)
  let totalBytes = 0
  for (let i = 0; i < subtreeIds.length; i += 80) {
    const chunk = subtreeIds.slice(i, i + 80)
    const row = await env.DB.prepare(
      `SELECT COALESCE(SUM(size), 0) AS bytes FROM drive_nodes WHERE user_id = ? AND is_dir = 0 AND id IN (${chunk.map(() => '?').join(',')})`,
    ).bind(userId, ...chunk).first<{ bytes: number }>()
    totalBytes += row?.bytes ?? 0
  }
  await checkQuota(env, userId, totalBytes)

  const desiredName = newName ? sanitizeDriveName(newName) : src.name
  if (overwrite) {
    const conflict = await env.DB.prepare(
      'SELECT id FROM drive_nodes WHERE user_id = ? AND parent_id = ? AND name = ? AND trashed_at = 0',
    ).bind(userId, targetParentId, desiredName).first<{ id: number }>()
    if (conflict)
      await purgeNodesByIds(env, userId, [conflict.id])
  }
  return copySingleTree(env, userId, src, targetParentId, desiredName)
}

export async function copyNodes(req: Request, env: Env) {
  const user = await requireUser(req, env)
  const body = await readJson(req)
  const ids = parseIds(body.ids)
  const targetParentId = Number(body.targetParentId ?? 0)
  if (!Number.isInteger(targetParentId) || targetParentId < 0)
    throw new ApiError(400, '目标目录参数不正确')
  for (const id of ids)
    await copyNodeTo(env, user.id, id, targetParentId)
  return null
}

export async function trashNodeIds(env: Env, userId: number, ids: number[]) {
  const t = now()
  const allIds = await collectSubtreeIds(env, userId, ids, 0)
  if (!allIds.length)
    return 0
  for (let i = 0; i < allIds.length; i += 80) {
    const chunk = allIds.slice(i, i + 80)
    await env.DB.prepare(
      `UPDATE drive_nodes SET trashed_at = ?, updated_at = ? WHERE user_id = ? AND trashed_at = 0 AND id IN (${chunk.map(() => '?').join(',')})`,
    ).bind(t, t, userId, ...chunk).run()
  }
  return allIds.length
}

export async function trashNodes(req: Request, env: Env) {
  const user = await requireUser(req, env)
  const body = await readJson(req)
  await trashNodeIds(env, user.id, parseIds(body.ids))
  return null
}

export async function restoreNodes(req: Request, env: Env) {
  const user = await requireUser(req, env)
  const body = await readJson(req)
  const ids = parseIds(body.ids)
  const t = now()

  for (const id of ids) {
    const row = await env.DB.prepare(
      'SELECT * FROM drive_nodes WHERE id = ? AND user_id = ? AND trashed_at > 0',
    ).bind(id, user.id).first<DriveNodeRow>()
    if (!row)
      continue

    // 原父目录若不存在或仍在回收站中，则还原到根目录
    let targetParent = row.parent_id
    if (targetParent > 0) {
      const parent = await env.DB.prepare(
        'SELECT id FROM drive_nodes WHERE id = ? AND user_id = ? AND is_dir = 1 AND trashed_at = 0',
      ).bind(targetParent, user.id).first<{ id: number }>()
      if (!parent)
        targetParent = 0
    }
    const safeName = await resolveUniqueName(env, user.id, targetParent, row.name)
    await env.DB.prepare(
      'UPDATE drive_nodes SET parent_id = ?, name = ?, trashed_at = 0, updated_at = ? WHERE id = ? AND user_id = ?',
    ).bind(targetParent, safeName, t, row.id, user.id).run()

    if (row.is_dir) {
      // 同批次被移入回收站的子孙节点一并还原
      const subIds = await collectSubtreeIds(env, user.id, [row.id])
      const children = subIds.filter(sid => sid !== row.id)
      for (let i = 0; i < children.length; i += 80) {
        const chunk = children.slice(i, i + 80)
        await env.DB.prepare(
          `UPDATE drive_nodes SET trashed_at = 0, updated_at = ? WHERE user_id = ? AND trashed_at = ? AND id IN (${chunk.map(() => '?').join(',')})`,
        ).bind(t, user.id, row.trashed_at, ...chunk).run()
      }
    }
  }
  return null
}

export async function purgeNodesByIds(env: Env, userId: number, ids: number[]) {
  const allIds = await collectSubtreeIds(env, userId, ids)
  if (!allIds.length)
    return 0
  const refs: StorageObjectRef[] = []
  for (let i = 0; i < allIds.length; i += 80) {
    const chunk = allIds.slice(i, i + 80)
    const { results } = await env.DB.prepare(
      `SELECT r2_key, storage_provider, storage_meta FROM drive_nodes WHERE user_id = ? AND r2_key != '' AND id IN (${chunk.map(() => '?').join(',')})`,
    ).bind(userId, ...chunk).all<Pick<DriveNodeRow, 'r2_key' | 'storage_provider' | 'storage_meta'>>()
    for (const r of results)
      refs.push(nodeStorageRef(r))
    await env.DB.prepare(
      `DELETE FROM drive_nodes WHERE user_id = ? AND id IN (${chunk.map(() => '?').join(',')})`,
    ).bind(userId, ...chunk).run()
  }
  await deleteUnusedStorageObjects(env, refs)
  return allIds.length
}

export async function purgeNodes(req: Request, env: Env) {
  const user = await requireUser(req, env)
  const body = await readJson(req)
  await purgeNodesByIds(env, user.id, parseIds(body.ids))
  return null
}

export async function emptyTrash(req: Request, env: Env) {
  const user = await requireUser(req, env)
  const { results } = await env.DB.prepare(
    'SELECT id FROM drive_nodes WHERE user_id = ? AND trashed_at > 0',
  ).bind(user.id).all<{ id: number }>()
  if (results.length)
    await purgeNodesByIds(env, user.id, results.map(r => r.id))
  return null
}

/* ---------------- 上传、秒传与分片上传 ---------------- */

async function upsertFileNode(
  env: Env,
  userId: number,
  parentId: number,
  name: string,
  meta: { size: number, mime: string, sha256: string, r2Key: string, storageProvider?: StorageProviderId, storageMeta?: string },
  overwrite = false,
) {
  await ensureParentDir(env, userId, parentId)
  const safeName = sanitizeDriveName(name)
  const existing = await env.DB.prepare(
    'SELECT * FROM drive_nodes WHERE user_id = ? AND parent_id = ? AND name = ? AND trashed_at = 0',
  ).bind(userId, parentId, safeName).first<DriveNodeRow>()

  const provider = meta.storageProvider || 'r2'
  const storageMeta = meta.storageMeta || ''
  const t = now()
  if (existing) {
    if (existing.is_dir)
      throw new ApiError(409, `同名文件夹「${safeName}」已存在`)
    if (overwrite) {
      const oldRef = nodeStorageRef(existing)
      const updated = await env.DB.prepare(
        `UPDATE drive_nodes SET size = ?, mime = ?, sha256 = ?, r2_key = ?, storage_provider = ?, storage_meta = ?, updated_at = ?
         WHERE id = ? AND user_id = ? RETURNING *`,
      ).bind(meta.size, meta.mime, meta.sha256, meta.r2Key, provider, storageMeta, t, existing.id, userId).first<DriveNodeRow>()
      if (oldRef.key && oldRef.key !== meta.r2Key)
        await deleteUnusedStorageObjects(env, [oldRef])
      return updated!
    }
    const uniqueName = await resolveUniqueName(env, userId, parentId, safeName)
    const inserted = await env.DB.prepare(
      `INSERT INTO drive_nodes (user_id, parent_id, is_dir, name, size, mime, sha256, r2_key, storage_provider, storage_meta, trashed_at, created_at, updated_at)
       VALUES (?, ?, 0, ?, ?, ?, ?, ?, ?, ?, 0, ?, ?) RETURNING *`,
    ).bind(userId, parentId, uniqueName, meta.size, meta.mime, meta.sha256, meta.r2Key, provider, storageMeta, t, t).first<DriveNodeRow>()
    return inserted!
  }

  const inserted = await env.DB.prepare(
    `INSERT INTO drive_nodes (user_id, parent_id, is_dir, name, size, mime, sha256, r2_key, storage_provider, storage_meta, trashed_at, created_at, updated_at)
     VALUES (?, ?, 0, ?, ?, ?, ?, ?, ?, ?, 0, ?, ?) RETURNING *`,
  ).bind(userId, parentId, safeName, meta.size, meta.mime, meta.sha256, meta.r2Key, provider, storageMeta, t, t).first<DriveNodeRow>()
  return inserted!
}

export async function instantUpload(req: Request, env: Env) {
  const user = await requireUser(req, env)
  await assertAnyStorageAvailable(env)
  const body = await readJson(req)
  const parentId = Number(body.parentId ?? 0)
  const name = str(body.name, '文件名', { required: true, max: 200 })
  const size = Number(body.size ?? 0)
  const sha256 = str(body.sha256, 'sha256', { required: true, min: 64, max: 64 }).toLowerCase()
  const mime = sanitizeMime(str(body.mime, 'mime', { max: 120 }))
  if (!Number.isInteger(parentId) || parentId < 0 || !Number.isFinite(size) || size < 0)
    throw new ApiError(400, '参数不正确')
  await ensureParentDir(env, user.id, parentId)
  await checkQuota(env, user.id, size)

  const hit = await env.DB.prepare(
    `SELECT r2_key, storage_provider, storage_meta, size, mime FROM drive_nodes
     WHERE user_id = ? AND sha256 = ? AND size = ? AND is_dir = 0 AND trashed_at = 0 AND r2_key != '' LIMIT 1`,
  ).bind(user.id, sha256, size).first<Pick<DriveNodeRow, 'r2_key' | 'storage_provider' | 'storage_meta' | 'size' | 'mime'>>()
  if (!hit)
    return { hit: false as const, node: null }

  const node = await upsertFileNode(env, user.id, parentId, name, {
    size: hit.size,
    mime: mime !== 'application/octet-stream' ? mime : hit.mime,
    sha256,
    r2Key: hit.r2_key,
    storageProvider: hit.storage_provider || 'r2',
    storageMeta: hit.storage_meta || '',
  })
  return { hit: true as const, node: toNodeDto(node) }
}

export async function uploadFile(req: Request, env: Env) {
  const user = await requireUser(req, env)
  await assertAnyStorageAvailable(env)
  const url = new URL(req.url)
  const contentType = req.headers.get('Content-Type') || ''

  let parentId = Number(url.searchParams.get('parentId') || 0)
  let name = 'file'
  let size = 0
  let mime = 'application/octet-stream'
  let sha256 = (url.searchParams.get('sha256') || '').trim().toLowerCase()
  let preferredProvider = url.searchParams.get('provider') || ''
  const overwrite = url.searchParams.get('overwrite') === '1'
  let ref: StorageObjectRef

  if (contentType.startsWith('multipart/form-data')) {
    const declared = Number(req.headers.get('Content-Length') || 0)
    if (declared > MAX_DIRECT_UPLOAD_SIZE + 128 * 1024)
      throw new ApiError(413, `单次表单上传最大 ${MAX_DIRECT_UPLOAD_SIZE / 1024 / 1024} MB`)
    const form = await req.formData()
    const file = form.get('file')
    if (!file || typeof file === 'string')
      throw new ApiError(400, '没有收到文件')
    parentId = Number(form.get('parentId') ?? parentId)
    if (!Number.isInteger(parentId) || parentId < 0)
      throw new ApiError(400, '目录参数不正确')
    name = String(form.get('name') || file.name || 'file')
    size = file.size
    mime = sanitizeMime(file.type)
    sha256 = String(form.get('sha256') || sha256).trim().toLowerCase()
    preferredProvider = String(form.get('provider') || preferredProvider || '')
    if (size > MAX_DIRECT_UPLOAD_SIZE)
      throw new ApiError(413, `单次上传最大 ${MAX_DIRECT_UPLOAD_SIZE / 1024 / 1024} MB，请使用分片上传`)
    await ensureParentDir(env, user.id, parentId)
    await checkQuota(env, user.id, size)
    const { provider } = await resolveTargetProviderForUser(env, user, size, preferredProvider || null)
    const key = driveObjectKey(user.id)
    ref = await storagePut(env, provider, key, file.stream() as ReadableStream<Uint8Array>, { mime, fileName: name })
  }
  else {
    if (!Number.isInteger(parentId) || parentId < 0)
      throw new ApiError(400, '目录参数不正确')
    size = Number(req.headers.get('Content-Length') || 0)
    if (size > MAX_DIRECT_UPLOAD_SIZE)
      throw new ApiError(413, `单次直传最大 ${MAX_DIRECT_UPLOAD_SIZE / 1024 / 1024} MB，请使用分片上传`)
    if (!req.body)
      throw new ApiError(400, '没有收到文件')
    let rawName = req.headers.get('X-File-Name') || url.searchParams.get('name') || 'file'
    try {
      rawName = decodeURIComponent(rawName)
    }
    catch {}
    name = rawName
    mime = sanitizeMime(contentType)
    await ensureParentDir(env, user.id, parentId)
    await checkQuota(env, user.id, size)
    const { provider } = await resolveTargetProviderForUser(env, user, size, preferredProvider || null)
    const key = driveObjectKey(user.id)
    ref = await storagePut(env, provider, key, req.body as ReadableStream<Uint8Array>, { mime, fileName: name })
  }

  try {
    const node = await upsertFileNode(env, user.id, parentId, name, {
      size,
      mime,
      sha256,
      r2Key: ref.key,
      storageProvider: ref.provider,
      storageMeta: ref.meta || '',
    }, overwrite)
    return toNodeDto(node)
  }
  catch (e) {
    await storageDelete(env, [ref]).catch(() => {})
    throw e
  }
}

export async function multipartInit(req: Request, env: Env) {
  const user = await requireUser(req, env)
  const body = await readJson(req)
  const parentId = Number(body.parentId ?? 0)
  const name = sanitizeDriveName(str(body.name, '文件名', { required: true, max: 200 }))
  const size = Number(body.size ?? 0)
  const mime = sanitizeMime(str(body.mime, 'mime', { max: 120 }))
  const preferred = str(body.provider, 'provider', { max: 16 })
  if (!Number.isInteger(parentId) || parentId < 0 || !Number.isFinite(size) || size <= 0)
    throw new ApiError(400, '参数不正确')
  if (size > MAX_MULTIPART_FILE_SIZE)
    throw new ApiError(413, '单文件不能超过 5 GB')
  await ensureParentDir(env, user.id, parentId)
  await checkQuota(env, user.id, size)

  const { provider, cfg } = await resolveTargetProviderForUser(env, user, size, preferred || null)
  const key = driveObjectKey(user.id)

  if (provider === 'tg') {
    return {
      uploadId: `tg:${crypto.randomUUID()}`,
      key,
      name,
      mime,
      provider: 'tg' as StorageProviderId,
      chunkSize: cfg.tgChunkSize,
    }
  }

  if (provider === 'hf') {
    throw new ApiError(400, 'Hugging Face 后端单次直传上限 50 MB；超过 50 MB 的大文件请选择 R2 或 Telegram 分片存储')
  }

  const r2 = driveBucket(env)
  const upload = await r2.createMultipartUpload(key, { httpMetadata: { contentType: mime } })
  return {
    uploadId: upload.uploadId,
    key,
    name,
    mime,
    provider: 'r2' as StorageProviderId,
    chunkSize: 10 * 1024 * 1024,
  }
}

export async function multipartPart(req: Request, env: Env) {
  const user = await requireUser(req, env)
  const url = new URL(req.url)
  const uploadId = url.searchParams.get('uploadId') || ''
  const key = url.searchParams.get('key') || ''
  const partNumber = Number(url.searchParams.get('partNumber') || 0)
  if (!uploadId || !key.startsWith(`drive/${user.id}/`))
    throw new ApiError(403, '无权操作该上传任务')
  if (!Number.isInteger(partNumber) || partNumber < 1 || partNumber > 10000)
    throw new ApiError(400, '分片编号不正确')
  if (!req.body)
    throw new ApiError(400, '缺少分片内容')

  if (uploadId.startsWith('tg:')) {
    const cfg = await getStorageConfig(env)
    const buf = new Uint8Array(await req.arrayBuffer())
    if (buf.byteLength > cfg.tgChunkSize + 1024 * 1024)
      throw new ApiError(413, 'Telegram 分片大小超出限制')
    const rawPartName = url.searchParams.get('name') || key.split('/').pop() || 'file'
    const baseName = sanitizeDriveName(rawPartName)
    const sent = await tgSendChunk(cfg, buf, `${baseName}.part${partNumber}`, `📦 ${baseName} (分片 ${partNumber})`)
    return {
      partNumber,
      etag: `${sent.fileId}|${sent.messageId}|${sent.size}`,
    }
  }

  const r2 = driveBucket(env)
  const upload = r2.resumeMultipartUpload(key, uploadId)
  const uploaded = await upload.uploadPart(partNumber, req.body)
  return { partNumber: uploaded.partNumber, etag: uploaded.etag }
}

export async function multipartComplete(req: Request, env: Env) {
  const user = await requireUser(req, env)
  const body = await readJson(req)
  const uploadId = str(body.uploadId, 'uploadId', { required: true, max: 500 })
  const key = str(body.key, 'key', { required: true, max: 300 })
  const parentId = Number(body.parentId ?? 0)
  const name = str(body.name, '文件名', { required: true, max: 200 })
  const size = Number(body.size ?? 0)
  const mime = sanitizeMime(str(body.mime, 'mime', { max: 120 }))
  const sha256 = str(body.sha256, 'sha256', { max: 64 }).toLowerCase()
  const overwrite = !!body.overwrite
  if (!key.startsWith(`drive/${user.id}/`))
    throw new ApiError(403, '无权操作该上传任务')
  if (!Array.isArray(body.parts) || !body.parts.length)
    throw new ApiError(400, '缺少分片列表')
  const parts = body.parts
    .map((p: any) => ({
      partNumber: Number(p.partNumber),
      etag: String(p.etag || ''),
    }))
    .sort((a, b) => a.partNumber - b.partNumber)
  await ensureParentDir(env, user.id, parentId)
  await checkQuota(env, user.id, size)

  if (uploadId.startsWith('tg:')) {
    const t = now()
    let offset = 0
    const chunks = parts.map((p, idx) => {
      const [fileId, msgIdStr, szStr] = p.etag.split('|')
      const chunkSize = Number(szStr) || 0
      const messageId = Number(msgIdStr) || 0
      if (!fileId || chunkSize <= 0)
        throw new ApiError(400, `分片 ${p.partNumber} 元数据无效`)
      const rec = {
        object_key: key,
        chunk_index: idx,
        chunk_size: chunkSize,
        offset_start: offset,
        offset_end: offset + chunkSize - 1,
        remote_id: fileId,
        message_id: messageId,
        created_at: t,
      }
      offset += chunkSize
      return rec
    })
    await saveStorageChunks(env, chunks)
    try {
      const node = await upsertFileNode(env, user.id, parentId, name, {
        size,
        mime,
        sha256,
        r2Key: key,
        storageProvider: 'tg',
        storageMeta: JSON.stringify({ chunks: chunks.length, total: offset }),
      }, overwrite)
      return toNodeDto(node)
    }
    catch (e) {
      await storageDelete(env, [{ provider: 'tg', key }]).catch(() => {})
      throw e
    }
  }

  const r2 = driveBucket(env)
  const upload = r2.resumeMultipartUpload(key, uploadId)
  await upload.complete(parts)
  try {
    const node = await upsertFileNode(env, user.id, parentId, name, { size, mime, sha256, r2Key: key, storageProvider: 'r2' }, overwrite)
    return toNodeDto(node)
  }
  catch (e) {
    await r2.delete(key).catch(() => {})
    throw e
  }
}

export async function multipartAbort(req: Request, env: Env) {
  const user = await requireUser(req, env)
  const url = new URL(req.url)
  const uploadId = url.searchParams.get('uploadId') || ''
  const key = url.searchParams.get('key') || ''
  if (!uploadId || !key.startsWith(`drive/${user.id}/`))
    throw new ApiError(403, '无权操作该上传任务')
  if (!uploadId.startsWith('tg:')) {
    const r2 = driveBucket(env)
    await r2.resumeMultipartUpload(key, uploadId).abort().catch(() => {})
  }
  return null
}

/* ---------------- 下载、Range 与在线预览 ---------------- */

async function signPayload(env: Env, payload: string) {
  const secret = env.VAULT_KEY || 'otools-drive-signing-key'
  const sig = await sha256Hex(`${secret}:${payload}`)
  return toBase64(new TextEncoder().encode(`${payload}.${sig.slice(0, 32)}`)).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '')
}

async function verifyPayload(env: Env, token: string): Promise<string | null> {
  if (!token)
    return null
  try {
    const b64 = token.replace(/-/g, '+').replace(/_/g, '/') + '==='.slice((token.length + 3) % 4)
    const raw = new TextDecoder().decode(Uint8Array.from(atob(b64), c => c.charCodeAt(0)))
    const dot = raw.lastIndexOf('.')
    if (dot <= 0)
      return null
    const payload = raw.slice(0, dot)
    const sig = raw.slice(dot + 1)
    const secret = env.VAULT_KEY || 'otools-drive-signing-key'
    const expected = (await sha256Hex(`${secret}:${payload}`)).slice(0, 32)
    return sig === expected ? payload : null
  }
  catch {
    return null
  }
}

export async function createDownloadToken(env: Env, nodeId: number, userId: number, shareCode = '') {
  const exp = now() + DOWNLOAD_TOKEN_TTL
  return signPayload(env, `${nodeId}:${userId}:${shareCode}:${exp}`)
}

export async function getDownloadLink(req: Request, env: Env, params: Record<string, string>) {
  const user = await requireUser(req, env)
  const node = await getActiveNode(env, user.id, Number(params.id))
  if (node.is_dir)
    throw new ApiError(400, '暂不支持直接下载文件夹，请进入文件夹选择文件')
  const token = await createDownloadToken(env, node.id, user.id)
  return {
    downloadPath: `/api/drive/raw/${node.id}?t=${encodeURIComponent(token)}`,
    previewPath: `/api/drive/raw/${node.id}?t=${encodeURIComponent(token)}&inline=1`,
    expiresIn: DOWNLOAD_TOKEN_TTL,
  }
}

export function parseHttpRange(rangeHeader: string | null, totalSize: number): { offset: number, length: number } | null {
  if (!rangeHeader || totalSize <= 0)
    return null
  const m = rangeHeader.trim().match(/^bytes=(\d*)-(\d*)$/i)
  if (!m)
    return null
  const [, startStr, endStr] = m
  if (!startStr && !endStr)
    return null
  let start = 0
  let end = totalSize - 1
  if (!startStr) {
    const suffix = Number(endStr)
    if (!Number.isFinite(suffix) || suffix <= 0)
      return null
    start = Math.max(0, totalSize - suffix)
  }
  else {
    start = Number(startStr)
    if (endStr)
      end = Math.min(totalSize - 1, Number(endStr))
  }
  if (!Number.isFinite(start) || !Number.isFinite(end) || start < 0 || start > end || start >= totalSize)
    return null
  return { offset: start, length: end - start + 1 }
}

export async function serveStorageRange(
  req: Request,
  env: Env,
  node: Pick<DriveNodeRow, 'r2_key' | 'storage_provider' | 'storage_meta' | 'name' | 'mime' | 'size' | 'updated_at'>,
  inline = false,
) {
  const rangeHeader = req.headers.get('Range')
  const parsed = parseHttpRange(rangeHeader, node.size)
  if (rangeHeader && !parsed && node.size > 0) {
    return new Response(null, {
      status: 416,
      headers: { 'Content-Range': `bytes */${node.size}` },
    })
  }

  const headers = new Headers()
  headers.set('Accept-Ranges', 'bytes')
  headers.set('Content-Type', node.mime || 'application/octet-stream')
  headers.set('X-Content-Type-Options', 'nosniff')
  const encoded = encodeURIComponent(node.name)
  const dispositionType = inline ? 'inline' : 'attachment'
  headers.set('Content-Disposition', `${dispositionType}; filename*=UTF-8''${encoded}`)
  headers.set('Cache-Control', 'private, max-age=60')

  if (req.method === 'HEAD') {
    headers.set('Content-Length', String(node.size))
    return new Response(null, { status: 200, headers })
  }

  const obj = await storageGet(env, nodeStorageRef(node), parsed || undefined)
  if (!obj)
    return new Response('文件实体不存在', { status: 404 })

  if (obj.etag)
    headers.set('ETag', obj.etag)
  if (parsed) {
    headers.set('Content-Length', String(parsed.length))
    headers.set('Content-Range', `bytes ${parsed.offset}-${parsed.offset + parsed.length - 1}/${node.size}`)
    return new Response(obj.body, { status: 206, headers })
  }
  headers.set('Content-Length', String(obj.size || node.size))
  return new Response(obj.body, { status: 200, headers })
}

export async function downloadRaw(req: Request, env: Env, params: Record<string, string>) {
  const url = new URL(req.url)
  const token = url.searchParams.get('t') || ''
  const payload = await verifyPayload(env, token)
  if (!payload)
    return new Response('下载链接无效或已过期', { status: 403, headers: { 'Content-Type': 'text/plain; charset=utf-8' } })
  const [nodeIdStr, userIdStr, _shareCode, expStr] = payload.split(':')
  if (Number(nodeIdStr) !== Number(params.id) || now() > Number(expStr))
    return new Response('下载链接已过期', { status: 403, headers: { 'Content-Type': 'text/plain; charset=utf-8' } })

  const node = await env.DB.prepare(
    'SELECT * FROM drive_nodes WHERE id = ? AND user_id = ? AND is_dir = 0 AND trashed_at = 0',
  ).bind(Number(nodeIdStr), Number(userIdStr)).first<DriveNodeRow>()
  if (!node)
    return new Response('文件不存在', { status: 404 })

  const inline = url.searchParams.get('inline') === '1'
  return serveStorageRange(req, env, node, inline)
}

export async function previewText(req: Request, env: Env, params: Record<string, string>) {
  const user = await requireUser(req, env)
  const node = await getActiveNode(env, user.id, Number(params.id))
  if (node.is_dir)
    throw new ApiError(400, '不能预览文件夹')
  if (node.size > MAX_TEXT_PREVIEW_BYTES)
    throw new ApiError(413, '文件超过 512 KB，请下载后查看')
  const obj = await storageGet(env, nodeStorageRef(node))
  if (!obj || !obj.body)
    throw new ApiError(404, '文件实体不存在')
  const text = await new Response(obj.body).text()
  return { name: node.name, size: node.size, text }
}

export async function migrateNodeStorage(req: Request, env: Env, params: Record<string, string>) {
  const user = await requireUser(req, env)
  const node = await getActiveNode(env, user.id, Number(params.id))
  if (node.is_dir)
    throw new ApiError(400, '暂不支持直接迁移文件夹，请选择具体文件')
  const body = await readJson(req)
  const target = str(body.targetProvider, '目标存储', { required: true, max: 16 }) as StorageProviderId
  if (target !== 'r2' && target !== 'hf' && target !== 'tg')
    throw new ApiError(400, '不支持的目标存储后端')
  const curProvider = node.storage_provider || 'r2'
  if (curProvider === target)
    return toNodeDto(node)
  if (node.size > MAX_DIRECT_UPLOAD_SIZE && target === 'hf')
    throw new ApiError(400, 'Hugging Face 后端单文件迁移上限 50 MB')

  const cfg = await getStorageConfig(env)
  if (!isProviderAvailable(env, cfg, target))
    throw new ApiError(400, `目标存储（${target.toUpperCase()}）未配置或未启用`)

  const oldRef = nodeStorageRef(node)
  const obj = await storageGet(env, oldRef)
  if (!obj || !obj.body)
    throw new ApiError(404, '源文件实体不存在，无法迁移')

  const newKey = driveObjectKey(user.id)
  const newRef = await storagePut(env, target, newKey, obj.body, { mime: node.mime, fileName: node.name })
  const t = now()
  try {
    const updated = await env.DB.prepare(
      `UPDATE drive_nodes SET r2_key = ?, storage_provider = ?, storage_meta = ?, updated_at = ?
       WHERE id = ? AND user_id = ? RETURNING *`,
    ).bind(newRef.key, newRef.provider, newRef.meta || '', t, node.id, user.id).first<DriveNodeRow>()
    await deleteUnusedStorageObjects(env, [oldRef])
    return toNodeDto(updated!)
  }
  catch (e) {
    await storageDelete(env, [newRef]).catch(() => {})
    throw e
  }
}

/* ---------------- 外链分享 ---------------- */

function shareUrlCode() {
  return randomPasteCode()
}

export async function createShare(req: Request, env: Env, params: Record<string, string>) {
  const user = await requireUser(req, env)
  const node = await getActiveNode(env, user.id, Number(params.id))
  const body = await readJson(req)
  const ttl = Number(body.expiresIn ?? 7 * 86400)
  if (!Number.isInteger(ttl) || ttl < 0 || ttl > 365 * 86400)
    throw new ApiError(400, '有效期不正确')
  const password = str(body.password, '访问密码', { max: 32 }).trim()
  const passwordHash = password ? await hashPassword(password, pbkdf2Iterations(env)) : ''
  const t = now()
  const expiresAt = ttl > 0 ? t + ttl : 0

  for (let i = 0; i < 6; i++) {
    try {
      const row = await env.DB.prepare(
        `INSERT INTO drive_shares (code, user_id, node_id, password_hash, expires_at, downloads, created_at)
         VALUES (?, ?, ?, ?, ?, 0, ?) RETURNING *`,
      ).bind(shareUrlCode(), user.id, node.id, passwordHash, expiresAt, t).first<DriveShareRow>()
      return {
        id: row!.id,
        code: row!.code,
        nodeId: row!.node_id,
        hasPassword: !!row!.password_hash,
        expiresAt: row!.expires_at || null,
        downloads: row!.downloads,
        createdAt: row!.created_at,
      }
    }
    catch (e) {
      if (!isUniqueViolation(e))
        throw e
    }
  }
  throw new ApiError(500, '生成分享链接失败，请重试')
}

export async function createBatchShare(req: Request, env: Env) {
  const user = await requireUser(req, env)
  const body = await readJson(req)
  const nodeIds = parseIds(body.nodeIds)
  if (nodeIds.length === 1)
    return createShare(req, env, { id: String(nodeIds[0]) })

  const placeholders = nodeIds.map(() => '?').join(',')
  const { results: nodes } = await env.DB.prepare(
    `SELECT id, name FROM drive_nodes WHERE user_id = ? AND trashed_at = 0 AND id IN (${placeholders})`,
  ).bind(user.id, ...nodeIds).all<{ id: number, name: string }>()
  if (nodes.length !== nodeIds.length)
    throw new ApiError(404, '部分选中的文件或文件夹不存在')

  const ttl = Number(body.expiresIn ?? 7 * 86400)
  if (!Number.isInteger(ttl) || ttl < 0 || ttl > 365 * 86400)
    throw new ApiError(400, '有效期不正确')
  const password = str(body.password, '访问密码', { max: 32 }).trim()
  const passwordHash = password ? await hashPassword(password, pbkdf2Iterations(env)) : ''
  const t = now()
  const expiresAt = ttl > 0 ? t + ttl : 0

  for (let i = 0; i < 6; i++) {
    try {
      const row = await env.DB.prepare(
        `INSERT INTO drive_shares (code, user_id, node_id, password_hash, expires_at, downloads, created_at)
         VALUES (?, ?, 0, ?, ?, 0, ?) RETURNING *`,
      ).bind(shareUrlCode(), user.id, passwordHash, expiresAt, t).first<DriveShareRow>()
      const stmts = nodeIds.map(nid =>
        env.DB.prepare('INSERT OR IGNORE INTO drive_share_items (share_id, node_id) VALUES (?, ?)').bind(row!.id, nid),
      )
      for (let j = 0; j < stmts.length; j += 50)
        await env.DB.batch(stmts.slice(j, j + 50))
      return {
        id: row!.id,
        code: row!.code,
        nodeId: 0,
        nodeName: `批量分享 (${nodeIds.length} 项)`,
        hasPassword: !!row!.password_hash,
        expiresAt: row!.expires_at || null,
        downloads: row!.downloads,
        createdAt: row!.created_at,
      }
    }
    catch (e) {
      if (!isUniqueViolation(e))
        throw e
    }
  }
  throw new ApiError(500, '生成批量分享链接失败，请重试')
}

export async function listShares(req: Request, env: Env) {
  const user = await requireUser(req, env)
  const { results } = await env.DB.prepare(
    `SELECT s.*, n.name AS node_name, n.is_dir AS node_is_dir, n.trashed_at AS node_trashed_at,
            (SELECT COUNT(*) FROM drive_share_items si WHERE si.share_id = s.id) AS batch_count
     FROM drive_shares s
     LEFT JOIN drive_nodes n ON n.id = s.node_id
     WHERE s.user_id = ? AND (s.node_id = 0 OR n.trashed_at = 0)
     ORDER BY s.created_at DESC`,
  ).bind(user.id).all<DriveShareRow & { node_name: string | null, node_is_dir: number | null, batch_count: number }>()
  const t = now()
  return results
    .filter(r => (r.expires_at === 0 || r.expires_at > t) && (r.node_id > 0 || r.batch_count > 0))
    .map(r => ({
      id: r.id,
      code: r.code,
      nodeId: r.node_id,
      nodeName: r.node_id === 0 ? `批量分享 (${r.batch_count} 项)` : (r.node_name || ''),
      isDir: r.node_id === 0 ? true : !!r.node_is_dir,
      hasPassword: !!r.password_hash,
      expiresAt: r.expires_at || null,
      downloads: r.downloads,
      createdAt: r.created_at,
    }))
}

export async function deleteShare(req: Request, env: Env, params: Record<string, string>) {
  const user = await requireUser(req, env)
  await env.DB.prepare('DELETE FROM drive_shares WHERE id = ? AND user_id = ?')
    .bind(Number(params.id), user.id)
    .run()
  return null
}

async function resolveValidShare(req: Request, env: Env, code: string) {
  const norm = normalizeCode(code)
  const share = await env.DB.prepare(
    `SELECT s.*, n.id AS root_id, n.is_dir, n.name, n.size, n.mime, n.trashed_at
     FROM drive_shares s
     LEFT JOIN drive_nodes n ON n.id = s.node_id
     WHERE s.code = ?`,
  ).bind(norm).first<DriveShareRow & { root_id: number | null, is_dir: number | null, name: string | null, size: number | null, mime: string | null, trashed_at: number | null }>()

  const t = now()
  const isBatch = share?.node_id === 0
  if (!share || (!isBatch && (share.root_id === null || (share.trashed_at ?? 0) > 0)) || (share.expires_at > 0 && share.expires_at <= t))
    throw new ApiError(404, '分享不存在或已失效')

  if (share.password_hash) {
    const ipKey = `drive:share:${norm}:${clientKey(req.headers.get('CF-Connecting-IP') || '')}`
    await assertNotLimited(env, ipKey, 15)
    const url = new URL(req.url)
    const rawPwd = req.headers.get('X-Share-Password') || url.searchParams.get('pwd') || ''
    let pwd = rawPwd
    try {
      pwd = decodeURIComponent(rawPwd)
    }
    catch {}
    if (!pwd)
      throw new ApiError(401, '请输入访问密码')
    const okPwd = await verifyPassword(pwd, share.password_hash)
    if (!okPwd) {
      await recordFailure(env, ipKey, SHARE_WINDOW)
      throw new ApiError(403, '访问密码不正确')
    }
  }
  return {
    ...share,
    is_dir: isBatch ? 1 : (share.is_dir ?? 0),
    name: isBatch ? '批量分享' : (share.name || ''),
    size: share.size ?? 0,
    mime: share.mime || 'application/octet-stream',
  }
}

export async function getSharedDrive(req: Request, env: Env, params: Record<string, string>) {
  const share = await resolveValidShare(req, env, params.code)
  const url = new URL(req.url)
  const folderId = Number(url.searchParams.get('folderId') || 0)

  if (!share.is_dir) {
    const token = await createDownloadToken(env, share.node_id, share.user_id, share.code)
    return {
      code: share.code,
      rootName: share.name,
      isDir: false,
      expiresAt: share.expires_at || null,
      items: [{
        id: share.node_id,
        parentId: 0,
        isDir: false,
        name: share.name,
        size: share.size,
        mime: share.mime,
        downloadPath: `/api/shared/drive/${share.code}/download?nodeId=${share.node_id}&t=${encodeURIComponent(token)}`,
        previewPath: `/api/shared/drive/${share.code}/download?nodeId=${share.node_id}&t=${encodeURIComponent(token)}&inline=1`,
      }],
      breadcrumbs: [],
    }
  }

  let results: DriveNodeRow[] = []
  let breadcrumbs: { id: number, name: string }[] = []

  if (share.node_id === 0) {
    const { results: batchRoots } = await env.DB.prepare(
      `SELECT n.* FROM drive_share_items si
       JOIN drive_nodes n ON n.id = si.node_id
       WHERE si.share_id = ? AND n.user_id = ? AND n.trashed_at = 0
       ORDER BY n.is_dir DESC, n.name COLLATE NOCASE ASC`,
    ).bind(share.id, share.user_id).all<DriveNodeRow>()

    if (folderId > 0) {
      const rootIds = batchRoots.map(r => r.id)
      const subIds = await collectSubtreeIds(env, share.user_id, rootIds, 0)
      if (!subIds.includes(folderId))
        throw new ApiError(403, '无权访问该目录')
      const subRes = await env.DB.prepare(
        `SELECT * FROM drive_nodes WHERE user_id = ? AND parent_id = ? AND trashed_at = 0
         ORDER BY is_dir DESC, name COLLATE NOCASE ASC`,
      ).bind(share.user_id, folderId).all<DriveNodeRow>()
      results = subRes.results
      const allCrumbs = await buildBreadcrumbs(env, share.user_id, folderId, 0)
      const rootSet = new Set(rootIds)
      const startIdx = allCrumbs.findIndex(c => rootSet.has(c.id))
      breadcrumbs = startIdx >= 0 ? allCrumbs.slice(startIdx) : allCrumbs
    }
    else {
      results = batchRoots
    }
  }
  else {
    let targetDirId = share.node_id
    if (folderId > 0 && folderId !== share.node_id) {
      const subIds = await collectSubtreeIds(env, share.user_id, [share.node_id], 0)
      if (!subIds.includes(folderId))
        throw new ApiError(403, '无权访问该目录')
      targetDirId = folderId
    }

    const res = await env.DB.prepare(
      `SELECT * FROM drive_nodes WHERE user_id = ? AND parent_id = ? AND trashed_at = 0
       ORDER BY is_dir DESC, name COLLATE NOCASE ASC`,
    ).bind(share.user_id, targetDirId).all<DriveNodeRow>()
    results = res.results
    breadcrumbs = targetDirId === share.node_id
      ? []
      : await buildBreadcrumbs(env, share.user_id, targetDirId, share.node_id)
  }

  const items = await Promise.all(results.map(async (r) => {
    const token = r.is_dir ? '' : await createDownloadToken(env, r.id, share.user_id, share.code)
    return {
      id: r.id,
      parentId: r.parent_id,
      isDir: !!r.is_dir,
      name: r.name,
      size: r.size,
      mime: r.mime,
      downloadPath: r.is_dir ? '' : `/api/shared/drive/${share.code}/download?nodeId=${r.id}&t=${encodeURIComponent(token)}`,
      previewPath: r.is_dir ? '' : `/api/shared/drive/${share.code}/download?nodeId=${r.id}&t=${encodeURIComponent(token)}&inline=1`,
    }
  }))

  return {
    code: share.code,
    rootId: share.node_id,
    rootName: share.name,
    isDir: true,
    expiresAt: share.expires_at || null,
    items,
    breadcrumbs,
  }
}

export async function downloadSharedFile(req: Request, env: Env, params: Record<string, string>) {
  const url = new URL(req.url)
  const token = url.searchParams.get('t') || ''
  const nodeId = Number(url.searchParams.get('nodeId') || 0)
  const payload = await verifyPayload(env, token)
  if (!payload)
    return new Response('下载链接无效或已过期', { status: 403, headers: { 'Content-Type': 'text/plain; charset=utf-8' } })
  const [nodeIdStr, userIdStr, shareCode, expStr] = payload.split(':')
  if (Number(nodeIdStr) !== nodeId || shareCode !== normalizeCode(params.code) || now() > Number(expStr))
    return new Response('下载链接无效或已过期', { status: 403, headers: { 'Content-Type': 'text/plain; charset=utf-8' } })

  const share = await env.DB.prepare('SELECT id, expires_at FROM drive_shares WHERE code = ?').bind(shareCode).first<{ id: number, expires_at: number }>()
  if (!share || (share.expires_at > 0 && share.expires_at <= now()))
    return new Response('分享已失效', { status: 404 })

  const node = await env.DB.prepare(
    'SELECT * FROM drive_nodes WHERE id = ? AND user_id = ? AND is_dir = 0 AND trashed_at = 0',
  ).bind(nodeId, Number(userIdStr)).first<DriveNodeRow>()
  if (!node)
    return new Response('文件不存在', { status: 404 })

  const inline = url.searchParams.get('inline') === '1'
  if (!inline && req.method === 'GET' && !req.headers.get('Range'))
    await env.DB.prepare('UPDATE drive_shares SET downloads = downloads + 1 WHERE id = ?').bind(share.id).run()

  return serveStorageRange(req, env, node, inline)
}

/* ---------------- WebDAV 凭证管理 ---------------- */

export async function listWebdavTokens(req: Request, env: Env) {
  const user = await requireUser(req, env)
  const { results } = await env.DB.prepare(
    `SELECT t.*, n.name AS root_name
     FROM drive_webdav_tokens t
     LEFT JOIN drive_nodes n ON n.id = t.root_node_id AND n.user_id = t.user_id AND n.trashed_at = 0
     WHERE t.user_id = ?
     ORDER BY t.created_at DESC`,
  ).bind(user.id).all<WebdavTokenRow & { root_name: string | null }>()
  return results.map(r => ({
    id: r.id,
    name: r.name,
    username: r.username,
    rootNodeId: r.root_node_id,
    rootName: r.root_node_id === 0 ? '全部网盘（根目录）' : (r.root_name || '根目录'),
    readonly: !!r.readonly,
    lastUsedAt: r.last_used_at || null,
    createdAt: r.created_at,
  }))
}

export async function createWebdavToken(req: Request, env: Env) {
  const user = await requireUser(req, env)
  const body = await readJson(req)
  const name = str(body.name, '设备名称', { required: true, max: 40 }).trim()
  const rootNodeId = Number(body.rootNodeId ?? 0)
  const readonly = !!body.readonly
  if (!Number.isInteger(rootNodeId) || rootNodeId < 0)
    throw new ApiError(400, '挂载目录参数不正确')
  if (rootNodeId > 0)
    await ensureParentDir(env, user.id, rootNodeId)

  const username = `dav_${user.username}_${randomPasteCode().toLowerCase()}`
  const secret = randomToken().slice(0, 24)
  const secretHash = await hashPassword(secret, pbkdf2Iterations(env))
  const t = now()
  const row = await env.DB.prepare(
    `INSERT INTO drive_webdav_tokens (user_id, name, username, secret_hash, root_node_id, readonly, last_used_at, created_at)
     VALUES (?, ?, ?, ?, ?, ?, 0, ?) RETURNING *`,
  ).bind(user.id, name, username, secretHash, rootNodeId, readonly ? 1 : 0, t).first<WebdavTokenRow>()

  return {
    id: row!.id,
    name: row!.name,
    username: row!.username,
    /** 仅创建时返回一次明文密码 */
    secret,
    rootNodeId: row!.root_node_id,
    readonly: !!row!.readonly,
    createdAt: row!.created_at,
  }
}

export async function updateWebdavToken(req: Request, env: Env, params: Record<string, string>) {
  const user = await requireUser(req, env)
  const id = Number(params.id)
  if (!Number.isInteger(id) || id <= 0)
    throw new ApiError(400, '凭证 ID 不正确')

  const existing = await env.DB.prepare(
    'SELECT * FROM drive_webdav_tokens WHERE id = ? AND user_id = ?',
  ).bind(id, user.id).first<WebdavTokenRow>()
  if (!existing)
    throw new ApiError(404, '凭证不存在')

  const body = await readJson(req)
  const name = body.name !== undefined
    ? str(body.name, '设备名称', { required: true, max: 40 }).trim()
    : existing.name
  const rootNodeId = body.rootNodeId !== undefined
    ? Number(body.rootNodeId)
    : existing.root_node_id
  const readonly = body.readonly !== undefined
    ? (body.readonly ? 1 : 0)
    : existing.readonly

  if (!Number.isInteger(rootNodeId) || rootNodeId < 0)
    throw new ApiError(400, '挂载目录参数不正确')

  let rootName = '全部网盘（根目录）'
  if (rootNodeId > 0) {
    const dir = await ensureParentDir(env, user.id, rootNodeId)
    rootName = dir?.name || '根目录'
  }

  const row = await env.DB.prepare(
    `UPDATE drive_webdav_tokens
     SET name = ?, root_node_id = ?, readonly = ?
     WHERE id = ? AND user_id = ?
     RETURNING *`,
  ).bind(name, rootNodeId, readonly, id, user.id).first<WebdavTokenRow>()

  return {
    id: row!.id,
    name: row!.name,
    username: row!.username,
    rootNodeId: row!.root_node_id,
    rootName,
    readonly: !!row!.readonly,
    lastUsedAt: row!.last_used_at || null,
    createdAt: row!.created_at,
  }
}

export async function deleteWebdavToken(req: Request, env: Env, params: Record<string, string>) {
  const user = await requireUser(req, env)
  await env.DB.prepare('DELETE FROM drive_webdav_tokens WHERE id = ? AND user_id = ?')
    .bind(Number(params.id), user.id)
    .run()
  return null
}

/** 根据文件路径解析 WebDAV 请求对应的目录与节点（供 drive-dav.ts 使用） */
export async function resolveNodeByPath(env: Env, userId: number, rootNodeId: number, segments: string[]) {
  if (!segments.length) {
    if (rootNodeId === 0) {
      return {
        node: {
          id: 0,
          user_id: userId,
          parent_id: 0,
          is_dir: 1,
          name: '',
          size: 0,
          mime: 'inode/directory',
          sha256: '',
          r2_key: '',
          trashed_at: 0,
          created_at: 0,
          updated_at: 0,
        } satisfies DriveNodeRow,
        parentId: 0,
      }
    }
    const root = await env.DB.prepare(
      'SELECT * FROM drive_nodes WHERE id = ? AND user_id = ? AND is_dir = 1 AND trashed_at = 0',
    ).bind(rootNodeId, userId).first<DriveNodeRow>()
    if (!root)
      return null
    return { node: root, parentId: root.parent_id }
  }

  let curId = rootNodeId
  let curNode: DriveNodeRow | null = null
  for (let i = 0; i < segments.length; i++) {
    const seg = segments[i]
    const row = await env.DB.prepare(
      'SELECT * FROM drive_nodes WHERE user_id = ? AND parent_id = ? AND name = ? AND trashed_at = 0',
    ).bind(userId, curId, seg).first<DriveNodeRow>()
    if (!row)
      return null
    if (i < segments.length - 1 && !row.is_dir)
      return null
    curId = row.id
    curNode = row
  }
  return curNode ? { node: curNode, parentId: curNode.parent_id } : null
}

export async function listChildNodes(env: Env, userId: number, parentId: number) {
  const { results } = await env.DB.prepare(
    'SELECT * FROM drive_nodes WHERE user_id = ? AND parent_id = ? AND trashed_at = 0 ORDER BY is_dir DESC, name ASC',
  ).bind(userId, parentId).all<DriveNodeRow>()
  return results
}

export async function putFileNodeFromDav(
  env: Env,
  userId: number,
  parentId: number,
  name: string,
  meta: { size: number, mime: string, r2Key: string, storageProvider?: StorageProviderId, storageMeta?: string },
) {
  return upsertFileNode(env, userId, parentId, name, { ...meta, sha256: '' }, true)
}

/* ---------------- 定时清理 ---------------- */

export async function cleanupDrive(env: Env) {
  const t = now()
  const cutoff = t - TRASH_RETENTION_SECONDS
  let removed = 0
  const { results } = await env.DB.prepare(
    'SELECT id, user_id, r2_key, storage_provider, storage_meta FROM drive_nodes WHERE trashed_at > 0 AND trashed_at <= ? LIMIT 500',
  ).bind(cutoff).all<Pick<DriveNodeRow, 'id' | 'user_id' | 'r2_key' | 'storage_provider' | 'storage_meta'>>()

  if (results.length) {
    const ids = results.map(r => r.id)
    const refs = results.filter(r => r.r2_key).map(r => nodeStorageRef(r))
    for (let i = 0; i < ids.length; i += 80) {
      const chunk = ids.slice(i, i + 80)
      await env.DB.prepare(`DELETE FROM drive_nodes WHERE id IN (${chunk.map(() => '?').join(',')})`).bind(...chunk).run()
    }
    await deleteUnusedStorageObjects(env, refs)
    removed = results.length
  }

  await env.DB.batch([
    env.DB.prepare('DELETE FROM drive_shares WHERE expires_at > 0 AND expires_at <= ?').bind(t),
    env.DB.prepare('DELETE FROM drive_locks WHERE expires_at <= ?').bind(t),
  ])
  return removed
}

export async function deleteUserDrive(env: Env, userId: number) {
  const { results } = await env.DB.prepare(
    'SELECT r2_key, storage_provider, storage_meta FROM drive_nodes WHERE user_id = ? AND r2_key != \'\'',
  ).bind(userId).all<Pick<DriveNodeRow, 'r2_key' | 'storage_provider' | 'storage_meta'>>()
  await env.DB.prepare('DELETE FROM drive_nodes WHERE user_id = ?').bind(userId).run()
  await deleteUnusedStorageObjects(env, results.map(r => nodeStorageRef(r)))
}

export function isValidOptionalUser(req: Request, env: Env): Promise<SessionUser | null> {
  return optionalUser(req, env)
}
