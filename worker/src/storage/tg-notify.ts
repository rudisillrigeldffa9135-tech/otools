import type { Env } from '../lib'
import { getStorageConfig } from './config'

const TG_API_BASE = 'https://api.telegram.org'

function escapeHtml(s: string) {
  return s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;')
}

/** 通过 Telegram Bot 向管理员私有频道推送通知/告警 */
export async function sendTgMessage(env: Env, title: string, body: string, chatIdOverride?: string) {
  const cfg = await getStorageConfig(env)
  if (!cfg.tgNotifyEnabled || !cfg.tgBotToken)
    return false
  const targetChatId = (chatIdOverride || cfg.tgChatId).trim()
  if (!targetChatId)
    return false

  const text = `<b>${escapeHtml(title)}</b>\n${escapeHtml(body)}`
  try {
    const res = await fetch(`${TG_API_BASE}/bot${cfg.tgBotToken}/sendMessage`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        chat_id: targetChatId,
        text,
        parse_mode: 'HTML',
        disable_web_page_preview: true,
      }),
    })
    return res.ok
  }
  catch {
    return false
  }
}
