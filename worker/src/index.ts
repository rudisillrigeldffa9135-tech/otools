/**
 * OTools Cloudflare Worker 入口
 * - /api/*：认证、用户管理、密码库、短链、文本 / 文件快传、便签、我的 IP、DNS、汇率、域名注册信息等接口（D1 + R2 存储）
 * - /api/webshell/relay：WebShell 的 WebSocket ↔ SSH 服务器 TCP 中转（Durable Object WebShellRelay）
 * - /s/:code：短链跳转
 * - /r/:code：文本快传的纯文本页面（类似 GitHub Raw）
 * - 其余请求：交给静态资源（H5 构建产物 dist/build/h5），见 wrangler.jsonc 的 assets 配置
 * - 定时任务（wrangler.jsonc 的 triggers.crons）：清理过期的文件、快传、限流记录与会话
 */
import type { Env } from './lib'
import * as admin from './admin'
import * as anniversary from './anniversary'
import * as auth from './auth'
import * as bowel from './bowel'
import * as calendar from './calendar'
import * as dns from './dns'
import * as drive from './drive'
import { handleWebdav } from './drive-dav'
import * as files from './files'
import * as hospital from './hospital'
import * as images from './images'
import { ApiError, fail, now, ok } from './lib'
import * as meds from './meds'
import * as memos from './memos'
import * as movie from './movie'
import * as music from './music'
import * as network from './network'
import * as notes from './notes'
import * as notify from './notify'
import * as paste from './paste'
import * as rates from './rates'
import * as shortlink from './shortlink'
import * as site from './site'
import * as storageAdmin from './storage/admin'
import { runD1Backup } from './storage/backup'
import { runR2ColdMigration } from './storage/cold-migrate'
import { aiAssist } from './storage/hf-ai'
import { listHfFileVersions, restoreHfFileVersion } from './storage/hf-history'
import { dispatchSpaceTask, handleSpaceCallback } from './storage/hf-space'
import { handleTgWebhook } from './storage/tg-webhook'
import * as subscription from './subscription'
import * as todo from './todo'
import * as vault from './vault'
import * as webshell from './webshell'
import * as whereis from './whereis'
import * as whois from './whois'

export { WebShellRelay } from './webshell-relay'

type Handler = (req: Request, env: Env, params: Record<string, string>) => Promise<unknown>

interface Route {
  method: string
  pattern: RegExp
  keys: string[]
  handler: Handler
}

const routes: Route[] = []

/** 注册路由，path 支持 :param 占位 */
function route(method: string, path: string, handler: Handler) {
  const keys: string[] = []
  const pattern = new RegExp(`^${path.replace(/:(\w+)/g, (_, key) => {
    keys.push(key)
    return '([^/]+)'
  })}$`)
  routes.push({ method, pattern, keys, handler })
}

route('GET', '/api/auth/status', auth.status)
route('POST', '/api/auth/setup', auth.setup)
route('POST', '/api/auth/register', auth.register)
route('POST', '/api/auth/login', auth.login)
route('GET', '/api/auth/logout', auth.logout)
route('GET', '/api/user/info', auth.userInfo)
route('POST', '/api/user/password', auth.changePassword)

route('GET', '/api/site/config', site.publicSiteConfig)
route('GET', '/api/admin/site', site.getAdminSiteSettings)
route('PUT', '/api/admin/site', site.updateAdminSiteSettings)
route('POST', '/api/admin/site/probe', site.probeShareOrigin)

route('GET', '/api/admin/storage', storageAdmin.getAdminStorage)
route('PUT', '/api/admin/storage', storageAdmin.updateAdminStorage)
route('POST', '/api/admin/storage/probe', storageAdmin.probeAdminStorage)
route('POST', '/api/admin/storage/backup', storageAdmin.triggerAdminBackup)
route('GET', '/api/admin/storage/backup/download', storageAdmin.downloadAdminBackup)
route('POST', '/api/admin/storage/cold-migrate', storageAdmin.triggerAdminColdMigrate)
route('POST', '/api/admin/storage/tg-webhook', storageAdmin.registerAdminTgWebhook)

