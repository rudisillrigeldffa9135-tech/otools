import type { Env } from '../lib'
import { requireUser } from '../auth'
import { createDownloadToken, driveObjectKey, getActiveNode, sanitizeDriveName, sanitizeMime } from '../drive'
import { ApiError, now, readJson, str } from '../lib'
import { getStorageConfig } from './config'
import { resolveTargetProvider, storageDelete, storagePut } from './router'

/**
 * Hugging Face Space 异步重型任务外挂：
 * Worker 向外部 HF Space 派发解压/缩略图/PDF处理等重型任务，并携带短期下载直链与回调密钥。
 */
export async function dispatchSpaceTask(req: Request, env: Env, params: Record<string, string>) {
  const user = await requireUser(req, env)
  const node = await getActiveNode(env, user.id, Number(params.id))
  if (node.is_dir)
    throw new ApiError(400, '请选择具体文件派发任务')

  const cfg = await getStorageConfig(env)
  if (!cfg.hfSpaceUrl)
    throw new ApiError(503, '尚未配置 Hugging Face Space 服务地址，请在站点设置中填写')

  const body = await readJson(req)
  const action = str(body.action, '任务类型', { required: true, max: 32 })
  if (!['unzip', 'thumbnail', 'pdf2img', 'ocr'].includes(action))
    throw new ApiError(400, '不支持的 Space 任务类型')

  const origin = new URL(req.url).origin
  const token = await createDownloadToken(env, node.id, user.id)
  const fileUrl = `${origin}/api/drive/raw/${node.id}?t=${encodeURIComponent(token)}`
  const callbackUrl = `${origin}/api/storage/space-callback`

  const res = await fetch(`${cfg.hfSpaceUrl}/api/task`, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      ...(cfg.hfSpaceSecret ? { 'X-Space-Secret': cfg.hfSpaceSecret } : {}),
    },
    body: JSON.stringify({
      taskId: crypto.randomUUID(),
      action,
      userId: user.id,
      parentId: node.parent_id,
      fileName: node.name,
      mime: node.mime,
      fileUrl,
      callbackUrl,
    }),
  })

  if (!res.ok) {
    const errText = await res.text().catch(() => '')
    throw new ApiError(502, `HF Space 派发失败（HTTP ${res.status}）：${errText.slice(0, 140)}`)
  }

  const data = await res.json().catch(() => ({ ok: true }))
  return { ok: true, action, spaceResponse: data }
}

/** 接收 HF Space 处理结果并自动回写到轻网盘 */
export async function handleSpaceCallback(req: Request, env: Env) {
  const cfg = await getStorageConfig(env)
  if (!cfg.hfSpaceSecret)
    throw new ApiError(403, '未配置 HF Space 回调密钥')
  const secret = req.headers.get('X-Space-Secret') || ''
  if (secret !== cfg.hfSpaceSecret)
    throw new ApiError(403, 'Space 回调密钥无效')

  const form = await req.formData()
  const file = form.get('file')
  const userId = Number(form.get('userId') || 1)
  const parentId = Number(form.get('parentId') || 0)
  if (!file || typeof file === 'string')
    throw new ApiError(400, '回调缺少文件')

  const safeName = sanitizeDriveName(String(form.get('fileName') || file.name || `space-output-${now()}`))
  const mime = sanitizeMime(file.type)
  const buf = new Uint8Array(await file.arrayBuffer())
  const { provider } = await resolveTargetProvider(env, buf.byteLength)
  const key = driveObjectKey(userId)
  const ref = await storagePut(env, provider, key, buf, { mime, fileName: safeName })
  const t = now()
  try {
    await env.DB.prepare(
      `INSERT INTO drive_nodes (user_id, parent_id, is_dir, name, size, mime, sha256, r2_key, storage_provider, storage_meta, trashed_at, created_at, updated_at)
       VALUES (?, ?, 0, ?, ?, ?, '', ?, ?, ?, 0, ?, ?)`,
    ).bind(userId, parentId, safeName, buf.byteLength, mime, ref.key, ref.provider, ref.meta || '', t, t).run()
  }
  catch (e) {
    await storageDelete(env, [ref]).catch(() => {})
    throw e
  }
  return { ok: true, fileName: safeName, provider: ref.provider }
}
