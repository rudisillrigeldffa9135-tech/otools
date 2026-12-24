import type { DriveNodeRow } from '../drive'
import type { Env } from '../lib'
import { extractTags, hasAnyTodo } from '../../../src/pages-tools/memos/markdown'
import { deriveTitle } from '../../../src/pages-tools/notes/note-text'
import { encryptJson } from '../crypto'
import { createDirNode, driveObjectKey, sanitizeDriveName, sanitizeMime } from '../drive'
import { ApiError, now } from '../lib'
import { parseTarget } from '../shortlink'
import { getSiteConfig } from '../site'
import { getStorageConfig } from './config'
import { resolveTargetProvider, storageDelete, storagePut } from './router'
import { tgGetFileUrl } from './tg'

const TG_API_BASE = 'https://api.telegram.org'
const INBOX_FOLDER_NAME = 'TG收集箱'

interface TgUpdate {
  message?: TgMessage
  edited_message?: TgMessage
  channel_post?: TgMessage
}

interface TgMessage {
  message_id: number
  from?: { id: number, username?: string }
  chat: { id: number, type: string }
  text?: string
  caption?: string
  document?: { file_id: string, file_name?: string, mime_type?: string, file_size?: number }
  photo?: Array<{ file_id: string, file_size?: number }>
  video?: { file_id: string, file_name?: string, mime_type?: string, file_size?: number }
  audio?: { file_id: string, file_name?: string, mime_type?: string, file_size?: number }
}

async function replyTg(botToken: string, chatId: number, text: string, replyTo?: number) {
  const res = await fetch(`${TG_API_BASE}/bot${botToken}/sendMessage`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({
      chat_id: chatId,
      text,
      reply_to_message_id: replyTo,
      disable_web_page_preview: true,
    }),
  }).catch(() => null)
  if (res && !res.ok)
    console.error('TG reply failed:', res.status, await res.text().catch(() => ''))
}

function isAuthorizedSender(msg: TgMessage, allowedRaw: string, configuredChatId: string): boolean {
  const senderId = String(msg.from?.id || '')
  const chatId = String(msg.chat.id)
  if (configuredChatId && chatId === configuredChatId)
    return true
  const allowed = allowedRaw.split(/[,\s]+/).map(s => s.trim()).filter(Boolean)
  if (!allowed.length)
    return false
  return allowed.includes(senderId) || allowed.includes(chatId)
}

async function ensureInboxFolder(env: Env, userId: number): Promise<number> {
  const existing = await env.DB.prepare(
    `SELECT id FROM drive_nodes WHERE user_id = ? AND parent_id = 0 AND name = ? AND is_dir = 1 AND trashed_at = 0`,
  ).bind(userId, INBOX_FOLDER_NAME).first<{ id: number }>()
  if (existing)
    return existing.id
  const created = await createDirNode(env, userId, 0, INBOX_FOLDER_NAME)
  return created.id
}

function randomShortCode() {
  const chars = 'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789'
  const out: string[] = []
  for (const b of crypto.getRandomValues(new Uint8Array(6)))
    out.push(chars[b % chars.length])
  return out.join('')
}