route('POST', '/api/tg/webhook', handleTgWebhook)
route('POST', '/api/ai/assist', aiAssist)
route('POST', '/api/storage/space-callback', handleSpaceCallback)

route('GET', '/api/admin/users', admin.listUsers)
route('POST', '/api/admin/users', admin.createUser)
route('PUT', '/api/admin/users/:id', admin.updateUser)
route('DELETE', '/api/admin/users/:id', admin.deleteUser)

route('GET', '/api/vault', vault.listItems)
route('POST', '/api/vault', vault.createItem)
// 固定路径要排在 /:id 之前
route('GET', '/api/vault/health', vault.health)
route('POST', '/api/vault/breach', vault.breach)
route('GET', '/api/vault/:id', vault.getItem)
route('PUT', '/api/vault/:id', vault.updateItem)
route('DELETE', '/api/vault/:id', vault.deleteItem)

route('GET', '/api/links', shortlink.listLinks)
route('POST', '/api/links', shortlink.createLink)
route('PUT', '/api/links/:id', shortlink.updateLink)
route('DELETE', '/api/links/:id', shortlink.deleteLink)

route('GET', '/api/notes', notes.listNotes)
route('POST', '/api/notes', notes.createNote)
route('GET', '/api/notes/:id', notes.getNote)
route('GET', '/api/notes/:id/versions', notes.listVersions)
route('DELETE', '/api/notes/:id/versions', notes.clearVersions)
route('GET', '/api/notes/:id/versions/:vid', notes.getVersion)
route('POST', '/api/notes/:id/versions/:vid/restore', notes.restoreVersion)
route('PUT', '/api/notes/:id', notes.updateNote)
route('DELETE', '/api/notes/:id', notes.deleteNote)
route('POST', '/api/notes/:id/share', notes.shareNote)
route('DELETE', '/api/notes/:id/share', notes.unshareNote)
route('GET', '/api/shared/notes/:code', notes.getSharedNote)
route('GET', '/api/note-folders', notes.listFolders)
route('POST', '/api/note-folders', notes.createFolder)
route('PUT', '/api/note-folders/:id', notes.renameFolder)
route('DELETE', '/api/note-folders/:id', notes.deleteFolder)

// 待办：固定路径要排在 /:id 之前
route('GET', '/api/todos', todo.overview)
route('POST', '/api/todos', todo.createTodo)
route('POST', '/api/todos/reorder', todo.reorderTodos)
route('DELETE', '/api/todos/done', todo.clearDone)
route('GET', '/api/todos/stats', todo.stats)
route('PUT', '/api/todos/:id', todo.updateTodo)
route('DELETE', '/api/todos/:id', todo.deleteTodo)
route('POST', '/api/todos/:id/complete', todo.completeTodo)
route('POST', '/api/todo-focus', todo.addFocus)
route('POST', '/api/todo-lists', todo.createList)
route('PUT', '/api/todo-lists/:id', todo.updateList)
route('DELETE', '/api/todo-lists/:id', todo.deleteList)
route('POST', '/api/todo-lists/:id/members', todo.addMember)
route('DELETE', '/api/todo-lists/:id/members/:userId', todo.removeMember)

route('GET', '/api/anniversaries', anniversary.listAnniversaries)
route('POST', '/api/anniversaries', anniversary.createAnniversary)
route('PUT', '/api/anniversaries/:id', anniversary.updateAnniversary)
route('DELETE', '/api/anniversaries/:id', anniversary.deleteAnniversary)
route('GET', '/api/anniversaries/:id/share', anniversary.getShare)
route('POST', '/api/anniversaries/:id/share', anniversary.shareAnniversary)
route('DELETE', '/api/anniversaries/:id/share', anniversary.unshareAnniversary)
route('POST', '/api/anniversaries/:id/background', anniversary.uploadBackground)
route('DELETE', '/api/anniversaries/:id/background', anniversary.deleteBackground)
route('GET', '/api/anniv-bg/:name', anniversary.serveBackground)
route('GET', '/api/shared/anniversaries/:code', anniversary.getSharedAnniversary)

