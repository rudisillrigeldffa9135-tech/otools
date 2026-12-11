import { defineTool } from '@/tools/types'

export default defineTool({
  id: 'movie',
  name: '在线影视',
  desc: '兼容 TVBox 与苹果 CMS 影视源，支持聚合搜索、HLS 播放、历史记录与 GitHub 影视源自动测活',
  category: 'media',
  icon: 'i-carbon-video-filled',
  keywords: ['影视', '电影', 'tvbox', 'm3u8', '视频', '追剧', 'movie'],
  order: 5,
  isNew: true,
})
