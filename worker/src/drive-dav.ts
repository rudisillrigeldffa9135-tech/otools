import type { DriveNodeRow, WebdavTokenRow } from './drive'
import type { Env } from './lib'
import { verifyPassword } from './crypto'
import {
  checkQuota,
  copyNodeTo,
  createDirNode,
  driveObjectKey,
  listChildNodes,
  MAX_DIRECT_UPLOAD_SIZE,
  moveNodeTo,
  putFileNodeFromDav,
  resolveNodeByPath,
  sanitizeDriveName,
  sanitizeMime,
  serveStorageRange,
  trashNodeIds,
} from './drive'
import { resolveTargetProvider, storageDelete, storagePut } from './storage/router'
import { ApiError, now } from './lib'
import { assertNotLimited, clientKey, recordFailure } from './ratelimit'

/**
 * 轻网盘 WebDAV 服务端（Class 1 & 2），挂载于 /dav/*。
 * 支持 OPTIONS / PROPFIND / GET / HEAD / PUT / MKCOL / DELETE / MOVE / COPY / LOCK / UNLOCK。
 */

const DAV_AUTH_WINDOW = 10 * 60
const DAV_LOCK_TTL = 300

export function escapeXml(s: string) {
  return s
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&apos;')
}

export function parseDavSegments(pathname: string): string[] | null {
  if (pathname === '/dav' || pathname === '/dav/')
    return []
  if (!pathname.startsWith('/dav/'))
    return null
  const raw = pathname.slice('/dav/'.length).replace(/\/+$/, '')
  if (!raw)
    return []
  const parts = raw.split('/')
  const decoded: string[] = []
  for (const p of parts) {
    if (!p)
      continue
    let seg: string
    try {
      seg = decodeURIComponent(p)
    }
    catch {
      return null
    }
    if (!seg || seg === '.' || seg === '..' || seg.includes('/') || seg.includes('\\'))
      return null
    decoded.push(seg)
  }
  return decoded
}

function encodeDavHref(segments: string[], isDir: boolean) {
  if (!segments.length)
    return '/dav/'
  const path = segments.map(s => encodeURIComponent(s)).join('/')
  return isDir ? `/dav/${path}/` : `/dav/${path}`
}

function formatPropNode(segments: string[], node: DriveNodeRow, isRoot = false) {
  const isDir = !!node.is_dir
  const href = encodeDavHref(segments, isDir)
  const displayName = isRoot ? 'dav' : node.name
  const lastMod = new Date((node.updated_at || now()) * 1000).toUTCString()
  const created = new Date((node.created_at || now()) * 1000).toISOString()
  const etag = `"${node.id}-${node.updated_at}-${node.size}"`

  const props = isDir
    ? `<D:resourcetype><D:collection/></D:resourcetype>
        <D:getcontenttype>httpd/unix-directory</D:getcontenttype>`
    : `<D:resourcetype/>
        <D:getcontentlength>${node.size}</D:getcontentlength>
        <D:getcontenttype>${escapeXml(node.mime || 'application/octet-stream')}</D:getcontenttype>`

  return `  <D:response>
    <D:href>${escapeXml(href)}</D:href>
    <D:propstat>
      <D:prop>
        <D:displayname>${escapeXml(displayName)}</D:displayname>
        <D:creationdate>${created}</D:creationdate>
        <D:getlastmodified>${lastMod}</D:getlastmodified>
        <D:getetag>${escapeXml(etag)}</D:getetag>
        ${props}
        <D:supportedlock>
          <D:lockentry>
            <D:lockscope><D:exclusive/></D:lockscope>
            <D:locktype><D:write/></D:locktype>
          </D:lockentry>
        </D:supportedlock>
      </D:prop>
      <D:status>HTTP/1.1 200 OK</D:status>
    </D:propstat>
  </D:response>`
}

export function buildMultistatusXml(responses: string[]) {
  return `<?xml version="1.0" encoding="utf-8"?>
<D:multistatus xmlns:D="DAV:">
${responses.join('\n')}
</D:multistatus>`
}

