import { defineTool } from '@/tools/types'

export default defineTool({
  id: 'sub',
  name: '订阅与续费',
  desc: '管理会员订阅与车险、云服务等周期续费，折算日均成本，追踪返现净支出与历年价格波动',
  category: 'life',
  icon: 'i-carbon-renew',
  keywords: ['sub', 'subscription', '订阅', '会员', '续费', '车险', '保单', '保险', '价格波动', '返现', '日均', '云服务器', '域名续费'],
  order: 15,
  isNew: true,
})
