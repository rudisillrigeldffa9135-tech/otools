import { defineTool } from '@/tools/types'

export default defineTool({
  id: 'drive',
  name: '轻网盘',
  desc: '个人云端文件管理，支持分片上传、秒传、在线预览、外链分享与 WebDAV 挂载',
  category: 'network',
  icon: 'i-carbon-cloud-app',
  keywords: ['网盘', '云盘', 'webdav', '文件管理', '分享', 'r2', 'drive', '预览'],
  order: 3,
  isNew: true,
})
