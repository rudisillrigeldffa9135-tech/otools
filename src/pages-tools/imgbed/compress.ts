/** H5 上传前图片预处理：读取宽高、可选压缩与转 WebP；GIF/AVIF 跳过重编码以保留动图与原特性 */

export interface PreparedH5Image {
  blob: Blob
  name: string
  mime: string
  width: number
  height: number
  compressed: boolean
}

export interface PrepareOptions {
  compress: boolean
  toWebp: boolean
  quality?: number
  maxSide?: number
}

function loadH5Image(file: Blob): Promise<{ img: HTMLImageElement, url: string }> {
  return new Promise((resolve, reject) => {
    const url = URL.createObjectURL(file)
    const img = new Image()
    img.onload = () => resolve({ img, url })
    img.onerror = () => {
      URL.revokeObjectURL(url)
      reject(new Error('无法读取图片'))
    }
    img.src = url
  })
}

function replaceExt(name: string, ext: string) {
  const base = (name || 'image').replace(/\.[^./\\]+$/, '') || 'image'
  return `${base}.${ext}`
}

export async function prepareH5Image(file: File, opts: PrepareOptions): Promise<PreparedH5Image> {
  const mime = file.type || 'application/octet-stream'
  const isAnimOrModern = mime === 'image/gif' || mime === 'image/avif'

  let width = 0
  let height = 0
  let img: HTMLImageElement | null = null
  let objectUrl = ''

  try {
    const loaded = await loadH5Image(file)
    img = loaded.img
    objectUrl = loaded.url
    width = img.naturalWidth || 0
    height = img.naturalHeight || 0
  }
  catch {
    return { blob: file, name: file.name || 'image', mime, width: 0, height: 0, compressed: false }
  }

  try {
    if ((!opts.compress && !opts.toWebp) || isAnimOrModern || !width || !height)
      return { blob: file, name: file.name || 'image', mime, width, height, compressed: false }

    const maxSide = opts.maxSide ?? 4096
    const scale = Math.min(1, maxSide / Math.max(width, height))
    const outW = Math.max(1, Math.round(width * scale))
    const outH = Math.max(1, Math.round(height * scale))

    const canvas = document.createElement('canvas')
    canvas.width = outW
    canvas.height = outH
    const ctx = canvas.getContext('2d')
    if (!ctx)
      return { blob: file, name: file.name || 'image', mime, width, height, compressed: false }

    ctx.drawImage(img, 0, 0, outW, outH)

    const targetMime = opts.toWebp
      ? 'image/webp'
      : (mime === 'image/png' && scale === 1 ? 'image/png' : (mime === 'image/webp' ? 'image/webp' : 'image/jpeg'))
    const quality = opts.compress ? (opts.quality ?? 0.85) : 0.92

    const outBlob = await new Promise<Blob | null>(resolve => canvas.toBlob(resolve, targetMime, quality))
    if (!outBlob)
      return { blob: file, name: file.name || 'image', mime, width, height, compressed: false }

    // 若压缩后反而变大（且未强制转格式/缩放），保留原图
    if (outBlob.size >= file.size && !opts.toWebp && scale === 1)
      return { blob: file, name: file.name || 'image', mime, width, height, compressed: false }

    const ext = targetMime === 'image/webp' ? 'webp' : targetMime === 'image/png' ? 'png' : 'jpg'
    return {
      blob: outBlob,
      name: replaceExt(file.name || 'image', ext),
      mime: targetMime,
      width: outW,
      height: outH,
      compressed: true,
    }
  }
  finally {
    if (objectUrl)
      URL.revokeObjectURL(objectUrl)
  }
}
