import { defineTool } from '@/tools/types'

export default defineTool({
  id: 'imgbed',
  name: '图床',
  desc: '上传图片生成永久外链，支持粘贴即传、压缩转 WebP、Markdown/HTML 一键复制与图库管理',
  category: 'image',
  icon: 'i-carbon-cloud-upload',
  keywords: ['图床', '外链', 'markdown', '图片托管', 'r2', 'imgbed', 'upload'],
  order: 1,
  isNew: true,
})
