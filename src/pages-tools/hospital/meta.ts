import { defineTool } from '@/tools/types'

export default defineTool({
  id: 'hospital',
  name: '住院记录',
  desc: '陪护与住院全周期记录：住院天数、24小时出入量平衡、用药医嘱打卡、生命体征趋势、查房谈话护理纪要及费用小结',
  category: 'life',
  icon: 'i-carbon-hospital-bed',
  keywords: ['hospital', '住院', '陪护', '出入量', '用药', '查房', '护理', '谈话', '体征', '病历'],
  order: 16,
  isNew: true,
})