route('GET', '/api/today', notify.today)
route('GET', '/api/notifications', notify.listNotifications)
route('GET', '/api/notifications/unread', notify.unreadCount)
route('POST', '/api/notifications/read', notify.readNotifications)
route('DELETE', '/api/notifications', notify.clearNotifications)
route('GET', '/api/push/key', notify.pushKey)
route('POST', '/api/push/subscribe', notify.subscribePush)
route('POST', '/api/push/unsubscribe', notify.unsubscribePush)
route('POST', '/api/push/test', notify.testPush)
route('GET', '/api/calendar', calendar.getCalendar)
route('POST', '/api/calendar', calendar.resetCalendar)
route('DELETE', '/api/calendar', calendar.disableCalendar)
route('GET', '/api/cal/:token', calendar.serveCalendar)

// WebShell：数据端到端加密，服务端只存密文
route('GET', '/api/webshell/vault', webshell.getVault)
route('POST', '/api/webshell/vault', webshell.createVault)
route('PUT', '/api/webshell/vault', webshell.updateVault)
route('DELETE', '/api/webshell/vault', webshell.resetVault)
route('GET', '/api/webshell/items', webshell.listItems)
route('PUT', '/api/webshell/items/:id', webshell.putItem)
route('DELETE', '/api/webshell/items/:id', webshell.deleteItem)
route('POST', '/api/webshell/ticket', webshell.createTicket)
route('GET', '/api/webshell/relay', webshell.relay)
route('POST', '/api/webshell/probe', webshell.probe)
route('GET', '/api/webshell/sessions', webshell.listSessions)

// 归属查询
route('GET', '/api/whereis/overview', whereis.overview)
route('POST', '/api/whereis/subjects', whereis.createSubject)
route('PUT', '/api/whereis/subjects/:id', whereis.updateSubject)
route('DELETE', '/api/whereis/subjects/:id', whereis.deleteSubject)
route('POST', '/api/whereis/accounts', whereis.createAccount)
route('PUT', '/api/whereis/accounts/:id', whereis.updateAccount)
route('DELETE', '/api/whereis/accounts/:id', whereis.deleteAccount)
route('POST', '/api/whereis/assets', whereis.createAsset)
route('PUT', '/api/whereis/assets/:id', whereis.updateAsset)
route('DELETE', '/api/whereis/assets/:id', whereis.deleteAsset)

// 订阅与续费
route('GET', '/api/subscriptions', subscription.listSubscriptions)
route('POST', '/api/subscriptions', subscription.createSubscription)
route('PUT', '/api/subscriptions/:id', subscription.updateSubscription)
route('DELETE', '/api/subscriptions/:id', subscription.deleteSubscription)
route('POST', '/api/subscriptions/:id/renew', subscription.renewSubscription)
route('POST', '/api/subscriptions/:id/records', subscription.createRecord)
route('PUT', '/api/subscription-records/:rid', subscription.updateRecord)
route('DELETE', '/api/subscription-records/:rid', subscription.deleteRecord)

// 住院记录
route('GET', '/api/hospital/overview', hospital.overview)
route('POST', '/api/hospital/admissions', hospital.createAdmission)
route('PUT', '/api/hospital/admissions/:id', hospital.updateAdmission)
route('DELETE', '/api/hospital/admissions/:id', hospital.deleteAdmission)
route('POST', '/api/hospital/entries', hospital.createEntry)
route('PUT', '/api/hospital/entries/:id', hospital.updateEntry)
route('DELETE', '/api/hospital/entries/:id', hospital.deleteEntry)
route('POST', '/api/hospital/medications', hospital.createMedication)
route('PUT', '/api/hospital/medications/:id', hospital.updateMedication)
route('DELETE', '/api/hospital/medications/:id', hospital.deleteMedication)
route('POST', '/api/hospital/med-logs', hospital.createMedLog)
route('DELETE', '/api/hospital/med-logs/:id', hospital.deleteMedLog)
route('POST', '/api/hospital/presets', hospital.createPreset)
route('DELETE', '/api/hospital/presets/:id', hospital.deletePreset)
route('POST', '/api/hospital/images', hospital.uploadImage)
route('GET', '/api/hospital/image', hospital.getImage)
route('DELETE', '/api/hospital/image', hospital.deleteImage)
route('POST', '/api/hospital/admissions/:id/purge-images', hospital.purgeAdmissionImages)

