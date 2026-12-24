import { defineTool } from '@/tools/types'

export default defineTool({
  id: 'meds',
  name: '吃药记录',
  desc: '常用药物一键打卡记录，清晰展示今日已服/待服时段与服药时间，告别「忘了吃没吃」',
  category: 'life',
  icon: 'i-carbon-medication',
  keywords: ['meds', 'medicine', '吃药', '用药', '打卡', '药物', '提醒', '健康', '胶囊'],
  order: 15,
  isNew: true,
})