export async function handleTgWebhook(req: Request, env: Env) {
  const cfg = await getStorageConfig(env)
  if (!cfg.tgWebhookEnabled || !cfg.tgBotToken)
    return { ok: true, ignored: 'disabled' }

  const headerSecret = req.headers.get('X-Telegram-Bot-Api-Secret-Token') || ''
  if (!cfg.tgWebhookSecret || headerSecret !== cfg.tgWebhookSecret)
    throw new ApiError(403, 'Invalid webhook secret')

  const update = await req.json().catch(() => null) as TgUpdate | null
  const msg = update?.message || update?.edited_message || update?.channel_post
  if (!msg)
    return { ok: true }

  try {
    if (!isAuthorizedSender(msg, cfg.tgAllowedUserIds, cfg.tgChatId)) {
      await replyTg(cfg.tgBotToken, msg.chat.id, `未授权账号（你的 ID: ${msg.from?.id || msg.chat.id}），请先在站点设置将此 ID 加入允许列表。`, msg.message_id)
      return { ok: true, ignored: 'unauthorized' }
    }

    const userId = cfg.tgOwnerUserId || 1
    const text = (msg.text || '').trim().replace(/^\/(\w+)@\w+/, '/$1')

    // 1. 媒体/文件消息：存入轻网盘 /TG收集箱
    const media = msg.document || msg.video || msg.audio || (msg.photo?.length ? msg.photo[msg.photo.length - 1] : null)
    if (media) {
      const size = media.file_size || 0
      if (size > 20 * 1024 * 1024) {
        await replyTg(cfg.tgBotToken, msg.chat.id, '文件超过 20 MB（TG Bot API 下载上限），请通过网页端上传。', msg.message_id)
        return { ok: true }
      }
      const fileUrl = await tgGetFileUrl(cfg, media.file_id)
      const fileRes = await fetch(fileUrl)
      if (!fileRes.ok || !fileRes.body) {
        await replyTg(cfg.tgBotToken, msg.chat.id, '从 Telegram 拉取文件失败，请重试。', msg.message_id)
        return { ok: true }
      }
      const rawName = msg.document?.file_name
        || msg.video?.file_name
        || msg.audio?.file_name
        || (msg.photo ? `tg-photo-${msg.message_id}.jpg` : `tg-file-${msg.message_id}`)
      const safeName = sanitizeDriveName(rawName)
      const rawMime = msg.document?.mime_type
        || msg.video?.mime_type
        || msg.audio?.mime_type
        || (msg.photo ? 'image/jpeg' : 'application/octet-stream')
      const mime = sanitizeMime(rawMime)
      const buf = new Uint8Array(await fileRes.arrayBuffer())
      const folderId = await ensureInboxFolder(env, userId)
      const { provider } = await resolveTargetProvider(env, buf.byteLength)
      const key = driveObjectKey(userId)
      const ref = await storagePut(env, provider, key, buf, { mime, fileName: safeName })
      const t = now()
      try {
        await env.DB.prepare(
          `INSERT INTO drive_nodes (user_id, parent_id, is_dir, name, size, mime, sha256, r2_key, storage_provider, storage_meta, trashed_at, created_at, updated_at)
           VALUES (?, ?, 0, ?, ?, ?, '', ?, ?, ?, 0, ?, ?)`,
        ).bind(userId, folderId, safeName, buf.byteLength, mime, ref.key, ref.provider, ref.meta || '', t, t).run<DriveNodeRow>()
        await replyTg(cfg.tgBotToken, msg.chat.id, `已存入轻网盘 /${INBOX_FOLDER_NAME}/${safeName}（${ref.provider.toUpperCase()}）`, msg.message_id)
      }
      catch (e) {
        await storageDelete(env, [ref]).catch(() => {})
        await replyTg(cfg.tgBotToken, msg.chat.id, `保存网盘失败：${e instanceof Error ? e.message : '未知错误'}`, msg.message_id)
      }
      return { ok: true }
    }

    if (!text)
      return { ok: true }

    if (text === '/start' || text === '/help') {
      await replyTg(
        cfg.tgBotToken,
        msg.chat.id,
        [
          'OTools 快捷收集箱指令：',
          '/memo 内容 #标签 — 发布一条随心记',
          '/note 内容 — 保存为加密便签（直接发文本也会存为便签）',
          '/todo 内容 — 添加为待办事项',
          '/short URL — 生成短链接',
          '发送任意文件/图片（≤20 MB）— 自动存入轻网盘 /TG收集箱',
        ].join('\n'),
        msg.message_id,
      )
      return { ok: true }
    }

    // 2. /short <URL>
    if (/^\/(?:short|s)\s+/i.test(text)) {
      const rawUrl = text.replace(/^\/(?:short|s)\s+/i, '').trim()
      try {
        const target = parseTarget(rawUrl, new URL(req.url).host)
        const code = randomShortCode()
        const t = now()
        await env.DB.prepare(
          'INSERT INTO short_links (user_id, code, url, title, expires_at, created_at, updated_at) VALUES (?, ?, ?, ?, 0, ?, ?)',
        ).bind(userId, code, target, '', t, t).run()
        const shortUrl = `${new URL(req.url).origin}/s/${code}`
        await replyTg(cfg.tgBotToken, msg.chat.id, `短链已生成：${shortUrl}`, msg.message_id)
      }
      catch (e) {
        await replyTg(cfg.tgBotToken, msg.chat.id, `生成短链失败：${e instanceof Error ? e.message : '格式错误'}`, msg.message_id)
      }
      return { ok: true }
    }

    // 3. /todo <内容> 或 待办: <内容>
    if (/^(?:\/todo\s+|todo[:：]\s*|待办[:：]\s*)/i.test(text)) {
      const title = text.replace(/^(?:\/todo\s+|todo[:：]\s*|待办[:：]\s*)/i, '').trim().slice(0, 500)
      if (!title)
        return { ok: true }
      const encrypted = await encryptJson(env.VAULT_KEY, userId, { title, note: '', subtasks: [], tags: ['TG'] })
      const t = now()
      await env.DB.prepare(
        `INSERT INTO todos (user_id, key_owner_id, data, priority, tz_offset, sort, created_at, updated_at)
         VALUES (?, ?, ?, 0, 480, ?, ?, ?)`,
      ).bind(userId, userId, encrypted, t, t, t).run()
      await replyTg(cfg.tgBotToken, msg.chat.id, `已添加待办：${title}`, msg.message_id)
      return { ok: true }
    }

    // 3.5 /memo <内容> -> 随心记
    if (/^\/memo\s+/i.test(text)) {
      const memoContent = text.replace(/^\/memo\s+/i, '').trim()
      if (!memoContent)
        return { ok: true }
      const tags = extractTags(memoContent)
      const hasTodo = hasAnyTodo(memoContent) ? 1 : 0
      const encrypted = await encryptJson(env.VAULT_KEY, userId, { content: memoContent, tags, attachments: [] })
      const t = now()
      const d = new Date()
      const day = `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`
      await env.DB.prepare(
        `INSERT INTO memos (user_id, status, visibility, pinned, has_media, has_todo, day, data, created_at, updated_at)
         VALUES (?, 'active', 'private', 0, 0, ?, ?, ?, ?, ?)`,
      ).bind(userId, hasTodo, day, encrypted, t, t).run()
      await replyTg(cfg.tgBotToken, msg.chat.id, `已发布随心记${tags.length ? `（${tags.map(x => `#${x}`).join(' ')}）` : ''}`, msg.message_id)
      return { ok: true }
    }

    // 4. /note <内容> 或默认纯文本 -> 加密便签
    const content = text.replace(/^\/note\s+/i, '').trim()
    if (content) {
      const title = deriveTitle(content)
      const encrypted = await encryptJson(env.VAULT_KEY, userId, { title, content })
      const t = now()
      await env.DB.prepare(
        'INSERT INTO notes (user_id, data, size, pinned, version, created_at, updated_at) VALUES (?, ?, ?, 0, 1, ?, ?)',
      ).bind(userId, encrypted, content.length, t, t).run()
      await replyTg(cfg.tgBotToken, msg.chat.id, `已保存为加密便签：「${title || '无标题'}」`, msg.message_id)
    }
  }
  catch (e) {
    console.error('TG webhook error:', e)
    await replyTg(cfg.tgBotToken, msg.chat.id, `处理失败：${e instanceof Error ? e.message : '内部错误'}`, msg.message_id)
  }

  return { ok: true }
}