// 吃药记录
route('GET', '/api/meds/overview', meds.overview)
route('POST', '/api/meds/items', meds.createItem)
route('PUT', '/api/meds/items/:id', meds.updateItem)
route('DELETE', '/api/meds/items/:id', meds.deleteItem)
route('POST', '/api/meds/checkin', meds.checkin)
route('DELETE', '/api/meds/logs/:id', meds.deleteLog)

// 拉了吗？（排便与排尿记录）
route('GET', '/api/bowel/overview', bowel.overview)
route('POST', '/api/bowel/logs', bowel.createLog)
route('PUT', '/api/bowel/logs/:id', bowel.updateLog)
route('DELETE', '/api/bowel/logs/:id', bowel.deleteLog)
route('POST', '/api/bowel/images', bowel.uploadImage)
route('GET', '/api/bowel/image', bowel.getImage)
route('DELETE', '/api/bowel/image', bowel.deleteImage)

// 随心记（参考 Memos）
route('GET', '/api/memos', memos.listMemos)
route('GET', '/api/memos/explore', memos.exploreMemos)
route('POST', '/api/memos', memos.createMemo)
route('POST', '/api/memos/images', memos.uploadImage)
route('GET', '/api/memos/image', memos.getImage)
route('DELETE', '/api/memos/image', memos.deleteImage)
route('PUT', '/api/memos/:id', memos.updateMemo)
route('DELETE', '/api/memos/:id', memos.deleteMemo)
route('GET', '/api/memos/:id/share', memos.getShare)
route('POST', '/api/memos/:id/share', memos.shareMemo)
route('DELETE', '/api/memos/:id/share', memos.unshareMemo)
route('GET', '/api/shared/memos/:code', memos.getSharedMemo)

route('GET', '/api/ip', network.myIp)
route('GET', '/api/dns', dns.lookup)

route('GET', '/api/files', files.listFiles)
route('POST', '/api/files', files.uploadFile)
route('GET', '/api/files/:code', files.getFileInfo)
route('GET', '/api/files/:code/download', files.downloadFile)
route('DELETE', '/api/files/:code', files.deleteFile)

route('GET', '/api/images', images.listImages)
route('POST', '/api/images', images.uploadImage)
route('PUT', '/api/images/:code', images.updateImage)
route('DELETE', '/api/images/:code', images.deleteImage)

// 轻网盘
route('GET', '/api/drive/nodes', drive.listNodes)
route('POST', '/api/drive/folders', drive.createFolder)
route('PUT', '/api/drive/nodes/:id/rename', drive.renameNode)
route('POST', '/api/drive/nodes/move', drive.moveNodes)
route('POST', '/api/drive/nodes/copy', drive.copyNodes)
route('POST', '/api/drive/nodes/trash', drive.trashNodes)
route('POST', '/api/drive/nodes/restore', drive.restoreNodes)
route('POST', '/api/drive/nodes/purge', drive.purgeNodes)
route('DELETE', '/api/drive/trash', drive.emptyTrash)
route('POST', '/api/drive/upload/instant', drive.instantUpload)
route('POST', '/api/drive/upload', drive.uploadFile)
route('POST', '/api/drive/multipart/init', drive.multipartInit)
route('PUT', '/api/drive/multipart/part', drive.multipartPart)
route('POST', '/api/drive/multipart/complete', drive.multipartComplete)
route('DELETE', '/api/drive/multipart/abort', drive.multipartAbort)
route('GET', '/api/drive/nodes/:id/link', drive.getDownloadLink)
route('GET', '/api/drive/nodes/:id/text', drive.previewText)
route('POST', '/api/drive/nodes/:id/migrate', drive.migrateNodeStorage)
route('GET', '/api/drive/nodes/:id/hf-versions', listHfFileVersions)
route('POST', '/api/drive/nodes/:id/hf-restore', restoreHfFileVersion)
route('POST', '/api/drive/nodes/:id/space-task', dispatchSpaceTask)

