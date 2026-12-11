<script lang="ts" setup>
import type { IStorageOverview, IStorageProbeResult, StorageProviderId, StorageRoutingMode } from '@/api/site'
import { getAdminStorage, probeAdminStorage, registerAdminTgWebhook, triggerAdminBackup, triggerAdminColdMigrate, updateAdminStorage } from '@/api/site'
import { getEnvBaseUrl } from '@/utils'
import { toast } from '@/utils/common'

defineProps<{
  section: 'storage' | 'automation' | 'guide'
}>()

const loading = ref(false)
const saving = ref(false)
const backingUp = ref(false)
const migrating = ref(false)
const registeringWebhook = ref(false)
const overview = ref<IStorageOverview | null>(null)
const guideTab = ref<'hf' | 'tg' | 'space'>('hf')
const probing = reactive<Record<StorageProviderId, boolean>>({ r2: false, hf: false, tg: false })
const probeResults = reactive<Record<StorageProviderId, IStorageProbeResult | null>>({ r2: null, hf: null, tg: null })

const form = reactive({
  routingMode: 'r2' as StorageRoutingMode,
  userRoutingMode: 'tg' as StorageRoutingMode,
  driveQuotaGb: '50',
  filesQuotaGb: '5',
  filesMaxCount: '200',
  imagesQuotaGb: '5',
  imagesMaxCount: '2000',
  autoThresholdMb: '20',
  autoTgThresholdMb: '0',
  hfEnabled: false,
  hfRepo: '',
  hfToken: '',
  clearHfToken: false,
  tgEnabled: false,
  tgChatId: '',
  tgBotToken: '',
  clearTgBotToken: false,
  tgChunkMb: '18',
  backupEnabled: false,
  backupIntervalHours: '24',
  tgNotifyEnabled: false,
  tgWebhookEnabled: false,
  tgOwnerUserId: '1',
  tgAllowedUserIds: '',
  r2ColdMigrateThresholdPct: '0',
  r2ColdMigrateDays: '30',
  r2ColdMigrateTarget: 'hf' as 'hf' | 'tg',
  hfAiEnabled: false,
  hfAiModel: 'Qwen/Qwen2.5-7B-Instruct',
  hfSpaceUrl: '',
  hfSpaceSecret: '',
})

const ROUTING_OPTIONS: Array<{ value: StorageRoutingMode, label: string, desc: string }> = [
  { value: 'r2', label: 'R2 优先', desc: '默认写入 Cloudflare R2（10 GB 免费高速）' },
  { value: 'hf', label: 'HF 优先', desc: '≤50 MB 优先写入 Hugging Face（100 GB）' },
  { value: 'tg', label: 'TG 优先', desc: '全量分片写入 Telegram 私有频道（无限）' },
  { value: 'auto', label: '智能分流', desc: '小文件进 R2，中大文件自动转 HF / TG' },
]

function formatBytes(bytes: number) {
  if (!bytes || bytes <= 0)
    return '0 B'
  const units = ['B', 'KB', 'MB', 'GB', 'TB']
  let i = 0
  let v = bytes
  while (v >= 1024 && i < units.length - 1) {
    v /= 1024
    i++
  }
  return `${v >= 10 || i === 0 ? v.toFixed(0) : v.toFixed(2)} ${units[i]}`
}

function percentOf(used: number, limit: number) {
  if (!limit || limit <= 0)
    return 0
  return Math.min(100, Math.round((used / limit) * 1000) / 10)
}

function applyOverview(data: IStorageOverview) {
  overview.value = data
  const c = data.config
  form.routingMode = c.routingMode
  form.userRoutingMode = c.userRoutingMode || 'tg'
  form.driveQuotaGb = String(c.driveQuotaBytes > 0 ? Math.round((c.driveQuotaBytes / 1024 / 1024 / 1024) * 100) / 100 : 0)
  form.filesQuotaGb = String(c.filesQuotaBytes > 0 ? Math.round((c.filesQuotaBytes / 1024 / 1024 / 1024) * 100) / 100 : 0)
  form.filesMaxCount = String(c.filesMaxCount ?? 200)
  form.imagesQuotaGb = String(c.imagesQuotaBytes > 0 ? Math.round((c.imagesQuotaBytes / 1024 / 1024 / 1024) * 100) / 100 : 0)
  form.imagesMaxCount = String(c.imagesMaxCount ?? 2000)
  form.autoThresholdMb = String(Math.max(1, Math.round(c.autoThresholdBytes / 1024 / 1024)))
  form.autoTgThresholdMb = String(Math.max(0, Math.round(c.autoTgThresholdBytes / 1024 / 1024)))
  form.hfEnabled = c.hfEnabled
  form.hfRepo = c.hfRepo
  form.hfToken = ''
  form.clearHfToken = false
  form.tgEnabled = c.tgEnabled
  form.tgChatId = c.tgChatId
  form.tgBotToken = ''
  form.clearTgBotToken = false
  form.tgChunkMb = String(Math.max(1, Math.min(19, Math.round(c.tgChunkSize / 1024 / 1024))))
  form.backupEnabled = c.backupEnabled
  form.backupIntervalHours = String(c.backupIntervalHours || 24)
  form.tgNotifyEnabled = c.tgNotifyEnabled
  form.tgWebhookEnabled = c.tgWebhookEnabled
  form.tgOwnerUserId = String(c.tgOwnerUserId || 1)
  form.tgAllowedUserIds = c.tgAllowedUserIds || ''
  form.r2ColdMigrateThresholdPct = String(c.r2ColdMigrateThresholdPct || 0)
  form.r2ColdMigrateDays = String(c.r2ColdMigrateDays || 30)
  form.r2ColdMigrateTarget = c.r2ColdMigrateTarget || 'hf'
  form.hfAiEnabled = c.hfAiEnabled
  form.hfAiModel = c.hfAiModel || 'Qwen/Qwen2.5-7B-Instruct'
  form.hfSpaceUrl = c.hfSpaceUrl || ''
  form.hfSpaceSecret = ''
}

