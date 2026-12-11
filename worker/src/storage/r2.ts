import type { Env } from '../lib'
import type { StorageObjectRef, StorageReadResult } from './types'
import { ApiError } from '../lib'

export function requireR2(env: Env) {
  if (!env.FILES)
    throw new ApiError(503, '服务器尚未开通 R2 存储')
  return env.FILES
}

export async function r2Put(
  env: Env,
  key: string,
  body: ReadableStream<Uint8Array> | ArrayBuffer | Uint8Array | Blob,
  opts: { mime: string },
): Promise<StorageObjectRef> {
  const r2 = requireR2(env)
  await r2.put(key, body as any, { httpMetadata: { contentType: opts.mime } })
  return { provider: 'r2', key }
}

export async function r2Get(
  env: Env,
  key: string,
  range?: { offset: number, length: number },
): Promise<StorageReadResult | null> {
  const r2 = requireR2(env)
  const obj = range
    ? await r2.get(key, { range: { offset: range.offset, length: range.length } })
    : await r2.get(key)
  if (!obj)
    return null
  return {
    body: obj.body as ReadableStream<Uint8Array> | null,
    size: obj.size,
    etag: obj.httpEtag,
  }
}

export async function r2Delete(env: Env, keys: string[]) {
  if (!env.FILES || !keys.length)
    return
  for (let i = 0; i < keys.length; i += 1000)
    await env.FILES.delete(keys.slice(i, i + 1000))
}