/** 管理员一键向 Telegram 注册 Bot Webhook（若已配置免 Access 的外链域名则自动绑定到外链域名） */
export async function registerTgWebhook(req: Request, env: Env) {
  const cfg = await getStorageConfig(env)
  if (!cfg.tgBotToken)
    throw new ApiError(400, '请先填写并保存 Telegram Bot Token')
  if (!cfg.tgWebhookEnabled)
    throw new ApiError(400, '请先打开「Bot Webhook」开关并点击「保存全部存储与联动配置」')
  if (!cfg.tgWebhookSecret)
    throw new ApiError(400, '请先保存一次存储配置以生成 Webhook 密钥')

  const siteCfg = await getSiteConfig(env)
  const baseOrigin = siteCfg.shareOrigin || new URL(req.url).origin
  const webhookUrl = `${baseOrigin}/api/tg/webhook`
  const res = await fetch(`${TG_API_BASE}/bot${cfg.tgBotToken}/setWebhook`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({
      url: webhookUrl,
      secret_token: cfg.tgWebhookSecret,
      allowed_updates: ['message', 'edited_message', 'channel_post'],
      drop_pending_updates: true,
    }),
  })
  const json = await res.json().catch(() => null) as { ok?: boolean, description?: string } | null
  if (!res.ok || !json?.ok)
    throw new ApiError(502, `注册 Webhook 失败：${json?.description || `HTTP ${res.status}`}`)

  // 自动注册机器人斜杠命令菜单
  await fetch(`${TG_API_BASE}/bot${cfg.tgBotToken}/setMyCommands`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({
      commands: [
        { command: 'help', description: '查看机器人指令帮助' },
        { command: 'memo', description: '发布随心记：/memo 内容 #标签' },
        { command: 'note', description: '保存为加密便签：/note 内容' },
        { command: 'todo', description: '添加待办事项：/todo 内容' },
        { command: 'short', description: '生成短链接：/short https://...' },
      ],
    }),
  }).catch(() => {})

  // 查询 Telegram 当前 Webhook 投递状态，便于排查是否被拦截
  const infoRes = await fetch(`${TG_API_BASE}/bot${cfg.tgBotToken}/getWebhookInfo`).catch(() => null)
  const infoJson = infoRes?.ok
    ? await infoRes.json().catch(() => null) as { result?: { pending_update_count?: number, last_error_message?: string } } | null
    : null

  return {
    ok: true,
    webhookUrl,
    pendingUpdateCount: infoJson?.result?.pending_update_count ?? 0,
    lastErrorMessage: infoJson?.result?.last_error_message || '',
  }
}
