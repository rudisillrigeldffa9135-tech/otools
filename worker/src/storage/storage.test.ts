import type { Env } from '../lib'
import type { StorageChunkRecord, StorageConfig } from './types'
import { describe, expect, it } from 'vitest'
import { maskSecret, normalizeHfRepo, normalizeTgChatId } from './config'
import { parseHfRepo } from './hf'
import { pickProviderFromConfig } from './router'
import { selectChunksForRange } from './tg'

const baseCfg: StorageConfig = {
  routingMode: 'auto',
  autoThresholdBytes: 20 * 1024 * 1024,
  autoTgThresholdBytes: 100 * 1024 * 1024,
  userRoutingMode: 'tg',
  driveQuotaBytes: 50 * 1024 * 1024 * 1024,
  filesQuotaBytes: 5 * 1024 * 1024 * 1024,
  filesMaxCount: 200,
  imagesQuotaBytes: 5 * 1024 * 1024 * 1024,
  imagesMaxCount: 2000,
  hfEnabled: true,
  hfRepo: 'datasets/alice/otools-drive',
  hfToken: 'hf_test_token_123456',
  tgEnabled: true,
  tgBotToken: '123456:ABC-DEF',
  tgChatId: '-1001234567890',
  tgChunkSize: 18 * 1024 * 1024,
  backupEnabled: false,
  backupIntervalHours: 24,
  tgNotifyEnabled: false,
  tgWebhookEnabled: false,
  tgWebhookSecret: '',
  tgOwnerUserId: 1,
  tgAllowedUserIds: '',
  r2ColdMigrateThresholdPct: 0,
  r2ColdMigrateDays: 30,
  r2ColdMigrateTarget: 'hf',
  hfAiEnabled: false,
  hfAiModel: 'Qwen/Qwen2.5-7B-Instruct',
  hfSpaceUrl: '',
  hfSpaceSecret: '',
}

describe('multi-storage helpers', () => {
  it('normalizes and parses Hugging Face repo paths', () => {
    expect(normalizeHfRepo('alice/otools')).toBe('datasets/alice/otools')
    expect(normalizeHfRepo('https://huggingface.co/datasets/alice/otools/')).toBe('datasets/alice/otools')
    expect(normalizeHfRepo('buckets/alice/my-bucket')).toBe('buckets/alice/my-bucket')
    expect(parseHfRepo('datasets/alice/otools')).toEqual({
      kind: 'datasets',
      owner: 'alice',
      name: 'otools',
      fullId: 'alice/otools',
    })
  })

  it('validates Telegram Chat ID and masks secrets', () => {
    expect(normalizeTgChatId('-1001987654321')).toBe('-1001987654321')
    expect(normalizeTgChatId('@my_channel')).toBe('@my_channel')
    expect(maskSecret('hf_abcdefghijklmnop')).toBe('hf_a****mnop')
    expect(maskSecret('short')).toBe('****')
  })

  it('routes files by size in auto mode and respects explicit preference', () => {
    const envWithR2 = { FILES: {} } as unknown as Env
    const envWithoutR2 = {} as unknown as Env

    expect(pickProviderFromConfig(envWithR2, baseCfg, 5 * 1024 * 1024)).toBe('r2')
    expect(pickProviderFromConfig(envWithR2, baseCfg, 30 * 1024 * 1024)).toBe('hf')
    expect(pickProviderFromConfig(envWithR2, baseCfg, 150 * 1024 * 1024)).toBe('tg')
    expect(pickProviderFromConfig(envWithR2, baseCfg, 5 * 1024 * 1024, 'hf')).toBe('hf')
    expect(pickProviderFromConfig(envWithoutR2, baseCfg, 5 * 1024 * 1024)).toBe('hf')
    // 非管理员默认走 userRoutingMode（tg）
    expect(pickProviderFromConfig(envWithR2, baseCfg, 5 * 1024 * 1024, null, baseCfg.userRoutingMode)).toBe('tg')
    // 若 tg 未启用，自动降级到可用后端
    expect(pickProviderFromConfig(envWithR2, { ...baseCfg, tgEnabled: false }, 5 * 1024 * 1024, null, 'tg')).toBe('hf')
  })

  it('selects exact Telegram chunks and byte slices for HTTP Range requests', () => {
    const chunks: StorageChunkRecord[] = [
      { object_key: 'k', chunk_index: 0, chunk_size: 100, offset_start: 0, offset_end: 99, remote_id: 'f0', message_id: 1, created_at: 1 },
      { object_key: 'k', chunk_index: 1, chunk_size: 100, offset_start: 100, offset_end: 199, remote_id: 'f1', message_id: 2, created_at: 1 },
      { object_key: 'k', chunk_index: 2, chunk_size: 50, offset_start: 200, offset_end: 249, remote_id: 'f2', message_id: 3, created_at: 1 },
    ]
    const hit = selectChunksForRange(chunks, { offset: 80, length: 60 }) // bytes 80..139
    expect(hit).toHaveLength(2)
    expect(hit[0]).toMatchObject({ chunk: { remote_id: 'f0' }, sliceStart: 80, sliceEnd: 100 })
    expect(hit[1]).toMatchObject({ chunk: { remote_id: 'f1' }, sliceStart: 0, sliceEnd: 40 })
  })
})