function xmlResponse(xml: string, status = 207, extraHeaders?: Record<string, string>) {
  return new Response(xml, {
    status,
    headers: {
      'Content-Type': 'application/xml; charset=utf-8',
      'Cache-Control': 'no-store',
      ...extraHeaders,
    },
  })
}

function unauthorized() {
  return new Response('Unauthorized', {
    status: 401,
    headers: {
      'WWW-Authenticate': 'Basic realm="OTools WebDAV", charset="UTF-8"',
      'Content-Type': 'text/plain; charset=utf-8',
    },
  })
}

async function authenticateDav(req: Request, env: Env): Promise<WebdavTokenRow | null> {
  const header = req.headers.get('Authorization') || ''
  if (!header.startsWith('Basic '))
    return null
  let decoded = ''
  try {
    const bin = atob(header.slice(6).trim())
    const bytes = Uint8Array.from(bin, c => c.charCodeAt(0))
    decoded = new TextDecoder().decode(bytes)
  }
  catch {
    return null
  }
  const idx = decoded.indexOf(':')
  if (idx <= 0)
    return null
  const username = decoded.slice(0, idx)
  const secret = decoded.slice(idx + 1)
  if (!username || !secret)
    return null

  const limitKey = `dav:${username}:${clientKey(req.headers.get('CF-Connecting-IP') || '')}`
  await assertNotLimited(env, limitKey, 20)

  const token = await env.DB.prepare(
    'SELECT * FROM drive_webdav_tokens WHERE username = ?',
  ).bind(username).first<WebdavTokenRow>()
  if (!token) {
    await recordFailure(env, limitKey, DAV_AUTH_WINDOW)
    return null
  }
  const matched = await verifyPassword(secret, token.secret_hash)
  if (!matched) {
    await recordFailure(env, limitKey, DAV_AUTH_WINDOW)
    return null
  }
  // 更新最近使用时间（每分钟至多写一次）
  const t = now()
  if (t - token.last_used_at >= 60) {
    await env.DB.prepare('UPDATE drive_webdav_tokens SET last_used_at = ? WHERE id = ?')
      .bind(t, token.id)
      .run()
  }
  return token
}

const READONLY_METHODS = new Set(['OPTIONS', 'PROPFIND', 'GET', 'HEAD'])

function parseDestinationSegments(req: Request): string[] | null {
  const dest = req.headers.get('Destination')
  if (!dest)
    return null
  let pathname = dest
  if (/^https?:\/\//i.test(dest)) {
    try {
      pathname = new URL(dest).pathname
    }
    catch {
      return null
    }
  }
  return parseDavSegments(pathname)
}

function parseLockTimeout(req: Request) {
  const raw = req.headers.get('Timeout') || ''
  const m = raw.match(/Second-(\d+)/i)
  if (m) {
    const n = Number(m[1])
    if (Number.isFinite(n) && n > 0)
      return Math.min(n, 3600)
  }
  return DAV_LOCK_TTL
}

function extractLockToken(req: Request) {
  const raw = req.headers.get('Lock-Token') || req.headers.get('If') || ''
  const m = raw.match(/urn:uuid:[0-9a-f-]+/i)
  return m ? m[0] : ''
}

