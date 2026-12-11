import type { Env, SessionUser } from '../lib'
import type { StorageConfig, StorageObjectRef, StorageProbeResult, StorageProviderId, StorageReadResult, StorageRoutingMode } from './types'
import { ApiError } from '../lib'
import { getStorageConfig } from './config'
import { hfDelete, hfGet, hfPut, probeHf } from './hf'
import { r2Delete, r2Get, r2Put } from './r2'
import { probeTg, tgDelete, tgGet, tgPut } from './tg'

export function isProviderAvailable(env: Env, cfg: StorageConfig, id: StorageProviderId): boolean {
  if (id === 'r2')
    return Boolean(env.FILES)
  if (id === 'hf')
    return Boolean(cfg.hfEnabled && cfg.hfToken && cfg.hfRepo)
  if (id === 'tg')
    return Boolean(cfg.tgEnabled && cfg.tgBotToken && cfg.tgChatId)
  return false
}

export async function assertAnyStorageAvailable(env: Env) {
  const cfg = await getStorageConfig(env)
  if (!isProviderAvailable(env, cfg, 'r2') && !isProviderAvailable(env, cfg, 'hf') && !isProviderAvailable(env, cfg, 'tg'))
    throw new ApiError(503, '服务器尚未配置任何可用存储（R2 / Hugging Face / Telegram），请联系管理员在「站点设置」中配置')
  return cfg
}

export function pickProviderFromConfig(
  env: Env,
  cfg: StorageConfig,
  size: number,
  preferred?: string | null,
  modeOverride?: StorageRoutingMode,
): StorageProviderId {
  if (preferred === 'r2' || preferred === 'hf' || preferred === 'tg') {
    if (!isProviderAvailable(env, cfg, preferred))
      throw new ApiError(400, `所选存储后端（${preferred.toUpperCase()}）当前未配置或未启用`)
    return preferred
  }

  const MAX_HF_WORKER_BYTES = 35 * 1024 * 1024
  const mode = modeOverride || cfg.routingMode
  const order: StorageProviderId[] = []
  if (mode === 'auto') {
    if (cfg.autoTgThresholdBytes > 0 && size >= cfg.autoTgThresholdBytes && isProviderAvailable(env, cfg, 'tg'))
      order.push('tg')
    if (size <= MAX_HF_WORKER_BYTES && size >= cfg.autoThresholdBytes && isProviderAvailable(env, cfg, 'hf'))
      order.push('hf')
    if (size <= MAX_HF_WORKER_BYTES)
      order.push('r2', 'hf', 'tg')
    else
      order.push('tg', 'r2')
  }
  else if (mode === 'hf') {
    order.push('hf', 'r2', 'tg')
  }
  else if (mode === 'tg') {
    order.push('tg', 'hf', 'r2')
  }
  else {
    order.push('r2', 'hf', 'tg')
  }

  for (const id of order) {
    if (isProviderAvailable(env, cfg, id))
      return id
  }
  throw new ApiError(503, '服务器尚未配置任何可用存储后端，请联系管理员')
}

export async function resolveTargetProvider(env: Env, size: number, preferred?: string | null): Promise<{ provider: StorageProviderId, cfg: StorageConfig }> {
  const cfg = await assertAnyStorageAvailable(env)
  return { provider: pickProviderFromConfig(env, cfg, size, preferred), cfg }
}

/** 根据用户角色选择默认存储后端：非管理员默认走 userRoutingMode（默认为 tg） */
export async function resolveTargetProviderForUser(
  env: Env,
  user: Pick<SessionUser, 'role'>,
  size: number,
  preferred?: string | null,
): Promise<{ provider: StorageProviderId, cfg: StorageConfig }> {
  const cfg = await assertAnyStorageAvailable(env)
  const mode = user.role === 'admin' ? cfg.routingMode : cfg.userRoutingMode
  return { provider: pickProviderFromConfig(env, cfg, size, preferred, mode), cfg }
}

export async function storagePut(
  env: Env,
  provider: StorageProviderId,
  key: string,
  body: ReadableStream<Uint8Array> | ArrayBuffer | Uint8Array | Blob,
  opts: { mime: string, fileName?: string },
): Promise<StorageObjectRef> {
  if (provider === 'r2')
    return r2Put(env, key, body, opts)
  const cfg = await getStorageConfig(env)
  if (provider === 'hf')
    return hfPut(cfg, key, body, opts)
  return tgPut(env, cfg, key, body, opts)
}

export async function storageGet(
  env: Env,
  ref: StorageObjectRef,
  range?: { offset: number, length: number },
): Promise<StorageReadResult | null> {
  if (ref.provider === 'r2')
    return r2Get(env, ref.key, range)
  const cfg = await getStorageConfig(env)
  if (ref.provider === 'hf')
    return hfGet(cfg, ref, range)
  return tgGet(env, cfg, ref.key, range)
}

export async function storageDelete(env: Env, refs: StorageObjectRef[]) {
  if (!refs.length)
    return
  const r2Keys: string[] = []
  const hfRefs: StorageObjectRef[] = []
  const tgKeys: string[] = []

  for (const r of refs) {
    if (!r.key)
      continue
    if (r.provider === 'hf')
      hfRefs.push(r)
    else if (r.provider === 'tg')
      tgKeys.push(r.key)
    else
      r2Keys.push(r.key)
  }

  const cfg = (hfRefs.length || tgKeys.length) ? await getStorageConfig(env) : null
  await Promise.all([
    r2Keys.length ? r2Delete(env, r2Keys) : Promise.resolve(),
    hfRefs.length && cfg ? hfDelete(cfg, hfRefs) : Promise.resolve(),
    tgKeys.length && cfg ? tgDelete(env, cfg, tgKeys) : Promise.resolve(),
  ])
}

export async function probeStorageProvider(
  env: Env,
  provider: StorageProviderId,
  overrides?: { hfRepo?: string, hfToken?: string, tgBotToken?: string, tgChatId?: string },
): Promise<StorageProbeResult> {
  if (provider === 'r2') {
    if (!env.FILES)
      return { ok: false, provider: 'r2', message: '当前 Worker 未绑定 R2 存储桶（env.FILES）' }
    try {
      await env.FILES.head('__probe_nonexistent__')
      return { ok: true, provider: 'r2', message: 'Cloudflare R2 存储桶（env.FILES）运行正常（10 GB 免费额度）' }
    }
    catch (e) {
      return { ok: false, provider: 'r2', message: `R2 探测失败：${e instanceof Error ? e.message : String(e)}` }
    }
  }

  const cfg = await getStorageConfig(env)
  if (provider === 'hf')
    return probeHf(overrides?.hfRepo ?? cfg.hfRepo, overrides?.hfToken?.trim() || cfg.hfToken)

  return probeTg(overrides?.tgBotToken?.trim() || cfg.tgBotToken, overrides?.tgChatId ?? cfg.tgChatId)
}