async function load() {
  loading.value = true
  try {
    applyOverview(await getAdminStorage())
  }
  finally {
    loading.value = false
  }
}

onMounted(load)

async function probe(provider: StorageProviderId) {
  probing[provider] = true
  probeResults[provider] = null
  try {
    probeResults[provider] = await probeAdminStorage({
      provider,
      hfRepo: form.hfRepo.trim(),
      hfToken: form.hfToken.trim() || undefined,
      tgBotToken: form.tgBotToken.trim() || undefined,
      tgChatId: form.tgChatId.trim(),
    })
  }
  catch (e: any) {
    probeResults[provider] = { ok: false, provider, message: e?.message || '检测失败' }
  }
  finally {
    probing[provider] = false
  }
}

async function save() {
  saving.value = true
  try {
    const autoMb = Math.max(1, Number(form.autoThresholdMb) || 20)
    const autoTgMb = Math.max(0, Number(form.autoTgThresholdMb) || 0)
    const chunkMb = Math.max(1, Math.min(19, Number(form.tgChunkMb) || 18))
    const res = await updateAdminStorage({
      routingMode: form.routingMode,
      userRoutingMode: form.userRoutingMode,
      driveQuotaBytes: Math.max(0, Math.round((Number(form.driveQuotaGb) || 0) * 1024 * 1024 * 1024)),
      filesQuotaBytes: Math.max(0, Math.round((Number(form.filesQuotaGb) || 0) * 1024 * 1024 * 1024)),
      filesMaxCount: Math.max(0, Math.floor(Number(form.filesMaxCount) || 0)),
      imagesQuotaBytes: Math.max(0, Math.round((Number(form.imagesQuotaGb) || 0) * 1024 * 1024 * 1024)),
      imagesMaxCount: Math.max(0, Math.floor(Number(form.imagesMaxCount) || 0)),
      autoThresholdBytes: autoMb * 1024 * 1024,
      autoTgThresholdBytes: autoTgMb * 1024 * 1024,
      hfEnabled: form.hfEnabled,
      hfRepo: form.hfRepo.trim(),
      hfToken: form.hfToken.trim() || undefined,
      clearHfToken: form.clearHfToken,
      tgEnabled: form.tgEnabled,
      tgBotToken: form.tgBotToken.trim() || undefined,
      clearTgBotToken: form.clearTgBotToken,
      tgChatId: form.tgChatId.trim(),
      tgChunkSize: chunkMb * 1024 * 1024,
      backupEnabled: form.backupEnabled,
      backupIntervalHours: Math.max(1, Number(form.backupIntervalHours) || 24),
      tgNotifyEnabled: form.tgNotifyEnabled,
      tgWebhookEnabled: form.tgWebhookEnabled,
      tgOwnerUserId: Math.max(1, Number(form.tgOwnerUserId) || 1),
      tgAllowedUserIds: form.tgAllowedUserIds.trim(),
      r2ColdMigrateThresholdPct: Math.max(0, Math.min(99, Number(form.r2ColdMigrateThresholdPct) || 0)),
      r2ColdMigrateDays: Math.max(1, Number(form.r2ColdMigrateDays) || 30),
      r2ColdMigrateTarget: form.r2ColdMigrateTarget,
      hfAiEnabled: form.hfAiEnabled,
      hfAiModel: form.hfAiModel.trim() || 'Qwen/Qwen2.5-7B-Instruct',
      hfSpaceUrl: form.hfSpaceUrl.trim(),
      hfSpaceSecret: form.hfSpaceSecret.trim() || undefined,
    })
    applyOverview(res)
    toast('多存储配置已保存', 'success')
  }
  catch {
    // 错误已由 http 层提示
  }
  finally {
    saving.value = false
  }
}

async function runBackupNow() {
  backingUp.value = true
  try {
    const status = await triggerAdminBackup()
    if (overview.value)
      overview.value.backupStatus = status
    toast(status.lastMessage, status.lastStatus === 'ok' ? 'success' : 'none')
  }
  finally {
    backingUp.value = false
  }
}

function downloadBackupFile() {
  const url = `${getEnvBaseUrl()}/admin/storage/backup/download`
  // #ifdef H5
  window.open(url, '_blank')
  // #endif
}

async function runColdMigrateNow() {
  migrating.value = true
  try {
    const res = await triggerAdminColdMigrate()
    toast(res.reason, res.migratedCount > 0 ? 'success' : 'none')
    await load()
  }
  finally {
    migrating.value = false
  }
}

async function bindTgWebhook() {
  registeringWebhook.value = true
  try {
    const res = await registerAdminTgWebhook()
    const extra = res.lastErrorMessage ? `（TG 投递异常：${res.lastErrorMessage}）` : `（命令菜单已同步，待处理消息 ${res.pendingUpdateCount ?? 0}）`
    toast(`Webhook 注册成功：${res.webhookUrl}${extra}`, res.lastErrorMessage ? 'none' : 'success')
  }
  finally {
    registeringWebhook.value = false
  }
}
</script>

