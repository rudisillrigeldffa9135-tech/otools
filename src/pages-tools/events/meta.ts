import { defineTool } from '@/tools/types'

export default defineTool({
  id: 'events',
  name: '事件记录分析',
  desc: '自定义健康、住院、旅游等记录项目，支持时间轴泳道、日历热力、指标趋势与事件关联多视角分析',
  category: 'life',
  icon: 'i-carbon-calendar-heat-map',
  keywords: ['events', 'timeline', '事件记录', '数据分析', '时间轴', '健康记录', '住院记录', '旅游记录', '热力图'],
  order: 16,
  isNew: true,
})
