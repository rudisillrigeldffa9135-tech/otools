export type PreviewKind = 'image' | 'video' | 'audio' | 'pdf' | 'text' | 'archive' | 'none'

export function formatBytes(bytes: number): string {
  if (!Number.isFinite(bytes) || bytes <= 0)
    return '0 B'
  const units = ['B', 'KB', 'MB', 'GB', 'TB']
  let i = 0
  let v = bytes
  while (v >= 1024 && i < units.length - 1) {
    v /= 1024
    i++
  }
  return `${v >= 100 || i === 0 ? v.toFixed(0) : v.toFixed(1)} ${units[i]}`
}

export function extOf(name: string): string {
  const dot = name.lastIndexOf('.')
  return dot > 0 ? name.slice(dot + 1).toLowerCase() : ''
}

const TEXT_EXTS = new Set([
  'txt',
  'md',
  'markdown',
  'json',
  'yaml',
  'yml',
  'toml',
  'xml',
  'csv',
  'tsv',
  'log',
  'ini',
  'conf',
  'env',
  'sh',
  'bash',
  'zsh',
  'ps1',
  'bat',
  'js',
  'mjs',
  'cjs',
  'ts',
  'mts',
  'jsx',
  'tsx',
  'vue',
  'html',
  'css',
  'scss',
  'less',
  'py',
  'go',
  'rs',
  'java',
  'kt',
  'c',
  'cpp',
  'h',
  'hpp',
  'sql',
  'dockerfile',
  'gitignore',
])

const VIDEO_EXTS = new Set(['mp4', 'webm', 'mov', 'm4v', 'mkv', 'm3u8'])
const AUDIO_EXTS = new Set(['mp3', 'wav', 'ogg', 'flac', 'aac', 'm4a'])
const IMAGE_EXTS = new Set(['png', 'jpg', 'jpeg', 'gif', 'webp', 'avif', 'bmp', 'svg', 'ico'])
const ARCHIVE_EXTS = new Set(['zip', 'rar', '7z', 'tar', 'gz', 'bz2', 'xz'])

export function previewKindOf(name: string, mime = ''): PreviewKind {
  const m = mime.toLowerCase()
  const ext = extOf(name)
  if (m.startsWith('image/') || IMAGE_EXTS.has(ext))
    return 'image'
  if (m.startsWith('video/') || VIDEO_EXTS.has(ext))
    return 'video'
  if (m.startsWith('audio/') || AUDIO_EXTS.has(ext))
    return 'audio'
  if (m === 'application/pdf' || ext === 'pdf')
    return 'pdf'
  if (m === 'application/zip' || m === 'application/x-zip-compressed' || ext === 'zip')
    return 'archive'
  if (m.startsWith('text/') || m === 'application/json' || m === 'application/xml' || TEXT_EXTS.has(ext))
    return 'text'
  return 'none'
}

export function fileIconOf(isDir: boolean, name: string, mime = ''): { icon: string, color: string } {
  if (isDir)
    return { icon: 'i-carbon-folder', color: '#f59e0b' }
  const kind = previewKindOf(name, mime)
  if (kind === 'image')
    return { icon: 'i-carbon-image', color: '#ec4899' }
  if (kind === 'video')
    return { icon: 'i-carbon-video', color: '#8b5cf6' }
  if (kind === 'audio')
    return { icon: 'i-carbon-music', color: '#10b981' }
  if (kind === 'pdf')
    return { icon: 'i-carbon-document-pdf', color: '#ef4444' }
  if (kind === 'text')
    return { icon: 'i-carbon-document', color: '#0ea5e9' }
  const ext = extOf(name)
  if (ARCHIVE_EXTS.has(ext))
    return { icon: 'i-carbon-zip', color: '#f97316' }
  return { icon: 'i-carbon-document-blank', color: '#64748b' }
}
