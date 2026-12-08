/**
 * H5 浏览器通用下载工具（兼容 macOS / iOS Safari）：
 * 1. 必须将 <a> 挂载到 document.body 再触发 click()，否则 Safari 会静默忽略；
 * 2. 避免使用 data: URL 直接触发 <a download>，先同步转为 Blob URL；
 * 3. 不设置 target="_blank"，避免 Safari 在异步回调后拦截弹窗或在新标签页打开 blob；
 * 4. 延迟释放 Blob URL，避免 Safari 尚未读取流即被 revokeObjectURL。
 */

export function dataUrlToBlob(dataUrl: string): Blob {
  const commaIdx = dataUrl.indexOf(',')
  if (commaIdx === -1)
    throw new Error('Invalid data URL')
  const header = dataUrl.slice(0, commaIdx)
  const body = dataUrl.slice(commaIdx + 1)
  const mimeMatch = header.match(/data:([^;]+)/i)
  const mime = mimeMatch ? mimeMatch[1] : 'application/octet-stream'
  const isBase64 = /;base64/i.test(header)

  if (!isBase64) {
    return new Blob([decodeURIComponent(body)], { type: mime })
  }

  const bin = atob(body)
  const bytes = new Uint8Array(bin.length)
  for (let i = 0; i < bin.length; i++)
    bytes[i] = bin.charCodeAt(i)
  return new Blob([bytes], { type: mime })
}

export function triggerDownloadH5(
  url: string,
  filename?: string,
  options?: { revokeAfterMs?: number },
): void {
  const a = document.createElement('a')
  a.style.display = 'none'
  a.href = url
  if (filename)
    a.download = filename
  a.rel = 'noopener'
  document.body.appendChild(a)
  a.click()
  setTimeout(() => a.remove(), 100)

  const revokeMs = options?.revokeAfterMs
  if (revokeMs && url.startsWith('blob:')) {
    setTimeout(() => URL.revokeObjectURL(url), revokeMs)
  }
}

export function downloadBlobH5(blob: Blob, filename: string, revokeAfterMs = 15_000): void {
  const url = URL.createObjectURL(blob)
  triggerDownloadH5(url, filename, { revokeAfterMs })
}

export function downloadDataUrlH5(dataUrl: string, filename: string): void {
  if (dataUrl.startsWith('blob:')) {
    triggerDownloadH5(dataUrl, filename)
    return
  }
  const blob = dataUrlToBlob(dataUrl)
  downloadBlobH5(blob, filename)
}
