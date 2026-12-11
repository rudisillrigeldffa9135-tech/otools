import { defineTool } from '@/tools/types'

export default defineTool({
  id: 'music',
  name: '在线音乐',
  desc: '兼容洛雪音乐（LX Music）自定义音源与列表导入，支持安全沙箱解析、歌词同步与 GitHub 音源测活',
  category: 'media',
  icon: 'i-carbon-music',
  keywords: ['音乐', '洛雪', 'lx-music', '音源', '歌单', '歌词', 'music'],
  order: 6,
  isNew: true,
})
