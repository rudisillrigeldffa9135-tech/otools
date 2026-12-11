import type { Env } from '../lib'
import type { StorageChunkRecord, StorageConfig, StorageObjectRef, StorageProbeResult, StorageReadResult } from './types'
import { ApiError, now } from '../lib'

const TG_API_BASE = 'https://api.telegram.org'

interface TgApiResp<T> {
  ok: boolean
  description?: string
  result?: T
}

interface TgDocumentResult {
  message_id: number
  document?: { file_id: string, file_size?: number }
}

interface TgFileResult {
  file_id: string
  file_path?: string
}

export async function tgSendChunk(
  cfg: StorageConfig,
  chunk: Uint8Array,
  filename: string,
  caption?: string,
): Promise<{ fileId: string, messageId: number, size: number }> {
  if (!cfg.tgEnabled || !cfg.tgBotToken || !cfg.tgChatId)
    throw new ApiError(503, 'Telegram 存储未配置或未启用')

  const form = new FormData()
  form.append('chat_id', cfg.tgChatId)
  form.append('disable_notification', 'true')
  if (caption)
    form.append('caption', caption.slice(0, 1000))
  form.append('document', new Blob([chunk as unknown as ArrayBuffer], { type: 'application/octet-stream' }), filename)

  const res = await fetch(`${TG_API_BASE}/bot${cfg.tgBotToken}/sendDocument`, {
    method: 'POST',
    body: form,
  })
  const json = await res.json().catch(() => null) as TgApiResp<TgDocumentResult> | null
  if (!res.ok || !json?.ok || !json.result?.document?.file_id)
    throw new ApiError(502, `Telegram 上传分片失败：${json?.description || `HTTP ${res.status}`}`)

  return {
    fileId: json.result.document.file_id,
    messageId: json.result.message_id,
    size: chunk.byteLength,
  }
}

export async function saveStorageChunks(env: Env, chunks: StorageChunkRecord[]) {
  if (!chunks.length)
    return
  const stmts = chunks.map(c =>
    env.DB.prepare(
      `INSERT INTO storage_chunks (object_key, chunk_index, chunk_size, offset_start, offset_end, remote_id, message_id, created_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?)
       ON CONFLICT(object_key, chunk_index) DO UPDATE SET
         chunk_size = excluded.chunk_size,
         offset_start = excluded.offset_start,
         offset_end = excluded.offset_end,
         remote_id = excluded.remote_id,
         message_id = excluded.message_id`,
    ).bind(c.object_key, c.chunk_index, c.chunk_size, c.offset_start, c.offset_end, c.remote_id, c.message_id, c.created_at),
  )
  for (let i = 0; i < stmts.length; i += 50)
    await env.DB.batch(stmts.slice(i, i + 50))
}

function safeDisplayName(raw?: string, fallbackKey = 'file') {
  // eslint-disable-next-line no-control-regex
  const base = (raw || '').replace(/^.*[\\/]/, '').replace(/[\u0000-\u001F\u007F]/g, '').trim()
  return (base || fallbackKey.split('/').pop() || 'file').slice(0, 180)
}

export async function tgPut(
  env: Env,
  cfg: StorageConfig,
  key: string,
  body: ReadableStream<Uint8Array> | ArrayBuffer | Uint8Array | Blob,
  opts?: { fileName?: string },
): Promise<StorageObjectRef> {
  const buf = body instanceof Uint8Array
    ? body
    : body instanceof ArrayBuffer
      ? new Uint8Array(body)
      : body instanceof Blob
        ? new Uint8Array(await body.arrayBuffer())
        : new Uint8Array(await new Response(body).arrayBuffer())

  const chunkSize = cfg.tgChunkSize
  const total = buf.byteLength
  const t = now()
  const records: StorageChunkRecord[] = []
  const displayName = safeDisplayName(opts?.fileName, key)
  const totalParts = Math.max(1, Math.ceil(total / chunkSize))

  if (total === 0) {
    const sent = await tgSendChunk(cfg, new Uint8Array(0), displayName, `📄 ${displayName} (0 B)`)
    records.push({
      object_key: key,
      chunk_index: 0,
      chunk_size: 0,
      offset_start: 0,
      offset_end: 0,
      remote_id: sent.fileId,
      message_id: sent.messageId,
      created_at: t,
    })
  }
  else {
    let offset = 0
    let idx = 0
    while (offset < total) {
      const end = Math.min(total, offset + chunkSize)
      const slice = buf.subarray(offset, end)
      const chunkFileName = totalParts === 1 ? displayName : `${displayName}.part${idx + 1}`
      const caption = totalParts === 1 ? `📄 ${displayName}` : `📦 ${displayName} (${idx + 1}/${totalParts})`
      const sent = await tgSendChunk(cfg, slice, chunkFileName, caption)
      records.push({
        object_key: key,
        chunk_index: idx,
        chunk_size: slice.byteLength,
        offset_start: offset,
        offset_end: end - 1,
        remote_id: sent.fileId,
        message_id: sent.messageId,
        created_at: t,
      })
      offset = end
      idx++
    }
  }

  await saveStorageChunks(env, records)
  return {
    provider: 'tg',
    key,
    meta: JSON.stringify({ chunks: records.length, total }),
  }
}

export async function tgGetFileUrl(cfg: StorageConfig, fileId: string): Promise<string> {
  const res = await fetch(`${TG_API_BASE}/bot${cfg.tgBotToken}/getFile?file_id=${encodeURIComponent(fileId)}`)
  const json = await res.json().catch(() => null) as TgApiResp<TgFileResult> | null
  if (!res.ok || !json?.ok || !json.result?.file_path)
    throw new ApiError(502, `Telegram 获取文件链接失败：${json?.description || `HTTP ${res.status}`}`)
  return `${TG_API_BASE}/file/bot${cfg.tgBotToken}/${json.result.file_path}`
}

