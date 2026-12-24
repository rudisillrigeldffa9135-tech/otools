import { defineTool } from '@/tools/types'

export default defineTool({
  id: 'bowel',
  name: '拉了吗？',
  desc: '每日大小便极速打卡、布里斯托分型、尿色水合度、拍照自动压缩存图与肠胃趋势统计',
  category: 'life',
  icon: 'i-carbon-chart-bubble',
  keywords: ['bowel', 'poop', 'pee', '拉了吗', '大便', '小便', '排便', '排尿', '布里斯托', '肠胃', '健康'],
  order: 14,
  isNew: true,
})
