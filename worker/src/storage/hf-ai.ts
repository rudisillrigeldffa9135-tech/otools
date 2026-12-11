import type { Env } from '../lib'
import { requireUser } from '../auth'
import { ApiError, readJson, str } from '../lib'
import { assertNotLimited, clientKey, recordFailure } from '../ratelimit'
import { getStorageConfig } from './config'

export type AiAssistAction = 'summarize' | 'tags' | 'translate' | 'todo_split'

const HF_ROUTER_URL = 'https://router.huggingface.co/v1/chat/completions'

function buildPrompt(action: AiAssistAction, text: string): { system: string, user: string } {
  switch (action) {
    case 'summarize':
      return {
        system: '你是一个精炼的中文笔记助手。请用 2~4 句话提炼用户文本的核心要点，保留关键信息，输出纯文本。',
        user: text,
      }
    case 'tags':
      return {
        system: '请为以下内容提取 3~5 个简短中文或英文标签，只输出用逗号分隔的标签名，不要解释。',
        user: text,
      }
    case 'translate':
      return {
        system: '你是一个专业翻译助手。若输入主要是中文则翻译为地道英文；若主要是英文或其他语言则翻译为流畅简体中文。只输出译文。',
        user: text,
      }
    case 'todo_split':
      return {
        system: '请把用户的目标或长文本拆解为 3~7 个清晰可执行的小步骤。只输出 JSON 字符串数组，例如 ["步骤1", "步骤2"]，不要输出任何额外文字或代码块标记。',
        user: text,
      }
  }
}

export async function aiAssist(req: Request, env: Env) {
  const user = await requireUser(req, env)
  const ipKey = `ai:${user.id}:${clientKey(req.headers.get('CF-Connecting-IP') || '')}`
  await assertNotLimited(env, ipKey, 30)

  const cfg = await getStorageConfig(env)
  if (!cfg.hfAiEnabled || !cfg.hfToken)
    throw new ApiError(503, '管理员尚未启用 Hugging Face AI 助手，请在站点设置中开启')

  const body = await readJson(req)
  const action = str(body.action, 'action', { required: true, max: 32 }) as AiAssistAction
  if (!['summarize', 'tags', 'translate', 'todo_split'].includes(action))
    throw new ApiError(400, '不支持的 AI 操作类型')
  const text = str(body.text, '文本内容', { required: true, min: 1, max: 12000 })

  const prompt = buildPrompt(action, text)
  const res = await fetch(HF_ROUTER_URL, {
    method: 'POST',
    headers: {
      'Authorization': `Bearer ${cfg.hfToken}`,
      'Content-Type': 'application/json',
    },
    body: JSON.stringify({
      model: cfg.hfAiModel,
      messages: [
        { role: 'system', content: prompt.system },
        { role: 'user', content: prompt.user },
      ],
      max_tokens: 600,
      temperature: 0.3,
    }),
  })

  if (!res.ok) {
    await recordFailure(env, ipKey, 300)
    const errText = await res.text().catch(() => '')
    throw new ApiError(502, `Hugging Face AI 调用失败（HTTP ${res.status}）：${errText.slice(0, 140)}`)
  }

  const json = await res.json() as {
    choices?: Array<{ message?: { content?: string } }>
  }
  const result = (json.choices?.[0]?.message?.content || '').trim()

  if (action === 'todo_split') {
    let items: string[] = []
    try {
      const cleaned = result.replace(/^```(?:json)?/i, '').replace(/```$/i, '').trim()
      const parsed = JSON.parse(cleaned)
      if (Array.isArray(parsed))
        items = parsed.map(x => String(x).trim()).filter(Boolean).slice(0, 10)
    }
    catch {
      items = result
        .split(/\r?\n/)
        .map(line => line.replace(/^(?:[-*•]|\d+[.)、])\s*/, '').trim())
        .filter(Boolean)
        .slice(0, 10)
    }
    return { action, result, items, model: cfg.hfAiModel }
  }

  return { action, result, model: cfg.hfAiModel }
}