/** 计算给定 Range 命中的分片及每片内的字节裁剪区间 */
export function selectChunksForRange(
  chunks: StorageChunkRecord[],
  range?: { offset: number, length: number },
) {
  if (!range) {
    return chunks.map(c => ({
      chunk: c,
      sliceStart: 0,
      sliceEnd: c.chunk_size,
    }))
  }
  const reqStart = range.offset
  const reqEnd = range.offset + range.length - 1
  const selected: Array<{ chunk: StorageChunkRecord, sliceStart: number, sliceEnd: number }> = []
  for (const c of chunks) {
    if (c.chunk_size === 0)
      continue
    if (c.offset_end < reqStart || c.offset_start > reqEnd)
      continue
    const sliceStart = Math.max(0, reqStart - c.offset_start)
    const sliceEnd = Math.min(c.chunk_size, reqEnd - c.offset_start + 1)
    selected.push({ chunk: c, sliceStart, sliceEnd })
  }
  return selected
}

export async function tgGet(
  env: Env,
  cfg: StorageConfig,
  key: string,
  range?: { offset: number, length: number },
): Promise<StorageReadResult | null> {
  if (!cfg.tgEnabled || !cfg.tgBotToken || !cfg.tgChatId)
    throw new ApiError(503, 'Telegram 存储未配置或未启用')

  const { results: chunks } = await env.DB.prepare(
    'SELECT * FROM storage_chunks WHERE object_key = ? ORDER BY chunk_index ASC',
  ).bind(key).all<StorageChunkRecord>()

  if (!chunks.length)
    return null

  const targets = selectChunksForRange(chunks, range)
  const expectedSize = targets.reduce((sum, item) => sum + (item.sliceEnd - item.sliceStart), 0)

  let cursor = 0
  const stream = new ReadableStream<Uint8Array>({
    async pull(controller) {
      if (cursor >= targets.length) {
        controller.close()
        return
      }
      const { chunk, sliceStart, sliceEnd } = targets[cursor++]
      if (chunk.chunk_size === 0) {
        controller.enqueue(new Uint8Array(0))
        return
      }
      const fileUrl = await tgGetFileUrl(cfg, chunk.remote_id)
      const headers: Record<string, string> = {}
      if (sliceStart > 0 || sliceEnd < chunk.chunk_size)
        headers.Range = `bytes=${sliceStart}-${sliceEnd - 1}`
      const res = await fetch(fileUrl, { headers })
      if (!res.ok && res.status !== 206)
        throw new ApiError(502, `Telegram 分片下载失败（HTTP ${res.status}）`)
      const arr = new Uint8Array(await res.arrayBuffer())
      // 若上游未按 Range 裁剪，兜底本地裁剪
      const out = arr.byteLength > (sliceEnd - sliceStart)
        ? arr.subarray(sliceStart, sliceEnd)
        : arr
      controller.enqueue(out)
    },
  })

  return {
    body: stream,
    size: expectedSize,
  }
}

export async function tgDelete(env: Env, cfg: StorageConfig, keys: string[]) {
  if (!keys.length)
    return
  for (let i = 0; i < keys.length; i += 40) {
    const batch = keys.slice(i, i + 40)
    const placeholders = batch.map(() => '?').join(',')
    const { results } = await env.DB.prepare(
      `SELECT message_id FROM storage_chunks WHERE object_key IN (${placeholders}) AND message_id > 0`,
    ).bind(...batch).all<{ message_id: number }>()

    if (cfg.tgBotToken && cfg.tgChatId) {
      await Promise.all(results.map(r =>
        fetch(`${TG_API_BASE}/bot${cfg.tgBotToken}/deleteMessage`, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ chat_id: cfg.tgChatId, message_id: r.message_id }),
        }).catch(() => {}),
      ))
    }

    await env.DB.prepare(
      `DELETE FROM storage_chunks WHERE object_key IN (${placeholders})`,
    ).bind(...batch).run()
  }
}

export async function probeTg(botToken: string, chatId: string): Promise<StorageProbeResult> {
  if (!botToken.trim() || !chatId.trim())
    return { ok: false, provider: 'tg', message: '请填写 Telegram Bot Token 和频道 Chat ID' }

  try {
    const meRes = await fetch(`${TG_API_BASE}/bot${botToken.trim()}/getMe`)
    const meJson = await meRes.json().catch(() => null) as TgApiResp<{ username?: string, first_name?: string }> | null
    if (!meRes.ok || !meJson?.ok)
      return { ok: false, provider: 'tg', message: `Bot Token 无效：${meJson?.description || `HTTP ${meRes.status}`}` }

    const chatRes = await fetch(`${TG_API_BASE}/bot${botToken.trim()}/getChat?chat_id=${encodeURIComponent(chatId.trim())}`)
    const chatJson = await chatRes.json().catch(() => null) as TgApiResp<{ title?: string, type?: string }> | null
    if (!chatRes.ok || !chatJson?.ok)
      return { ok: false, provider: 'tg', message: `无法访问频道/群组（请确认已将 @${meJson.result?.username || 'bot'} 设为频道管理员）：${chatJson?.description || `HTTP ${chatRes.status}`}` }

    return {
      ok: true,
      provider: 'tg',
      message: `连接成功！Bot @${meJson.result?.username || '-'} 已接入「${chatJson.result?.title || chatId}」（${chatJson.result?.type || 'channel'}）`,
      detail: { botUsername: meJson.result?.username, chatTitle: chatJson.result?.title, chatType: chatJson.result?.type },
    }
  }
  catch {
    return { ok: false, provider: 'tg', message: '无法连接 api.telegram.org，请检查网络或配置' }
  }
}
