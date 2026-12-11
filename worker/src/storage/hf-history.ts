import type { DriveNodeRow } from '../drive'
import type { Env } from '../lib'
import { requireUser } from '../auth'
import { getActiveNode, toNodeDto } from '../drive'
import { ApiError, now, readJson, str } from '../lib'
import { getStorageConfig } from './config'
import { hfPut, parseHfRepo } from './hf'

export interface HfCommitItem {
  id: string
  title: string
  date: string
  authors: string[]
}

function resolveNodeHfRepo(node: Pick<DriveNodeRow, 'storage_meta'>, fallbackRepo: string) {
  let repoRaw = fallbackRepo
  if (node.storage_meta) {
    try {
      const parsed = JSON.parse(node.storage_meta) as { repo?: string }
      if (parsed.repo)
        repoRaw = parsed.repo
    }
    catch {}
  }
  return parseHfRepo(repoRaw)
}

export async function listHfFileVersions(req: Request, env: Env, params: Record<string, string>) {
  const user = await requireUser(req, env)
  const node = await getActiveNode(env, user.id, Number(params.id))
  if (node.is_dir || (node.storage_provider || 'r2') !== 'hf')
    throw new ApiError(400, '仅支持查看存储在 Hugging Face 上的文件历史版本')

  const cfg = await getStorageConfig(env)
  if (!cfg.hfEnabled || !cfg.hfToken || !cfg.hfRepo)
    throw new ApiError(503, 'Hugging Face 存储未配置')

  const repo = resolveNodeHfRepo(node, cfg.hfRepo)
  if (repo.kind === 'buckets')
    throw new ApiError(400, 'Storage Buckets 为非 Git 存储，不支持 Git 历史版本')

  const url = `https://huggingface.co/api/datasets/${repo.fullId}/commits/main?p=${encodeURIComponent(node.r2_key)}&limit=20`
  const res = await fetch(url, {
    headers: { 'Authorization': `Bearer ${cfg.hfToken}`, 'User-Agent': 'otools-worker/1.0' },
  })
  if (!res.ok)
    throw new ApiError(502, `获取 Hugging Face 历史版本失败（HTTP ${res.status}）`)

  const list = await res.json() as Array<{
    id: string
    title?: string
    date?: string
    authors?: Array<{ user?: string }>
  }>

  const versions: HfCommitItem[] = (Array.isArray(list) ? list : []).map(c => ({
    id: c.id,
    title: c.title || 'Update file',
    date: c.date || '',
    authors: (c.authors || []).map(a => a.user || '').filter(Boolean),
  }))

  return { nodeId: node.id, name: node.name, versions }
}

export async function restoreHfFileVersion(req: Request, env: Env, params: Record<string, string>) {
  const user = await requireUser(req, env)
  const node = await getActiveNode(env, user.id, Number(params.id))
  if (node.is_dir || (node.storage_provider || 'r2') !== 'hf')
    throw new ApiError(400, '仅支持回滚存储在 Hugging Face 上的文件')

  const body = await readJson(req)
  const commitId = str(body.commitId, 'commitId', { required: true, min: 7, max: 64 })
  if (!/^[0-9a-f]+$/i.test(commitId))
    throw new ApiError(400, 'commitId 格式不正确')

  const cfg = await getStorageConfig(env)
  if (!cfg.hfEnabled || !cfg.hfToken || !cfg.hfRepo)
    throw new ApiError(503, 'Hugging Face 存储未配置')

  const repo = resolveNodeHfRepo(node, cfg.hfRepo)
  const encodedPath = node.r2_key.split('/').filter(Boolean).map(encodeURIComponent).join('/')
  const resolveUrl = `https://huggingface.co/datasets/${repo.fullId}/resolve/${encodeURIComponent(commitId)}/${encodedPath}`

  const res = await fetch(resolveUrl, {
    headers: { 'Authorization': `Bearer ${cfg.hfToken}`, 'User-Agent': 'otools-worker/1.0' },
  })
  if (!res.ok || !res.body)
    throw new ApiError(502, `拉取历史版本失败（HTTP ${res.status}）`)

  const buf = new Uint8Array(await res.arrayBuffer())
  const ref = await hfPut(cfg, node.r2_key, buf, { mime: node.mime })
  const t = now()
  const updated = await env.DB.prepare(
    `UPDATE drive_nodes SET size = ?, storage_meta = ?, updated_at = ?
     WHERE id = ? AND user_id = ? RETURNING *`,
  ).bind(buf.byteLength, ref.meta || '', t, node.id, user.id).first<DriveNodeRow>()

  return toNodeDto(updated!)
}
