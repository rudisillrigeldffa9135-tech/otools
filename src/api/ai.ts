import { http } from '@/http/http'

export type AiAssistAction = 'summarize' | 'tags' | 'translate' | 'todo_split'

export function callAiAssist(action: AiAssistAction, text: string) {
  return http.post<{ action: AiAssistAction, result: string, items?: string[], model: string }>('/ai/assist', {
    action,
    text,
  })
}
