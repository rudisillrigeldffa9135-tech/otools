import { http } from '@/http/http'
import { getEnvBaseUrl } from '@/utils'
import { authHeader } from './files'

export interface IDriveNode {
  id: number
  parentId: number
  isDir: boolean
  name: string
  size: number
  mime: string
  sha256: string
  storageProvider?: 'r2' | 'hf' | 'tg'
  trashedAt: number | null
  createdAt: number
  updatedAt: number
  downloadPath?: string
  previewPath?: string
}

export interface IDriveBreadcrumb {
  id: number
  name: string
}

export interface IDriveQuota {
  used: number
  total: number
  count: number
}

export interface IDriveListResp {
  items: IDriveNode[]
  breadcrumbs: IDriveBreadcrumb[]
  quota: IDriveQuota
  storage?: {
    routingMode: string
    availableProviders: Array<'r2' | 'hf' | 'tg'>
  }
}

export interface IDriveShare {
  id: number
  code: string
  nodeId: number
  nodeName?: string
  isDir?: boolean
  hasPassword: boolean
  expiresAt: number | null
  downloads: number
  createdAt: number
}

export interface IWebdavToken {
  id: number
  name: string
  username: string
  rootNodeId: number
  rootName?: string
  readonly: boolean
  lastUsedAt: number | null
  createdAt: number
}

export interface ICreatedWebdavToken extends IWebdavToken {
  secret: string
}

export interface ISharedDriveItem {
  id: number
  parentId: number
  isDir: boolean
  name: string
  size: number
  mime: string
  downloadPath: string
  previewPath: string
}

export interface ISharedDriveResp {
  code: string
  rootId?: number
  rootName: string
  isDir: boolean
  expiresAt: number | null
  items: ISharedDriveItem[]
  breadcrumbs: IDriveBreadcrumb[]
}

export const DRIVE_DIRECT_LIMIT = 50 * 1024 * 1024 // 50 MB
const MULTIPART_CHUNK_SIZE = 10 * 1024 * 1024 // 10 MB
const MAX_HASH_SIZE = 200 * 1024 * 1024 // 200 MB 以内尝试算 SHA-256 秒传

export function listDriveNodes(params: { parentId?: number, trashed?: boolean, q?: string } = {}) {
  const query: Record<string, string | number> = {}
  if (params.parentId)
    query.parentId = params.parentId
  if (params.trashed)
    query.trashed = 1
  if (params.q)
    query.q = params.q
  return http.get<IDriveListResp>('/drive/nodes', query)
}

export function createDriveFolder(parentId: number, name: string) {
  return http.post<IDriveNode>('/drive/folders', { parentId, name })
}

export function renameDriveNode(id: number, name: string) {
  return http.put<IDriveNode>(`/drive/nodes/${id}/rename`, { name })
}

export function moveDriveNodes(ids: number[], targetParentId: number) {
  return http.post<null>('/drive/nodes/move', { ids, targetParentId })
}

export function copyDriveNodes(ids: number[], targetParentId: number) {
  return http.post<null>('/drive/nodes/copy', { ids, targetParentId })
}

export function trashDriveNodes(ids: number[]) {
  return http.post<null>('/drive/nodes/trash', { ids })
}

export function restoreDriveNodes(ids: number[]) {
  return http.post<null>('/drive/nodes/restore', { ids })
}

export function purgeDriveNodes(ids: number[]) {
  return http.post<null>('/drive/nodes/purge', { ids })
}

export function emptyDriveTrash() {
  return http.delete<null>('/drive/trash')
}

export function getDriveLinks(id: number) {
  return http.get<{ downloadPath: string, previewPath: string, expiresIn: number }>(`/drive/nodes/${id}/link`)
}

export function previewDriveText(id: number) {
  return http.get<{ name: string, size: number, text: string }>(`/drive/nodes/${id}/text`)
}

export function listDriveShares() {
  return http.get<IDriveShare[]>('/drive/shares')
}

export function createDriveShare(id: number, expiresIn: number, password = '') {
  return http.post<IDriveShare>(`/drive/nodes/${id}/share`, { expiresIn, password })
}

export function createDriveBatchShare(nodeIds: number[], expiresIn: number, password = '') {
  return http.post<IDriveShare>('/drive/shares/batch', { nodeIds, expiresIn, password })
}

