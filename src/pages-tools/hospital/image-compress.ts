/**
 * 客户端强压缩工具（防爆 R2 存储）：
 * - H5：Canvas 等比缩放长边 ≤ 1280px，优先输出 WebP（不支持时降级 JPEG），超 250KB 自动二段降质
 * - 小程序/App：调用 uni.compressImage 压缩并校验体积
 */

export interface CompressedImageResult {
  bytes: Uint8Array
  mime: string
  ext: 'webp' | 'jpg'
  originalSize: number
  compressedSize: number
  previewUrl: string
}

export const MAX_IMAGE_UPLOAD_BYTES = 500 * 1024 // 服务端硬上限 500KB
const TARGET_IMAGE_BYTES = 240 * 1024 // 目标体积 ≤ 240KB
const MAX_DIMENSION = 1280

export function formatBytes(bytes: number): string {
  if (bytes < 1024)
    return `${bytes}B`
  if (bytes < 1024 * 1024)
    return `${(bytes / 1024).toFixed(0)}KB`
  return `${(bytes / (1024 * 1024)).toFixed(2)}MB`
}

// #ifdef H5
function loadImage(src: string): Promise<HTMLImageElement> {
  return new Promise((resolve, reject) => {
    const img = new Image()
    img.onload = () => resolve(img)
    img.onerror = () => reject(new Error('图片加载失败'))
    img.src = src
  })
}

function canvasToBlob(canvas: HTMLCanvasElement, mime: string, quality: number): Promise<Blob | null> {
  return new Promise(resolve => canvas.toBlob(b => resolve(b), mime, quality))
}

export async function compressImageFileH5(file: File): Promise<CompressedImageResult> {
  const objectUrl = URL.createObjectURL(file)
  try {
    const img = await loadImage(objectUrl)
    const scale = Math.min(1, MAX_DIMENSION / Math.max(img.width, img.height))
    const w = Math.max(1, Math.round(img.width * scale))
    const h = Math.max(1, Math.round(img.height * scale))

    const canvas = document.createElement('canvas')
    canvas.width = w
    canvas.height = h
    const ctx = canvas.getContext('2d')
    if (!ctx)
      throw new Error('无法创建画布上下文')
    ctx.drawImage(img, 0, 0, w, h)

    // 优先尝试 WebP，若浏览器不支持则降级 JPEG
    let mime = 'image/webp'
    let ext: 'webp' | 'jpg' = 'webp'
    let blob = await canvasToBlob(canvas, mime, 0.75)
    if (!blob || blob.type !== 'image/webp') {
      mime = 'image/jpeg'
      ext = 'jpg'
      blob = await canvasToBlob(canvas, mime, 0.75)
    }
    if (!blob)
      throw new Error('图片压缩失败')

    // 若仍大于目标体积，二段降质
    if (blob.size > TARGET_IMAGE_BYTES) {
      const second = await canvasToBlob(canvas, mime, 0.56)
      if (second && second.size < blob.size)
        blob = second
    }

    // 极端大图（如超长截图）再缩一档尺寸
    if (blob.size > MAX_IMAGE_UPLOAD_BYTES) {
      const w2 = Math.max(1, Math.round(w * 0.72))
      const h2 = Math.max(1, Math.round(h * 0.72))
      canvas.width = w2
      canvas.height = h2
      ctx.drawImage(img, 0, 0, w2, h2)
      const third = await canvasToBlob(canvas, mime, 0.55)
      if (third)
        blob = third
    }

    if (blob.size > MAX_IMAGE_UPLOAD_BYTES)
      throw new Error(`压缩后仍超过 ${formatBytes(MAX_IMAGE_UPLOAD_BYTES)}，请裁切后上传`)

    const buf = await blob.arrayBuffer()
    const previewUrl = URL.createObjectURL(blob)
    return {
      bytes: new Uint8Array(buf),
      mime,
      ext,
      originalSize: file.size,
      compressedSize: blob.size,
      previewUrl,
    }
  }
  finally {
    URL.revokeObjectURL(objectUrl)
  }
}
// #endif

// #ifndef H5
export async function compressImagePathNative(tempFilePath: string, originalSize = 0): Promise<CompressedImageResult> {
  const compressed = await new Promise<string>((resolve, reject) => {
    uni.compressImage({
      src: tempFilePath,
      quality: 65,
      compressedWidth: MAX_DIMENSION,
      success: res => resolve(res.tempFilePath),
      fail: err => reject(err),
    })
  })
  const fs = uni.getFileSystemManager()
  const buf = await new Promise<ArrayBuffer>((resolve, reject) => {
    fs.readFile({
      filePath: compressed,
      success: res => resolve(res.data as ArrayBuffer),
      fail: err => reject(err),
    })
  })
  if (buf.byteLength > MAX_IMAGE_UPLOAD_BYTES)
    throw new Error(`压缩后仍超过 ${formatBytes(MAX_IMAGE_UPLOAD_BYTES)}，请裁切后上传`)
  return {
    bytes: new Uint8Array(buf),
    mime: 'image/jpeg',
    ext: 'jpg',
    originalSize: originalSize || buf.byteLength,
    compressedSize: buf.byteLength,
    previewUrl: compressed,
  }
}
// #endif