route('GET', '/api/movie/sources', movie.listMovieSources)
route('POST', '/api/movie/sources/import', movie.importMovieSources)
route('PUT', '/api/movie/sources/:id', movie.toggleMovieSource)
route('DELETE', '/api/movie/sources/:id', movie.deleteMovieSource)
route('GET', '/api/movie/proxy', movie.movieProxy)
route('GET', '/api/movie/live', movie.parseLiveChannels)
route('GET', '/api/movie/pool', movie.listMoviePool)
route('POST', '/api/movie/pool/sync', movie.syncMoviePoolEndpoint)
route('GET', '/api/movie/history', movie.listMovieHistory)
route('POST', '/api/movie/history', movie.saveMovieHistory)
route('POST', '/api/movie/save-to-drive', movie.saveMovieToDrive)

route('GET', '/api/music/sources', music.listMusicSources)
route('POST', '/api/music/sources/import', music.importMusicSource)
route('PUT', '/api/music/sources/:id', music.toggleMusicSource)
route('DELETE', '/api/music/sources/:id', music.deleteMusicSource)
route('POST', '/api/music/proxy', music.musicProxy)
route('GET', '/api/music/stream', music.musicStream)
route('GET', '/api/music/pool', music.listMusicPool)
route('POST', '/api/music/pool/sync', music.syncMusicPoolEndpoint)
route('GET', '/api/music/playlists', music.listMusicPlaylists)
route('POST', '/api/music/playlists/import', music.importMusicPlaylists)
route('POST', '/api/music/playlists/add-song', music.addSongToPlaylist)
route('DELETE', '/api/music/playlists/:id', music.deleteMusicPlaylist)
route('GET', '/api/music/search', music.searchMusic)
route('GET', '/api/music/ranks', music.getMusicRanks)
route('GET', '/api/music/lyric', music.getMusicLyric)
route('POST', '/api/music/save-to-drive', music.saveMusicToDrive)
route('GET', '/api/drive/raw/:id', drive.downloadRaw)
route('HEAD', '/api/drive/raw/:id', drive.downloadRaw)
route('GET', '/api/drive/shares', drive.listShares)
route('POST', '/api/drive/shares/batch', drive.createBatchShare)
route('POST', '/api/drive/nodes/:id/share', drive.createShare)
route('DELETE', '/api/drive/shares/:id', drive.deleteShare)
route('GET', '/api/drive/webdav', drive.listWebdavTokens)
route('POST', '/api/drive/webdav', drive.createWebdavToken)
route('PUT', '/api/drive/webdav/:id', drive.updateWebdavToken)
route('DELETE', '/api/drive/webdav/:id', drive.deleteWebdavToken)
route('GET', '/api/shared/drive/:code', drive.getSharedDrive)
route('GET', '/api/shared/drive/:code/download', drive.downloadSharedFile)
route('HEAD', '/api/shared/drive/:code/download', drive.downloadSharedFile)

route('GET', '/api/rates', rates.getRates)
route('GET', '/api/whois', whois.whois)

route('GET', '/api/pastes', paste.listPastes)
route('POST', '/api/pastes', paste.createPaste)
route('GET', '/api/pastes/:code', paste.getPaste)
route('DELETE', '/api/pastes/:code', paste.deletePaste)

async function handleApi(req: Request, env: Env, pathname: string) {
  let pathMatched = false
  for (const r of routes) {
    const m = pathname.match(r.pattern)
    if (!m)
      continue
    pathMatched = true
    if (r.method !== req.method)
      continue
    try {
      const params = Object.fromEntries(r.keys.map((k, i) => [k, decodeURIComponent(m[i + 1])]))
      const result = await r.handler(req, env, params)
      // 文件下载等接口直接返回 Response
      return result instanceof Response ? result : ok(result)
    }
    catch (e) {
      if (e instanceof ApiError)
        return fail(e.status, e.message)
      // 路径里的 % 编码不合法
      if (e instanceof URIError)
        return fail(400, '请求路径不正确')
      console.error(e)
      return fail(500, '服务器内部错误')
    }
  }
  return pathMatched ? fail(405, '请求方法不支持') : fail(404, '接口不存在')
}