export function deleteDriveShare(id: number) {
  return http.delete<null>(`/drive/shares/${id}`)
}

export function listWebdavTokens() {
  return http.get<IWebdavToken[]>('/drive/webdav')
}

export function createWebdavToken(payload: { name: string, rootNodeId: number, readonly: boolean }) {
  return http.post<ICreatedWebdavToken>('/drive/webdav', payload)
}

export function updateWebdavToken(id: number, payload: { name?: string, rootNodeId?: number, readonly?: boolean }) {
  return http.put<IWebdavToken>(`/drive/webdav/${id}`, payload)
}

export function deleteWebdavToken(id: number) {
  return http.delete<null>(`/drive/webdav/${id}`)
}

export function migrateDriveNode(id: number, targetProvider: 'r2' | 'hf' | 'tg') {
  return http.post<IDriveNode>(`/drive/nodes/${id}/migrate`, { targetProvider })
}

export interface IHfVersionItem {
  id: string
  title: string
  date: string
  authors: string[]
}

export function listHfFileVersions(id: number) {
  return http.get<{ nodeId: number, name: string, versions: IHfVersionItem[] }>(`/drive/nodes/${id}/hf-versions`)
}

export function restoreHfFileVersion(id: number, commitId: string) {
  return http.post<IDriveNode>(`/drive/nodes/${id}/hf-restore`, { commitId })
}

export function dispatchSpaceTask(id: number, action: 'unzip' | 'thumbnail' | 'pdf2img' | 'ocr') {
  return http.post<{ ok: boolean, action: string }>(`/drive/nodes/${id}/space-task`, { action })
}

export function getSharedDrive(code: string, folderId = 0, password = '') {
  const query: Record<string, string | number> = {}
  if (folderId > 0)
    query.folderId = folderId
  const header = password ? { 'X-Share-Password': encodeURIComponent(password) } : undefined
  return http.get<ISharedDriveResp>(
    `/shared/drive/${encodeURIComponent(code)}`,
    query,
    header,
    { hideErrorToast: true },
  )
}

/* ---------------- H5 秒传 / 流式直传 / 分片上传 ---------------- */

async function computeSha256Hex(file: File): Promise<string> {
  if (typeof crypto === 'undefined' || !crypto.subtle || file.size > MAX_HASH_SIZE)
    return ''
  try {
    const buf = await file.arrayBuffer()
    const digest = await crypto.subtle.digest('SHA-256', buf)
    return Array.from(new Uint8Array(digest), b => b.toString(16).padStart(2, '0')).join('')
  }
  catch {
    return ''
  }
}

function xhrUpload(
  url: string,
  method: 'POST' | 'PUT',
  body: Blob,
  headers: Record<string, string>,
  onProgress?: (loaded: number, total: number) => void,
  signal?: AbortSignal,
): Promise<{ status: number, text: string, etag: string }> {
  return new Promise((resolve, reject) => {
    const xhr = new XMLHttpRequest()
    xhr.open(method, url)
    for (const [k, v] of Object.entries(headers))
      xhr.setRequestHeader(k, v)
    xhr.upload.onprogress = (e) => {
      if (e.lengthComputable && onProgress)
        onProgress(e.loaded, e.total)
    }
    xhr.onload = () => {
      resolve({
        status: xhr.status,
        text: xhr.responseText || '',
        etag: xhr.getResponseHeader('ETag') || '',
      })
    }
    xhr.onerror = () => reject(new Error('网络错误，上传失败'))
    xhr.onabort = () => reject(new Error('上传已取消'))
    if (signal) {
      if (signal.aborted) {
        xhr.abort()
        return
      }
      signal.addEventListener('abort', () => xhr.abort(), { once: true })
    }
    xhr.send(body)
  })
}

