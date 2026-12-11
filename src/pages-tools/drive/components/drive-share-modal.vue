<script setup lang="ts">
import type { IDriveNode, IDriveShare } from '@/api/drive'
import dayjs from 'dayjs'
import { createDriveBatchShare, createDriveShare, deleteDriveShare, listDriveShares } from '@/api/drive'
import { copyText, toast } from '@/utils/common'
import { getShareOrigin } from '@/utils/site'
import QrView from '../../qrcode/components/qr-view.vue'

const props = defineProps<{
  target: IDriveNode | null
  targets?: IDriveNode[]
}>()

const activeTargets = computed(() => {
  if (props.targets?.length)
    return props.targets
  return props.target ? [props.target] : []
})

const open = defineModel<boolean>({ required: true })

const TTL_OPTIONS = [
  { label: '1 天', value: 86400 },
  { label: '7 天', value: 7 * 86400 },
  { label: '30 天', value: 30 * 86400 },
  { label: '永久', value: 0 },
]

const ttl = ref(7 * 86400)
const password = ref('')
const creating = ref(false)
const createdShare = ref<IDriveShare | null>(null)
const shares = ref<IDriveShare[]>([])
const qrPreviewShare = ref<IDriveShare | null>(null)

function shareUrl(code: string) {
  return `${getShareOrigin()}/#/pages-tools/drive/share?code=${encodeURIComponent(code)}`
}

async function loadShares() {
  shares.value = await listDriveShares()
}

watch(open, (v) => {
  if (v) {
    createdShare.value = null
    qrPreviewShare.value = null
    password.value = ''
    ttl.value = 7 * 86400
    loadShares()
  }
})

async function submit() {
  if (!activeTargets.value.length)
    return
  creating.value = true
  try {
    const res = activeTargets.value.length === 1
      ? await createDriveShare(activeTargets.value[0].id, ttl.value, password.value.trim())
      : await createDriveBatchShare(activeTargets.value.map(t => t.id), ttl.value, password.value.trim())
    createdShare.value = res
    copyText(shareUrl(res.code))
    await loadShares()
  }
  finally {
    creating.value = false
  }
}

async function cancelShare(id: number) {
  await deleteDriveShare(id)
  toast('已取消分享', 'success')
  loadShares()
}
</script>

<template>
  <wd-popup
    v-model="open" position="center" :z-index="1000" closable
    custom-style="width: 92vw; max-width: 460px; border-radius: 16px;"
  >
    <view class="ot-ds">
      <view class="pr-6 text-16px text-main font-600">
        {{ activeTargets.length > 1 ? `批量分享 (${activeTargets.length} 项)` : (activeTargets.length === 1 ? `分享「${activeTargets[0].name}」` : '我的外链分享') }}
      </view>

      <template v-if="activeTargets.length">
        <view class="mt-3 text-12px text-sub">
          有效期
        </view>
        <view class="mt-1.5 flex flex-wrap gap-2">
          <view
            v-for="opt in TTL_OPTIONS" :key="opt.value"
            class="cursor-pointer rounded-8px px-3 py-1.5 text-12px transition-colors"
            :class="ttl === opt.value ? 'bg-[var(--wot-color-theme)] text-white' : 'bg-[var(--ot-fill)] text-sub'"
            @click="ttl = opt.value"
          >
            {{ opt.label }}
          </view>
        </view>

        <view class="mt-3 text-12px text-sub">
          访问密码（可选，留空为公开链接）
        </view>
        <input v-model="password" class="ot-input ot-mono mt-1.5" placeholder="留空表示免密访问" :maxlength="32">

        <wd-button block custom-class="mt-4" :loading="creating" @click="submit">
          生成并复制分享链接
        </wd-button>

        <view v-if="createdShare" class="mt-3 rounded-10px bg-[var(--ot-fill)] p-3 text-12px">
          <view class="ot-mono break-all text-main">
            {{ shareUrl(createdShare.code) }}
          </view>
          <view class="mt-1.5 text-right text-[var(--wot-color-theme)] font-500" @click="copyText(shareUrl(createdShare.code))">
            再次复制链接
          </view>
          <view class="mt-3 flex justify-center">
            <QrView
              :text="shareUrl(createdShare.code)"
              :note="activeTargets.length === 1 ? activeTargets[0].name : `轻网盘 ${activeTargets.length} 项文件`"
              :size="160"
            />
          </view>
        </view>
      </template>

      <view class="mt-4 text-13px text-main font-600">
        有效分享（{{ shares.length }}）
      </view>
      <scroll-view scroll-y class="mt-2 max-h-180px">
        <view v-if="!shares.length" class="py-4 text-center text-12px text-muted">
          暂无有效分享
        </view>
        <view v-for="s in shares" :key="s.id" class="flex items-center gap-2 border-b border-[var(--ot-border)] py-2 text-12px last:border-none">
          <view class="min-w-0 flex-1">
            <view class="flex items-center gap-1.5">
              <text class="truncate text-main font-500">{{ s.nodeName || s.code }}</text>
              <view v-if="s.hasPassword" class="i-carbon-locked shrink-0 text-12px text-amber-500" />
            </view>
            <view class="text-11px text-muted">
              下载 {{ s.downloads }} 次 · {{ s.expiresAt ? `${dayjs(s.expiresAt * 1000).format('MM-DD HH:mm')} 失效` : '永久有效' }}
            </view>
          </view>
          <text class="shrink-0 cursor-pointer text-[var(--wot-color-theme)]" @click="qrPreviewShare = qrPreviewShare?.id === s.id ? null : s">二维码</text>
          <text class="shrink-0 cursor-pointer text-[var(--wot-color-theme)]" @click="copyText(shareUrl(s.code))">复制</text>
          <text class="shrink-0 cursor-pointer text-red-500" @click="cancelShare(s.id)">撤销</text>
        </view>
      </scroll-view>

      <view v-if="qrPreviewShare" class="mt-3 flex flex-col items-center rounded-10px bg-[var(--ot-fill)] p-3">
        <QrView
          :text="shareUrl(qrPreviewShare.code)"
          :note="qrPreviewShare.nodeName || qrPreviewShare.code"
          :size="160"
        />
      </view>
    </view>
  </wd-popup>
</template>

<style lang="scss" scoped>
.ot-ds {
  box-sizing: border-box;
  padding: 18px 20px;
  background: var(--ot-card);
  color: var(--ot-text);
}
</style>
