import { defineTool } from '@/tools/types'

export default defineTool({
  id: 'memos',
  name: '随心记',
  desc: '类 Memos 轻量时间流笔记：即写即发、#多级标签、活跃度热力图、卡片待办勾选、压缩传图与分享',
  category: 'text',
  icon: 'i-carbon-chat-bot',
  keywords: ['memos', 'memo', '随心记', '碎片', '灵感', '标签', '热力图', '时间流', '笔记', 'flomo'],
  order: 1,
  isNew: true,
})