/** 定时任务：派发到点的提醒；清理过期文件（含 R2 对象）、快传、便签历史版本、通知、限流计数、缓存与会话 */
async function cleanup(env: Env) {
  const t = now()
  const removedFiles = await files.cleanupExpiredFiles(env)
  const removedImages = await images.cleanupExpiredImages(env)
  const removedDrive = await drive.cleanupDrive(env)
  await notes.cleanupNoteVersions(env)
  await todo.cleanupTodos(env)
  await subscription.advanceDueAutoRenewals(env)
  const reminded = await notify.dispatchReminders(env)
  await notify.cleanupNotifications(env)
  await webshell.cleanupWebshell(env)
  await runR2ColdMigration(env, false).catch(e => console.error('冷迁移异常:', e))
  await runD1Backup(env, false).catch(e => console.error('D1 备份异常:', e))
  await movie.syncAndProbeMoviePool(env, false).catch(e => console.error('影视源测活异常:', e))
  await music.syncAndProbeMusicPool(env, false).catch(e => console.error('音源测活异常:', e))
  await env.DB.batch([
    env.DB.prepare('DELETE FROM pastes WHERE expires_at > 0 AND expires_at <= ?').bind(t),
    env.DB.prepare('DELETE FROM rate_limits WHERE reset_at <= ?').bind(t),
    // 缓存过期后仍保留一天，供上游故障时兜底
    env.DB.prepare('DELETE FROM cache WHERE expires_at <= ?').bind(t - 86400),
    env.DB.prepare('DELETE FROM sessions WHERE expires_at <= ?').bind(t),
  ])
  if (removedFiles || removedImages || removedDrive)
    console.log(`定时清理：删除过期文件 ${removedFiles} 个、过期图片 ${removedImages} 张、网盘回收站 ${removedDrive} 项`)
  if (reminded)
    console.log(`提醒：发出 ${reminded} 条`)
}