export async function uploadDriveFileH5(
  file: File,
  parentId: number,
  onProgress?: (percent: number) => void,
  signal?: AbortSignal,
  provider?: 'r2' | 'hf' | 'tg',
): Promise<IDriveNode> {
  const base = getEnvBaseUrl()
  const mime = file.type || 'application/octet-stream'
  const sha256 = await computeSha256Hex(file)

  if (signal?.aborted)
    throw new Error('上传已取消')

  if (sha256) {
    const instant = await http.post<{ hit: boolean, node: IDriveNode | null }>('/drive/upload/instant', {
      parentId,
      name: file.name,
      size: file.size,
      mime,
      sha256,
    })
    if (instant.hit && instant.node) {
      onProgress?.(100)
      return instant.node
    }
  }

  // <= 20 MB（或显式指定 HF 直传且 <= 50 MB）：直接流式上传；> 20 MB 优先走 3 并发分片上传
  const useDirect = file.size <= (provider === 'hf' ? DRIVE_DIRECT_LIMIT : 20 * 1024 * 1024)
  if (useDirect) {
    const providerParam = provider ? `&provider=${encodeURIComponent(provider)}` : ''
    const qs = `parentId=${parentId}&sha256=${encodeURIComponent(sha256)}${providerParam}`
    const res = await xhrUpload(
      `${base}/drive/upload?${qs}`,
      'POST',
      file,
      {
        ...authHeader(),
        'Content-Type': mime,
        'X-File-Name': encodeURIComponent(file.name),
      },
      (loaded, total) => onProgress?.(total ? Math.round((loaded / total) * 100) : 100),
      signal,
    )
    const parsed = JSON.parse(res.text || '{}') as { code?: number, data?: IDriveNode, message?: string }
    if (res.status >= 400 || (parsed.code && parsed.code !== 200) || !parsed.data)
      throw new Error(parsed.message || `上传失败（${res.status}）`)
    return parsed.data
  }

  // > 50 MB：Multipart 分片上传（R2 10 MB / TG 18 MB）
  const init = await http.post<{ uploadId: string, key: string, name: string, mime: string, chunkSize?: number }>('/drive/multipart/init', {
    parentId,
    name: file.name,
    size: file.size,
    mime,
    provider: provider || undefined,
  })
  const chunkSize = init.chunkSize && init.chunkSize > 0 ? init.chunkSize : MULTIPART_CHUNK_SIZE
  const totalParts = Math.ceil(file.size / chunkSize)
  const partLoaded = Array.from({ length: totalParts }, () => 0)
  const parts: { partNumber: number, etag: string }[] = Array.from({ length: totalParts })
  let nextIdx = 0

  const report = () => {
    const sum = partLoaded.reduce((a, b) => a + b, 0)
    onProgress?.(Math.min(99, Math.round((sum / file.size) * 100)))
  }

  try {
    const worker = async () => {
      while (nextIdx < totalParts) {
        if (signal?.aborted)
          throw new Error('上传已取消')
        const idx = nextIdx++
        const partNumber = idx + 1
        const start = idx * chunkSize
        const chunk = file.slice(start, Math.min(file.size, start + chunkSize))
        const qs = `uploadId=${encodeURIComponent(init.uploadId)}&key=${encodeURIComponent(init.key)}&partNumber=${partNumber}&name=${encodeURIComponent(file.name)}`
        const res = await xhrUpload(
          `${base}/drive/multipart/part?${qs}`,
          'PUT',
          chunk,
          { ...authHeader(), 'Content-Type': 'application/octet-stream' },
          (loaded) => {
            partLoaded[idx] = loaded
            report()
          },
          signal,
        )
        const parsed = JSON.parse(res.text || '{}') as { code?: number, data?: { partNumber: number, etag: string }, message?: string }
        if (res.status >= 400 || (parsed.code && parsed.code !== 200) || !parsed.data)
          throw new Error(parsed.message || `分片 ${partNumber} 上传失败`)
        partLoaded[idx] = chunk.size
        parts[idx] = parsed.data
      }
    }

    const concurrency = Math.min(3, totalParts)
    await Promise.all(Array.from({ length: concurrency }, () => worker()))

    const node = await http.post<IDriveNode>('/drive/multipart/complete', {
      uploadId: init.uploadId,
      key: init.key,
      parentId,
      name: init.name,
      size: file.size,
      mime: init.mime,
      sha256,
      parts,
    })
    onProgress?.(100)
    return node
  }
  catch (e) {
    await http.delete<null>(`/drive/multipart/abort?uploadId=${encodeURIComponent(init.uploadId)}&key=${encodeURIComponent(init.key)}`).catch(() => {})
    throw e
  }
}

export function driveUploadUrlMp(parentId: number) {
  return `${getEnvBaseUrl()}/drive/upload?parentId=${parentId}`
}