<template>
  <view class="flex flex-col gap-3">
    <!-- 三端存储使用情况可视化看板 -->
    <ot-panel v-if="section === 'storage'" title="多存储引擎与容量看板">
      <template #extra>
        <text class="cursor-pointer text-xs text-blue-500" @click="load">
          {{ loading ? '刷新中...' : '刷新用量' }}
        </text>
      </template>

      <view v-if="overview" class="grid grid-cols-1 gap-3 md:grid-cols-3">
        <!-- Cloudflare R2 -->
        <view class="flex flex-col justify-between gap-2.5 border border-orange-200 rounded-xl bg-orange-50/50 p-3.5 dark:border-orange-900/60 dark:bg-orange-950/20">
          <view class="flex items-center justify-between gap-2">
            <view class="flex items-center gap-1.5 text-sm text-orange-700 font-600 dark:text-orange-300">
              <view class="i-carbon-object-storage" />
              <text>Cloudflare R2</text>
            </view>
            <wd-tag :type="overview.providers.r2.available ? 'success' : 'danger'" plain>
              {{ overview.providers.r2.available ? '已绑定' : '未开通' }}
            </wd-tag>
          </view>

          <view class="flex flex-col gap-1">
            <view class="flex items-baseline justify-between text-xs">
              <text class="text-main font-600">
                {{ formatBytes(overview.providers.r2.usedBytes) }}
              </text>
              <text class="text-muted">
                / 10 GB（{{ percentOf(overview.providers.r2.usedBytes, overview.providers.r2.limitBytes) }}%）
              </text>
            </view>
            <view class="h-2 w-full overflow-hidden rounded-full bg-orange-100 dark:bg-orange-950">
              <view
                class="h-full rounded-full bg-orange-500 transition-all"
                :style="{ width: `${percentOf(overview.providers.r2.usedBytes, overview.providers.r2.limitBytes)}%` }"
              />
            </view>
          </view>

          <view class="flex flex-col gap-0.5 text-[11px] text-muted">
            <text>网盘 {{ overview.providers.r2.breakdown.driveCount }} 个（{{ formatBytes(overview.providers.r2.breakdown.driveBytes) }}）</text>
            <text>快传 {{ overview.providers.r2.breakdown.filesCount }} 个（{{ formatBytes(overview.providers.r2.breakdown.filesBytes) }}）</text>
            <text>图床 {{ overview.providers.r2.breakdown.imagesCount }} 张（{{ formatBytes(overview.providers.r2.breakdown.imagesBytes) }}）</text>
          </view>

          <view class="flex items-center justify-between pt-1">
            <text class="text-[11px] text-orange-600 dark:text-orange-400">
              黄金热层 · 图床/快传主力
            </text>
            <wd-button size="small" plain :loading="probing.r2" @click="probe('r2')">
              检测
            </wd-button>
          </view>
          <text
            v-if="probeResults.r2"
            class="rounded-md px-2 py-1 text-[11px]"
            :class="probeResults.r2.ok ? 'bg-emerald-50 text-emerald-700 dark:bg-emerald-950/40 dark:text-emerald-300' : 'bg-red-50 text-red-600 dark:bg-red-950/40 dark:text-red-300'"
          >
            {{ probeResults.r2.message }}
          </text>
        </view>

        <!-- Hugging Face -->
        <view class="flex flex-col justify-between gap-2.5 border border-yellow-200 rounded-xl bg-yellow-50/50 p-3.5 dark:border-yellow-900/60 dark:bg-yellow-950/20">
          <view class="flex items-center justify-between gap-2">
            <view class="flex items-center gap-1.5 text-sm text-yellow-700 font-600 dark:text-yellow-300">
              <view class="i-carbon-data-base" />
              <text>Hugging Face</text>
            </view>
            <wd-tag :type="overview.providers.hf.available ? 'success' : 'warning'" plain>
              {{ overview.providers.hf.available ? '已启用' : '未启用' }}
            </wd-tag>
          </view>

          <view class="flex flex-col gap-1">
            <view class="flex items-baseline justify-between text-xs">
              <text class="text-main font-600">
                {{ formatBytes(overview.providers.hf.usedBytes) }}
              </text>
              <text class="text-muted">
                / 100 GB（{{ percentOf(overview.providers.hf.usedBytes, overview.providers.hf.limitBytes) }}%）
              </text>
            </view>
            <view class="h-2 w-full overflow-hidden rounded-full bg-yellow-100 dark:bg-yellow-950">
              <view
                class="h-full rounded-full bg-yellow-500 transition-all"
                :style="{ width: `${percentOf(overview.providers.hf.usedBytes, overview.providers.hf.limitBytes)}%` }"
              />
            </view>
          </view>

          <view class="flex flex-col gap-0.5 text-[11px] text-muted">
            <text class="truncate">
              仓库：{{ overview.providers.hf.repo || '未配置' }}
            </text>
            <text>网盘文件：{{ overview.providers.hf.fileCount }} 个</text>
            <text>支持 Range 断点续传与音视频在线播放</text>
          </view>

          <view class="flex items-center justify-between pt-1">
            <text class="text-[11px] text-yellow-700 dark:text-yellow-400">
              100 GB 私有主力温层
            </text>
            <wd-button size="small" plain :loading="probing.hf" @click="probe('hf')">
              检测
            </wd-button>
          </view>
          <text
            v-if="probeResults.hf"
            class="rounded-md px-2 py-1 text-[11px]"
            :class="probeResults.hf.ok ? 'bg-emerald-50 text-emerald-700 dark:bg-emerald-950/40 dark:text-emerald-300' : 'bg-red-50 text-red-600 dark:bg-red-950/40 dark:text-red-300'"
          >
            {{ probeResults.hf.message }}
          </text>
        </view>

        <!-- Telegram -->
        <view class="flex flex-col justify-between gap-2.5 border border-sky-200 rounded-xl bg-sky-50/50 p-3.5 dark:border-sky-900/60 dark:bg-sky-950/20">
          <view class="flex items-center justify-between gap-2">
            <view class="flex items-center gap-1.5 text-sm text-sky-700 font-600 dark:text-sky-300">
              <view class="i-carbon-send-alt" />
              <text>Telegram 频道</text>
            </view>
            <wd-tag :type="overview.providers.tg.available ? 'success' : 'warning'" plain>
              {{ overview.providers.tg.available ? '已启用' : '未启用' }}
            </wd-tag>
          </view>

          <view class="flex flex-col gap-1">
            <view class="flex items-baseline justify-between text-xs">
              <text class="text-main font-600">
                {{ formatBytes(overview.providers.tg.usedBytes) }}
              </text>
              <text class="text-sky-600 font-600 dark:text-sky-400">
                理论无限容量
              </text>
            </view>
            <view class="h-2 w-full overflow-hidden rounded-full bg-sky-100 dark:bg-sky-950">
              <view class="h-full w-full rounded-full bg-sky-400/50" />
            </view>
          </view>

          <view class="flex flex-col gap-0.5 text-[11px] text-muted">
            <text class="truncate">
              频道：{{ overview.providers.tg.chatId || '未配置' }}
            </text>
            <text>网盘文件：{{ overview.providers.tg.fileCount }} 个（共 {{ overview.providers.tg.chunkCount }} 个分片）</text>
            <text>18 MB 自动切片 · 突破 Bot API 20 MB 下载限制</text>
          </view>

          <view class="flex items-center justify-between pt-1">
            <text class="text-[11px] text-sky-600 dark:text-sky-400">
              无限冷归档 / 大文件分片
            </text>
            <wd-button size="small" plain :loading="probing.tg" @click="probe('tg')">
              检测
            </wd-button>
          </view>
          <text
            v-if="probeResults.tg"
            class="rounded-md px-2 py-1 text-[11px]"
            :class="probeResults.tg.ok ? 'bg-emerald-50 text-emerald-700 dark:bg-emerald-950/40 dark:text-emerald-300' : 'bg-red-50 text-red-600 dark:bg-red-950/40 dark:text-red-300'"
          >
            {{ probeResults.tg.message }}
          </text>
        </view>
      </view>
    </ot-panel>

    <!-- 多存储路由与凭证配置 -->
    <ot-panel v-if="section === 'storage'" title="多存储路由与凭证配置">
      <view class="flex flex-col gap-4">
        <!-- 默认写入策略 -->
        <view class="flex flex-col gap-1.5">
          <text class="text-sm text-main font-600">
            管理员默认写入策略
          </text>
          <view class="grid grid-cols-2 gap-2 sm:grid-cols-4">
            <view
              v-for="opt in ROUTING_OPTIONS"
              :key="opt.value"
              class="cursor-pointer border rounded-lg p-2.5 transition-colors"
              :class="form.routingMode === opt.value ? 'border-blue-500 bg-blue-50/70 dark:bg-blue-950/30' : 'border-gray-200 dark:border-gray-700'"
              @click="form.routingMode = opt.value"
            >
              <view class="text-xs text-main font-600">
                {{ opt.label }}
              </view>
              <view class="mt-0.5 text-[11px] text-muted leading-snug">
                {{ opt.desc }}
              </view>
            </view>
          </view>

          <text class="mt-2 text-sm text-main font-600">
            普通用户（非管理员）所有工具默认存储方式
          </text>
          <view class="grid grid-cols-2 gap-2 sm:grid-cols-4">
            <view
              v-for="opt in ROUTING_OPTIONS"
              :key="`user-${opt.value}`"
              class="cursor-pointer border rounded-lg p-2 transition-colors"
              :class="form.userRoutingMode === opt.value ? 'border-emerald-500 bg-emerald-50/70 dark:bg-emerald-950/30' : 'border-gray-200 dark:border-gray-700'"
              @click="form.userRoutingMode = opt.value"
            >
              <view class="text-xs text-main font-600">
                {{ opt.label }}
              </view>
              <view class="mt-0.5 text-[11px] text-muted leading-snug">
                {{ opt.value === 'tg' ? '推荐：不占 R2/HF 额度' : opt.desc }}
              </view>
            </view>
          </view>

          <!-- 各工具单用户存储上限设置 -->
          <view class="mt-2 flex flex-col gap-2 border border-gray-200 rounded-xl p-3 dark:border-gray-700">
            <text class="text-sm text-main font-600">
              各工具单用户存储上限（填 0 表示不限制）
            </text>
            <view class="grid grid-cols-2 gap-2 sm:grid-cols-5">
              <view class="flex flex-col gap-1">
                <text class="text-[11px] text-muted">
                  轻网盘上限 (GB)
                </text>
                <wd-input v-model="form.driveQuotaGb" type="number" placeholder="50" />
              </view>
              <view class="flex flex-col gap-1">
                <text class="text-[11px] text-muted">
                  快传容量上限 (GB)
                </text>
                <wd-input v-model="form.filesQuotaGb" type="number" placeholder="5" />
              </view>
              <view class="flex flex-col gap-1">
                <text class="text-[11px] text-muted">
                  快传文件数上限
                </text>
                <wd-input v-model="form.filesMaxCount" type="number" placeholder="200" />
              </view>
              <view class="flex flex-col gap-1">
                <text class="text-[11px] text-muted">
                  图床容量上限 (GB)
                </text>
                <wd-input v-model="form.imagesQuotaGb" type="number" placeholder="5" />
              </view>
              <view class="flex flex-col gap-1">
                <text class="text-[11px] text-muted">
                  图床图片数上限
                </text>
                <wd-input v-model="form.imagesMaxCount" type="number" placeholder="2000" />
              </view>
            </view>
          </view>
          <view v-if="form.routingMode === 'auto'" class="grid grid-cols-1 gap-2 pt-1 sm:grid-cols-2">
            <view class="flex flex-col gap-1">
              <text class="text-xs text-muted">
                超过多少 MB 自动转存 Hugging Face（默认 20 MB）
              </text>
              <wd-input v-model="form.autoThresholdMb" type="number" placeholder="20" />
            </view>
            <view class="flex flex-col gap-1">
              <text class="text-xs text-muted">
                超过多少 MB 自动转存 Telegram（0 表示不自动转 TG）
              </text>
              <wd-input v-model="form.autoTgThresholdMb" type="number" placeholder="0" />
            </view>
          </view>
        </view>

        <!-- Hugging Face 配置 -->
        <view class="flex flex-col gap-2.5 border border-gray-200 rounded-xl p-3 dark:border-gray-700">
          <view class="flex items-center justify-between">
            <text class="text-sm text-main font-600">
              Hugging Face 私有存储（100 GB）
            </text>
            <wd-switch v-model="form.hfEnabled" size="22px" />
          </view>
          <view class="grid grid-cols-1 gap-2.5 sm:grid-cols-2">
            <view class="flex flex-col gap-1">
              <text class="text-xs text-muted">
                Dataset 仓库路径
              </text>
              <wd-input v-model="form.hfRepo" placeholder="例如 datasets/yourname/otools-drive" clearable />
            </view>
            <view class="flex flex-col gap-1">
              <view class="flex items-center justify-between">
                <text class="text-xs text-muted">
                  Access Token（{{ overview?.config.hfTokenConfigured ? `已配置 ${overview.config.hfTokenMasked}` : '未配置' }}）
                </text>
                <text
                  v-if="overview?.config.hfTokenConfigured"
                  class="cursor-pointer text-[11px] text-red-500"
                  @click="form.clearHfToken = !form.clearHfToken"
                >
                  {{ form.clearHfToken ? '已标记清除' : '清除密钥' }}
                </text>
              </view>
              <wd-input v-model="form.hfToken" placeholder="hf_...（留空则保持原 Token 不变）" clearable />
            </view>
          </view>
        </view>

        <!-- Telegram 配置 -->
        <view class="flex flex-col gap-2.5 border border-gray-200 rounded-xl p-3 dark:border-gray-700">
          <view class="flex items-center justify-between">
            <text class="text-sm text-main font-600">
              Telegram 私有频道存储（无限空间）
            </text>
            <wd-switch v-model="form.tgEnabled" size="22px" />
          </view>
          <view class="grid grid-cols-1 gap-2.5 sm:grid-cols-3">
            <view class="flex flex-col gap-1">
              <text class="text-xs text-muted">
                私有频道 Chat ID
              </text>
              <wd-input v-model="form.tgChatId" placeholder="例如 -1001234567890" clearable />
            </view>
            <view class="flex flex-col gap-1">
              <view class="flex items-center justify-between">
                <text class="text-xs text-muted">
                  Bot Token（{{ overview?.config.tgBotTokenConfigured ? `已配置 ${overview.config.tgBotTokenMasked}` : '未配置' }}）
                </text>
                <text
                  v-if="overview?.config.tgBotTokenConfigured"
                  class="cursor-pointer text-[11px] text-red-500"
                  @click="form.clearTgBotToken = !form.clearTgBotToken"
                >
                  {{ form.clearTgBotToken ? '已标记清除' : '清除密钥' }}
                </text>
              </view>
              <wd-input v-model="form.tgBotToken" placeholder="123456:ABC...（留空保持不变）" clearable />
            </view>
            <view class="flex flex-col gap-1">
              <text class="text-xs text-muted">
                分片大小（1~19 MB，默认 18）
              </text>
              <wd-input v-model="form.tgChunkMb" type="number" placeholder="18" />
            </view>
          </view>
        </view>

        <view class="flex justify-end gap-2">
          <wd-button :loading="loading" plain @click="load">
            重置
          </wd-button>
          <wd-button type="primary" :loading="saving" @click="save">
            保存存储配置
          </wd-button>
        </view>
      </view>
    </ot-panel>

    <!-- 自动化运维、AI 与生态联动 -->
    <ot-panel v-if="section === 'automation'" title="自动化运维、AI 助手与 Bot 联动">
      <view class="flex flex-col gap-3">
        <!-- D1 自动加密灾备 -->
        <view class="flex flex-col gap-2 border border-gray-200 rounded-xl p-3 dark:border-gray-700">
          <view class="flex flex-wrap items-center justify-between gap-2">
            <view>
              <text class="text-sm text-main font-600">
                D1 数据库定时加密灾备（TG + HF 双活）
              </text>
              <view class="text-[11px] text-muted">
                使用 VAULT_KEY（AES-GCM）加密导出全库业务表并推送至已启用的 TG/HF 私有存储
              </view>
            </view>
            <wd-switch v-model="form.backupEnabled" size="22px" />
          </view>
          <view class="flex flex-wrap items-center gap-2">
            <view class="w-40">
              <wd-input v-model="form.backupIntervalHours" type="number" placeholder="24">
                <template #suffix>
                  <text class="text-xs text-muted">
                    小时/次
                  </text>
                </template>
              </wd-input>
            </view>
            <wd-button size="small" plain :loading="backingUp" @click="runBackupNow">
              立即备份
            </wd-button>
            <wd-button size="small" plain @click="downloadBackupFile">
              下载加密快照
            </wd-button>
          </view>
          <view v-if="overview?.backupStatus" class="text-[11px] text-muted">
            上次状态：{{ overview.backupStatus.lastMessage }}
            <text v-if="overview.backupStatus.lastBackupAt">
              （{{ new Date(overview.backupStatus.lastBackupAt * 1000).toLocaleString() }}）
            </text>
          </view>
        </view>

        <!-- TG 推送与双向 Bot Webhook -->
        <view class="flex flex-col gap-2 border border-gray-200 rounded-xl p-3 dark:border-gray-700">
          <view class="flex flex-wrap items-center justify-between gap-2">
            <text class="text-sm text-main font-600">
              Telegram 通知推送与双向 Bot 收集箱
            </text>
            <view class="flex items-center gap-3 text-xs">
              <view class="flex items-center gap-1">
                <text class="text-muted">
                  通知推送
                </text>
                <wd-switch v-model="form.tgNotifyEnabled" size="20px" />
              </view>
              <view class="flex items-center gap-1">
                <text class="text-muted">
                  Bot Webhook
                </text>
                <wd-switch v-model="form.tgWebhookEnabled" size="20px" />
              </view>
            </view>
          </view>
          <view class="grid grid-cols-1 gap-2 sm:grid-cols-2">
            <view class="flex flex-col gap-1">
              <text class="text-xs text-muted">
                允许操作 Bot 的 TG 用户 ID（逗号分隔）
              </text>
              <wd-input v-model="form.tgAllowedUserIds" placeholder="例如 123456789（留空仅允许私有频道）" clearable />
            </view>
            <view class="flex flex-col gap-1">
              <text class="text-xs text-muted">
                收集箱归属本站用户 ID（默认 1 管理员）
              </text>
              <wd-input v-model="form.tgOwnerUserId" type="number" placeholder="1" />
            </view>
          </view>
          <view class="flex flex-wrap items-center justify-between gap-2 text-[11px] text-muted">
            <text>支持 /note 存便签、/todo 添待办、/short 生成短链、直接发文件/图片存网盘 /TG收集箱</text>
            <wd-button size="small" plain :loading="registeringWebhook" @click="bindTgWebhook">
              一键注册 Webhook
            </wd-button>
          </view>
          <view class="rounded-lg bg-sky-50/80 p-2.5 text-[11px] text-sky-900 leading-relaxed dark:bg-sky-950/30 dark:text-sky-200">
            <view class="font-600">
              使用步骤与无反应排查：
            </view>
            <view>1. 先向 <text class="font-mono">@userinfobot</text> 发消息获取你的个人纯数字 ID，填入上方「允许操作 Bot 的 TG 用户 ID」。</view>
            <view>2. 若管理域名开启了 Cloudflare Access，请务必先在「域名与外链」Tab 配置免 Access 的「外链域名」（注册 Webhook 会自动绑定到外链域名，否则 Telegram 请求会被 CF Access 拦截导致命令无反应）。</view>
            <view>3. 先点底部「保存全部存储与联动配置」，再点「一键注册 Webhook」。</view>
            <view>4. 打开你创建的 Bot 私聊窗口发送 <text class="font-mono">/help</text>、<text class="font-mono">/note 笔记</text>、<text class="font-mono">/todo 待办</text>、<text class="font-mono">/short https://...</text>，或直接转发文件/图片（≤20 MB）即可。</view>
          </view>
        </view>

        <!-- R2 自动冷迁移 -->
        <view class="flex flex-col gap-2 border border-gray-200 rounded-xl p-3 dark:border-gray-700">
          <view class="flex items-center justify-between">
            <text class="text-sm text-main font-600">
              R2 空间预警自动冷迁移
            </text>
            <wd-button size="small" plain :loading="migrating" @click="runColdMigrateNow">
              立即执行一次
            </wd-button>
          </view>
          <view class="grid grid-cols-1 gap-2 sm:grid-cols-3">
            <view class="flex flex-col gap-1">
              <text class="text-xs text-muted">
                触发阈值 %（0=关闭，建议 80）
              </text>
              <wd-input v-model="form.r2ColdMigrateThresholdPct" type="number" placeholder="0" />
            </view>
            <view class="flex flex-col gap-1">
              <text class="text-xs text-muted">
                迁移多少天未修改的旧文件
              </text>
              <wd-input v-model="form.r2ColdMigrateDays" type="number" placeholder="30" />
            </view>
            <view class="flex flex-col gap-1">
              <text class="text-xs text-muted">
                冷迁移目标存储
              </text>
              <view class="flex gap-2 pt-1 text-xs">
                <text
                  class="cursor-pointer border rounded-md px-3 py-1"
                  :class="form.r2ColdMigrateTarget === 'hf' ? 'border-blue-500 bg-blue-50 text-blue-600 dark:bg-blue-950/40' : 'border-gray-200 dark:border-gray-700'"
                  @click="form.r2ColdMigrateTarget = 'hf'"
                >
                  HF (100G)
                </text>
                <text
                  class="cursor-pointer border rounded-md px-3 py-1"
                  :class="form.r2ColdMigrateTarget === 'tg' ? 'border-blue-500 bg-blue-50 text-blue-600 dark:bg-blue-950/40' : 'border-gray-200 dark:border-gray-700'"
                  @click="form.r2ColdMigrateTarget = 'tg'"
                >
                  TG (无限)
                </text>
              </view>
            </view>
          </view>
        </view>

        <!-- HF AI 助手与 Space 外挂 -->
        <view class="flex flex-col gap-2 border border-gray-200 rounded-xl p-3 dark:border-gray-700">
          <view class="flex items-center justify-between">
            <text class="text-sm text-main font-600">
              Hugging Face AI 助手与 Space 重型计算外挂
            </text>
            <wd-switch v-model="form.hfAiEnabled" size="22px" />
          </view>
          <view class="grid grid-cols-1 gap-2 sm:grid-cols-3">
            <view class="flex flex-col gap-1">
              <text class="text-xs text-muted">
                AI 模型（Inference Router）
              </text>
              <wd-input v-model="form.hfAiModel" placeholder="Qwen/Qwen2.5-7B-Instruct" clearable />
            </view>
            <view class="flex flex-col gap-1">
              <text class="text-xs text-muted">
                HF Space 服务地址（可选）
              </text>
              <wd-input v-model="form.hfSpaceUrl" placeholder="https://xxx.hf.space" clearable />
            </view>
            <view class="flex flex-col gap-1">
              <text class="text-xs text-muted">
                Space 回调密钥（{{ overview?.config.hfSpaceSecretConfigured ? '已配置' : '未配置' }}）
              </text>
              <wd-input v-model="form.hfSpaceSecret" placeholder="留空保持不变" clearable />
            </view>
          </view>
        </view>

        <view class="flex justify-end">
          <wd-button type="primary" :loading="saving" @click="save">
            保存全部存储与联动配置
          </wd-button>
        </view>
      </view>
    </ot-panel>

    <!-- 内置详细接入教程 -->
    <ot-panel v-if="section === 'guide'" title="存储接入详细教程（Hugging Face / Telegram）">
      <template #extra>
        <view class="flex items-center gap-2 text-xs">
          <text
            class="cursor-pointer rounded-md px-2 py-0.5"
            :class="guideTab === 'hf' ? 'bg-blue-500 text-white' : 'bg-gray-100 text-gray-600 dark:bg-gray-800 dark:text-gray-300'"
            @click="guideTab = 'hf'"
          >
            Hugging Face (100G)
          </text>
          <text
            class="cursor-pointer rounded-md px-2 py-0.5"
            :class="guideTab === 'tg' ? 'bg-blue-500 text-white' : 'bg-gray-100 text-gray-600 dark:bg-gray-800 dark:text-gray-300'"
            @click="guideTab = 'tg'"
          >
            Telegram (无限空间)
          </text>
          <text
            class="cursor-pointer rounded-md px-2 py-0.5"
            :class="guideTab === 'space' ? 'bg-blue-500 text-white' : 'bg-gray-100 text-gray-600 dark:bg-gray-800 dark:text-gray-300'"
            @click="guideTab = 'space'"
          >
            HF Space 外挂
          </text>
        </view>
      </template>

      <view v-if="guideTab === 'hf'" class="flex flex-col gap-2 text-xs text-muted leading-relaxed">
        <text class="text-sm text-main font-600">
          一、Hugging Face 100 GB 免费私有存储接入步骤
        </text>
        <text>1. 登录 huggingface.co，点击右上角头像 →「New Dataset」创建数据集仓库，名称如 <text class="text-main font-mono">otools-drive</text>。</text>
        <text>2. 可见性（Visibility）务必选择 <text class="text-red-500 font-600">Private（私有）</text>，免费个人账号享有 100 GB 私有存储额度。</text>
        <text>3. 创建完成后，仓库路径即为 <text class="text-main font-mono">datasets/你的用户名/otools-drive</text>，填入上方「Dataset 仓库路径」。</text>
        <text>4. 打开 Hugging Face「Settings → Access Tokens → Create new token」：建议选择 <text class="text-main font-600">Fine-grained</text>（精细权限）并勾选该仓库的 Read + Write 权限（或直接选 Write 类型），生成 <text class="text-main font-mono">hf_...</text> 开头的密钥并填入上方。</text>
        <text>5. 点击看板中的「检测」，看到绿色成功提示后点击「保存存储配置」。</text>
        <view class="mt-1 rounded-lg bg-amber-50/80 p-2.5 text-amber-800 dark:bg-amber-950/30 dark:text-amber-200">
          <text class="font-600">注意事项与避坑：</text>
          <text>① Token 使用本系统 VAULT_KEY（AES-GCM）加密保存在 D1，绝不会下发到浏览器；② 受 Cloudflare Workers 单次请求体限制，HF 单文件直传上限 50 MB，超过 50 MB 的大文件请使用 R2 或 Telegram 分片；③ HF Dataset 本质为 Git LFS 仓库，若长期频繁删改大文件导致 100 GB 空间未释放，可在 HF 仓库「Settings → Storage」中清理历史提交。</text>
        </view>
      </view>

      <view v-else-if="guideTab === 'tg'" class="flex flex-col gap-2 text-xs text-muted leading-relaxed">
        <text class="text-sm text-main font-600">
          二、Telegram 私有频道无限存储接入步骤
        </text>
        <text>1. 创建机器人：在 Telegram 中搜索 <text class="text-main font-mono">@BotFather</text>，发送 <text class="text-main font-mono">/newbot</text>，按提示设置名称和用户名（必须以 bot 结尾），拿到形如 <text class="text-main font-mono">123456789:AAH...</text> 的 Bot Token。</text>
        <text>2. 创建私有频道：在 Telegram 新建一个 Channel，类型务必选 <text class="text-red-500 font-600">Private Channel（私有频道）</text>，仅自己保留访问权限。</text>
        <text>3. 授权机器人：进入该私有频道设置 →「Administrators → Add Admin」，搜索并添加你刚创建的 Bot，授予「Post Messages」与「Delete Messages」权限。</text>
        <text>4. 获取频道 Chat ID：先在私有频道发送一条任意测试消息，随后将这条消息转发给 <text class="text-main font-mono">@RawDataBot</text> 或 <text class="text-main font-mono">@userinfobot</text>，在返回的 JSON 中找到 <text class="text-main font-mono">forward_from_chat.id</text>（通常为 <text class="text-main font-mono">-100</text> 开头的长数字，如 <text class="text-main font-mono">-1001987654321</text>）。</text>
        <text>5. 填入上方表单，点击看板「检测」，确认显示 Bot 与频道名称后保存即可。若需使用双向 Bot 收集箱，再点击「一键注册 Webhook」。</text>
        <view class="mt-1 rounded-lg bg-sky-50/80 p-2.5 text-sky-800 dark:bg-sky-950/30 dark:text-sky-200">
          <text class="font-600">为什么默认分片 18 MB？</text>
          <text>Telegram 官方 Bot API 限制单个上传文件最大 50 MB，而 <text class="text-main font-mono">getFile</text> 下载单文件上限仅 20 MB。本系统默认按 18 MB 自动切片上传，并在 D1 的 <text class="text-main font-mono">storage_chunks</text> 表记录每个分片的偏移量，既能存下 5 GB 超大文件，又支持在线视频拖动进度条（HTTP Range 只拉取命中的分片）。请勿把 TG 频道用于高并发公开图床，避免触发官方风控。</text>
        </view>
      </view>

      <view v-else class="flex flex-col gap-2 text-xs text-muted leading-relaxed">
        <text class="text-sm text-main font-600">
          三、Hugging Face Space（免费版 Gradio SDK · 2 vCPU / 16 GB 内存）最新接入教程
        </text>
        <text class="text-amber-700 dark:text-amber-300">
          说明：目前 HF 免费账号已限制新建 Docker SDK Space，但仍可免费创建 <text class="font-600">Gradio SDK</text>（CPU Basic 2 vCPU / 16 GB RAM）。利用 FastAPI + Gradio 挂载，即可在 Gradio Space 中直接暴露标准 REST 接口！
        </text>
        <text>1. 登录 huggingface.co → 右上角「New Space」：名称随意（如 <text class="text-main font-mono">otools-worker</text>），Space SDK 选择 <text class="text-main font-600">Gradio</text>，硬件选免费 <text class="text-main font-600">CPU basic (16GB RAM)</text>，可见性选 <text class="text-main font-600">Public</text>（若选 Private 需额外传递 HF_TOKEN，建议 Public + 请求头 <text class="text-main font-mono">X-Space-Secret</text> 密钥鉴权）。</text>
        <text>2. 在 Space 仓库根目录创建 <text class="text-main font-mono">requirements.txt</text>：</text>
        <view class="rounded-lg bg-gray-100 p-2 text-[11px] text-main font-mono dark:bg-gray-900">
          fastapi
          uvicorn
          httpx
          gradio
        </view>
        <text>3. 创建 <text class="text-main font-mono">app.py</text>（通过 <text class="text-main font-mono">gr.mount_gradio_app</text> 同时提供健康页与 <text class="text-main font-mono">/api/task</text> 接口）：</text>
        <view class="whitespace-pre-wrap rounded-lg bg-gray-100 p-2 text-[11px] text-main font-mono dark:bg-gray-900">
          import os, httpx, gradio as gr
          from fastapi import FastAPI, Header, HTTPException, Request

          SECRET = os.environ.get("SPACE_SECRET", "change-me")
          app = FastAPI()

          @app.post("/api/task")
          async def handle_task(req: Request, x_space_secret: str = Header(default="")):
          if x_space_secret != SECRET:
          raise HTTPException(status_code=403, detail="Forbidden")
          data = await req.json()
          # data 包含: taskId, action, userId, parentId, fileName, fileUrl, callbackUrl
          # 在此下载 data["fileUrl"] 处理后，POST multipart 到 data["callbackUrl"]
          return {"ok": True, "taskId": data.get("taskId")}

          demo = gr.Interface(fn=lambda s: f"OTools Space Running: {s}", inputs="text", outputs="text")
          app = gr.mount_gradio_app(app, demo, path="/")

          if __name__ == "__main__":
          import uvicorn
          uvicorn.run(app, host="0.0.0.0", port=7860)
        </view>
        <text>4. 在 Space 的「Settings → Variables and secrets」添加 Secret：<text class="text-main font-mono">SPACE_SECRET</text>（与本页填写的「Space 回调密钥」保持一致）。</text>
        <text>5. Space 启动后，在页面右上角「⋯ → Embed this Space」获取直连域名（形如 <text class="text-main font-mono">https://用户名-otools-worker.hf.space</text>），填入上方「HF Space 服务地址」并保存即可。</text>
      </view>
    </ot-panel>
  </view>
</template>