export default {
  async scheduled(_event, env, ctx) {
    ctx.waitUntil(cleanup(env))
  },

  async fetch(req, env, ctx) {
    const url = new URL(req.url)
    const { pathname } = url
    // WebDAV 端点自带 Basic Auth 凭证校验，支持跨域名直接挂载
    if (pathname === '/dav' || pathname.startsWith('/dav/'))
      return handleWebdav(req, env)
    const siteCfg = await site.getSiteConfig(env)
    if (site.isShareHostRequest(url, siteCfg) && !site.isAllowedOnShareHost(req.method, pathname))
      return fail(403, '外链域名仅限公开分享访问，请使用管理域名')
    // 独立工具 PWA 入口与 manifest：/t/:id/、/t/:id/manifest.webmanifest
    const toolManifest = pathname.match(/^\/t\/([a-z0-9-]+)\/manifest\.webmanifest$/i)
    if (toolManifest && (req.method === 'GET' || req.method === 'HEAD')) {
      const mfRes = await env.ASSETS.fetch(req)
      if (!mfRes.ok)
        return mfRes
      return new Response(mfRes.body, {
        headers: {
          'content-type': 'application/manifest+json; charset=utf-8',
          'cache-control': 'public, max-age=3600',
        },
      })
    }
    const toolEntry = pathname.match(/^\/t\/([a-z0-9-]+)(\/)?$/i)
    if (toolEntry && (req.method === 'GET' || req.method === 'HEAD')) {
      const id = toolEntry[1]
      // 强制规范末尾斜杠，保证 location.pathname 与 manifest scope/start_url 一致
      if (!toolEntry[2])
        return Response.redirect(`${url.origin}/t/${id}/${url.search}`, 301)
      const [htmlRes, mfRes] = await Promise.all([
        env.ASSETS.fetch(new Request(`${url.origin}/`)),
        env.ASSETS.fetch(new Request(`${url.origin}/t/${id}/manifest.webmanifest`)),
      ])
      if (htmlRes.ok && mfRes.ok) {
        const mf = await mfRes.json().catch(() => null) as { short_name?: string, theme_color?: string } | null
        const toolName = (mf?.short_name || id).replace(/[<>&"]/g, '')
        const themeColor = mf?.theme_color && /^#[0-9a-f]{3,8}$/i.test(mf.theme_color) ? mf.theme_color : '#4f6ef7'
        let html = await htmlRes.text()
        html = html.replace(/<link[^>]+rel=["']icon["'][^>]*>/i, `<link rel="icon" href="/t/${id}/icon.svg" type="image/svg+xml" />`)
        html = html.replace(/<link[^>]+rel=["']manifest["'][^>]*>/i, `<link rel="manifest" href="/t/${id}/manifest.webmanifest" crossorigin="use-credentials">`)
        html = html.replace(/<link[^>]+rel=["']apple-touch-icon["'][^>]*>/i, `<link rel="apple-touch-icon" href="/t/${id}/icon-192.png">`)
        html = html.replace(/<title>[^<]*<\/title>/i, `<title>${toolName}</title>`)
        if (/<meta[^>]+name=["']apple-mobile-web-app-title["'][^>]*>/i.test(html))
          html = html.replace(/<meta[^>]+name=["']apple-mobile-web-app-title["'][^>]*>/i, `<meta name="apple-mobile-web-app-title" content="${toolName}">`)
        else
          html = html.replace('</head>', `<meta name="apple-mobile-web-app-title" content="${toolName}"></head>`)
        if (/<meta[^>]+name=["']theme-color["'][^>]*>/i.test(html))
          html = html.replace(/<meta[^>]+name=["']theme-color["'][^>]*>/i, `<meta name="theme-color" content="${themeColor}">`)
        else
          html = html.replace('</head>', `<meta name="theme-color" content="${themeColor}"></head>`)
        return new Response(html, {
          headers: {
            'content-type': 'text/html; charset=utf-8',
            'cache-control': 'no-cache',
          },
        })
      }
      return Response.redirect(`${url.origin}/#/pages-tools/${id}/index`, 302)
    }
    if (pathname === '/api' || pathname.startsWith('/api/'))
      return handleApi(req, env, pathname)
    // 轻网盘分享短链：/d/<code> 跳转到分享页
    const driveShare = pathname.match(/^\/d\/([^/]+)\/?$/)
    if (driveShare && (req.method === 'GET' || req.method === 'HEAD')) {
      const code = encodeURIComponent(decodeURIComponent(driveShare[1]))
      return Response.redirect(`${url.origin}/#/pages-tools/drive/share?code=${code}`, 302)
    }
    // 短链跳转：/s/<code>，允许末尾带一个斜杠
    const short = pathname.match(/^\/s\/([^/]+)\/?$/)
    if (short && (req.method === 'GET' || req.method === 'HEAD')) {
      try {
        return await shortlink.redirect(req, env, ctx, decodeURIComponent(short[1]))
      }
      catch (e) {
        console.error(e)
        return new Response('服务暂时不可用', { status: 500 })
      }
    }
    // 文本快传纯文本页面：/r/<取件码或链接码>
    const raw = pathname.match(/^\/r\/([^/]+)\/?$/)
    if (raw && (req.method === 'GET' || req.method === 'HEAD')) {
      try {
        return await paste.rawPaste(req, env, decodeURIComponent(raw[1]))
      }
      catch (e) {
        console.error(e)
        return new Response('服务暂时不可用', { status: 500 })
      }
    }
    // 图床公开外链：/i/<code> 或 /i/<code>.<ext>
    const img = pathname.match(/^\/i\/([^/]+)$/)
    if (img && (req.method === 'GET' || req.method === 'HEAD')) {
      try {
        return await images.serveImage(req, env, ctx, decodeURIComponent(img[1]))
      }
      catch (e) {
        console.error(e)
        return new Response('服务暂时不可用', { status: 500 })
      }
    }
    if (site.isShareHostRequest(url, siteCfg) && (pathname === '/' || pathname === '/index.html'))
      return site.serveShareHtml(req, env)
    return env.ASSETS.fetch(req)
  },
} satisfies ExportedHandler<Env>