export async function handleWebdav(req: Request, env: Env): Promise<Response> {
  if (req.method === 'OPTIONS') {
    return new Response(null, {
      status: 204,
      headers: {
        'DAV': '1, 2',
        'MS-Author-Via': 'DAV',
        'Allow': 'OPTIONS, GET, HEAD, PUT, DELETE, MKCOL, MOVE, COPY, PROPFIND, LOCK, UNLOCK',
        'Accept-Ranges': 'bytes',
      },
    })
  }

  let token: WebdavTokenRow | null = null
  try {
    token = await authenticateDav(req, env)
  }
  catch (e) {
    if (e instanceof ApiError)
      return new Response(e.message, { status: e.status })
    throw e
  }
  if (!token)
    return unauthorized()

  if (token.readonly && !READONLY_METHODS.has(req.method))
    return new Response('当前 WebDAV 凭证为只读权限', { status: 403 })

  const url = new URL(req.url)
  const segments = parseDavSegments(url.pathname)
  if (!segments)
    return new Response('路径不合法', { status: 400 })

  const userId = token.user_id
  const rootId = token.root_node_id

  try {
    switch (req.method) {
      case 'PROPFIND': {
        const depthHeader = (req.headers.get('Depth') || '1').trim().toLowerCase()
        const depth = depthHeader === '0' ? 0 : 1
        const found = await resolveNodeByPath(env, userId, rootId, segments)
        if (!found)
          return new Response('Not Found', { status: 404 })
        const list = [formatPropNode(segments, found.node, segments.length === 0)]
        if (depth === 1 && found.node.is_dir) {
          const children = await listChildNodes(env, userId, found.node.id)
          for (const child of children)
            list.push(formatPropNode([...segments, child.name], child))
        }
        return xmlResponse(buildMultistatusXml(list), 207)
      }

      case 'GET':
      case 'HEAD': {
        const found = await resolveNodeByPath(env, userId, rootId, segments)
        if (!found)
          return new Response('Not Found', { status: 404 })
        if (found.node.is_dir)
          return new Response('Directory', { status: 200, headers: { 'Content-Type': 'text/plain; charset=utf-8' } })
        return serveStorageRange(req, env, found.node, false)
      }

      case 'MKCOL': {
        if (!segments.length)
          return new Response('Method Not Allowed', { status: 405 })
        const cl = Number(req.headers.get('Content-Length') || 0)
        if (cl > 0)
          return new Response('Unsupported Media Type', { status: 415 })
        const parentSegs = segments.slice(0, -1)
        const name = segments[segments.length - 1]
        const parent = await resolveNodeByPath(env, userId, rootId, parentSegs)
        if (!parent || !parent.node.is_dir)
          return new Response('Conflict', { status: 409 })
        const existing = await resolveNodeByPath(env, userId, rootId, segments)
        if (existing)
          return new Response('Method Not Allowed', { status: 405 })
        await createDirNode(env, userId, parent.node.id, name)
        return new Response(null, { status: 201 })
      }

      case 'PUT': {
        if (!segments.length)
          return new Response('Method Not Allowed', { status: 405 })
        const parentSegs = segments.slice(0, -1)
        const name = sanitizeDriveName(segments[segments.length - 1])
        const parent = await resolveNodeByPath(env, userId, rootId, parentSegs)
        if (!parent || !parent.node.is_dir)
          return new Response('Conflict', { status: 409 })

        const existing = await resolveNodeByPath(env, userId, rootId, segments)
        if (existing?.node.is_dir)
          return new Response('Method Not Allowed', { status: 405 })

        const declaredSize = Number(req.headers.get('Content-Length') || -1)
        if (declaredSize > MAX_DIRECT_UPLOAD_SIZE * 2)
          return new Response('Payload Too Large', { status: 413 })
        if (declaredSize > 0)
          await checkQuota(env, userId, declaredSize)

        const mime = sanitizeMime(req.headers.get('Content-Type'))
        const key = driveObjectKey(userId)
        let size = 0
        let bodyData: ReadableStream<Uint8Array> | ArrayBuffer | Uint8Array
        if (declaredSize === 0 || !req.body) {
          bodyData = new Uint8Array(0)
        }
        else if (declaredSize > 0) {
          bodyData = req.body as ReadableStream<Uint8Array>
          size = declaredSize
        }
        else {
          const buf = await req.arrayBuffer()
          size = buf.byteLength
          if (size > MAX_DIRECT_UPLOAD_SIZE * 2)
            return new Response('Payload Too Large', { status: 413 })
          await checkQuota(env, userId, size)
          bodyData = buf
        }

        const { provider } = await resolveTargetProvider(env, size)
        const ref = await storagePut(env, provider, key, bodyData, { mime, fileName: name })

        try {
          await putFileNodeFromDav(env, userId, parent.node.id, name, {
            size,
            mime,
            r2Key: ref.key,
            storageProvider: ref.provider,
            storageMeta: ref.meta || '',
          })
        }
        catch (e) {
          await storageDelete(env, [ref]).catch(() => {})
          throw e
        }
        return new Response(null, { status: existing ? 204 : 201 })
      }

      case 'DELETE': {
        if (!segments.length)
          return new Response('Forbidden', { status: 403 })
        const found = await resolveNodeByPath(env, userId, rootId, segments)
        if (!found)
          return new Response('Not Found', { status: 404 })
        await trashNodeIds(env, userId, [found.node.id])
        return new Response(null, { status: 204 })
      }

      case 'MOVE':
      case 'COPY': {
        if (!segments.length)
          return new Response('Forbidden', { status: 403 })
        const src = await resolveNodeByPath(env, userId, rootId, segments)
        if (!src)
          return new Response('Not Found', { status: 404 })
        const destSegs = parseDestinationSegments(req)
        if (!destSegs || !destSegs.length)
          return new Response('Bad Request', { status: 400 })
        const destParent = await resolveNodeByPath(env, userId, rootId, destSegs.slice(0, -1))
        if (!destParent || !destParent.node.is_dir)
          return new Response('Conflict', { status: 409 })

        const overwrite = (req.headers.get('Overwrite') || 'T').toUpperCase() !== 'F'
        const destExisting = await resolveNodeByPath(env, userId, rootId, destSegs)
        if (destExisting && !overwrite)
          return new Response('Precondition Failed', { status: 412 })

        const destName = destSegs[destSegs.length - 1]
        if (req.method === 'MOVE')
          await moveNodeTo(env, userId, src.node.id, destParent.node.id, destName, overwrite)
        else
          await copyNodeTo(env, userId, src.node.id, destParent.node.id, destName, overwrite)

        return new Response(null, { status: destExisting ? 204 : 201 })
      }

      case 'LOCK': {
        const timeout = parseLockTimeout(req)
        const existingToken = extractLockToken(req)
        const path = encodeDavHref(segments, false)
        const t = now()
        const lockToken = existingToken || `urn:uuid:${crypto.randomUUID()}`

        if (existingToken) {
          await env.DB.prepare(
            'UPDATE drive_locks SET expires_at = ? WHERE token = ? AND user_id = ?',
          ).bind(t + timeout, existingToken, userId).run()
        }
        else {
          const depth = (req.headers.get('Depth') || '0').trim()
          await env.DB.prepare(
            `INSERT INTO drive_locks (token, user_id, path, depth, owner, expires_at)
             VALUES (?, ?, ?, ?, ?, ?)
             ON CONFLICT(token) DO UPDATE SET expires_at = excluded.expires_at`,
          ).bind(lockToken, userId, path, depth, token.username, t + timeout).run()
        }

        const xml = `<?xml version="1.0" encoding="utf-8"?>
<D:prop xmlns:D="DAV:">
  <D:lockdiscovery>
    <D:activelock>
      <D:locktype><D:write/></D:locktype>
      <D:lockscope><D:exclusive/></D:lockscope>
      <D:depth>0</D:depth>
      <D:owner><D:href>${escapeXml(token.username)}</D:href></D:owner>
      <D:timeout>Second-${timeout}</D:timeout>
      <D:locktoken><D:href>${escapeXml(lockToken)}</D:href></D:locktoken>
      <D:lockroot><D:href>${escapeXml(path)}</D:href></D:lockroot>
    </D:activelock>
  </D:lockdiscovery>
</D:prop>`
        return xmlResponse(xml, 200, { 'Lock-Token': `<${lockToken}>` })
      }

      case 'UNLOCK': {
        const lockToken = extractLockToken(req)
        if (!lockToken)
          return new Response('Bad Request', { status: 400 })
        await env.DB.prepare('DELETE FROM drive_locks WHERE token = ? AND user_id = ?')
          .bind(lockToken, userId)
          .run()
        return new Response(null, { status: 204 })
      }

      default:
        return new Response('Method Not Allowed', { status: 405 })
    }
  }
  catch (e) {
    if (e instanceof ApiError)
      return new Response(e.message, { status: e.status, headers: { 'Content-Type': 'text/plain; charset=utf-8' } })
    console.error(e)
    return new Response('Internal Server Error', { status: 500 })
  }
}
