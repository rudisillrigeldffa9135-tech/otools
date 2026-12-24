<script setup lang="ts">
import type { MemoItem, MemoShareInfo } from '../types'
import { getMemoShare, shareMemo, unshareMemo } from '@/api/memos'
import { copyText, toast } from '@/utils/common'
import { getShareOrigin, getSiteOrigin } from '@/utils/site'

const props = defineProps<{
  memo: MemoItem | null
}>()

const emit = defineEmits<{
  changed: []
}>()

const open = defineModel<boolean>({ required: true })

const loading = ref(false)
const saving = ref(false)
const share = ref<MemoShareInfo | null>(null)
const expiresIn = ref(604800)
const password = ref('')

const TTL_OPTIONS = [
  { label: '1 天', value: 86400 },
  { label: '7 天', value: 604800 },
  { label: '30 天', value: 2592000 },
  { label: '永久', value: 0 },
]

const shareUrl = computed(() => {
  if (!share.value?.shareCode)
    return ''
  const origin = getShareOrigin() || getSiteOrigin()
  return `${origin}/api/shared/memos/${share.value.shareCode}`
})

watch(open, async (v) => {
  if (!v || !props.memo)
    return
  loading.value = true
  try {
    const info = await getMemoShare(props.memo.id)
    share.value = info
    password.value = info.sharePassword || ''
  }
  catch (e: any) {
    toast(e?.message || '读取分享状态失败')
  }
  finally {
    loading.value = false
  }
})

async function createOrUpdate(renew = false) {
  if (!props.memo)
    return
  saving.value = true
  try {
    const info = await shareMemo(props.memo.id, expiresIn.value, renew, password.value.trim())
    share.value = info
    toast('分享设置已更新', 'success')
    emit('changed')
  }
  catch (e: any) {
    toast(e?.message || '生成分享失败')
  }
  finally {
    saving.value = false
  }
}

async function cancelShare() {
  if (!props.memo)
    return
  saving.value = true
  try {
    share.value = await unshareMemo(props.memo.id)
    password.value = ''
    toast('已取消分享', 'success')
    emit('changed')
  }
  catch (e: any) {
    toast(e?.message || '取消分享失败')
  }
  finally {
    saving.value = false
  }
}
</script>

<template>
  <wd-popup
    v-model="open"
    position="center"
    :z-index="1000"
    closable
    custom-style="width: 92vw; max-width: 440px; border-radius: 18px; overflow: hidden;"
  >
    <view class="box-border w-full bg-[var(--ot-card)] p-4 text-main space-y-3.5">
      <view class="text-15px font-600">
        分享随心记
      </view>

      <view v-if="loading" class="py-6 text-center text-12px text-muted">
        加载中…
      </view>
      <template v-else>
        <view>
          <view class="mb-1.5 text-12px text-sub font-500">
            有效期
          </view>
          <view class="flex flex-wrap gap-1.5">
            <view
              v-for="opt in TTL_OPTIONS"
              :key="opt.value"
              class="cursor-pointer rounded-8px px-2.5 py-1 text-12px transition"
              :style="expiresIn === opt.value
                ? { backgroundColor: '#059669', color: '#ffffff', fontWeight: '600' }
                : { backgroundColor: 'var(--ot-fill)', color: 'var(--ot-text-2)' }"
              @click="expiresIn = opt.value"
            >
              {{ opt.label }}
            </view>
          </view>
        </view>

        <view>
          <view class="mb-1 text-12px text-sub font-500">
            访问密码（选填，留空免密）
          </view>
          <input v-model="password" class="ot-input !h-36px !text-12px" placeholder="输入访问密码（可选）" :maxlength="32">
        </view>

        <view v-if="shareUrl" class="box-border rounded-10px bg-[var(--ot-fill)] p-2.5 text-11px">
          <view class="mb-1 text-muted">
            分享链接（点击复制）：
          </view>
          <view class="ot-mono cursor-pointer break-all text-emerald-600" @click="copyText(shareUrl)">
            {{ shareUrl }}
          </view>
        </view>

        <view class="flex flex-wrap items-center justify-end gap-2 pt-1">
          <view v-if="share?.shareCode" class="share-btn-danger" @click="!saving && cancelShare()">
            取消分享
          </view>
          <view v-if="share?.shareCode" class="share-btn-ghost" @click="!saving && createOrUpdate(true)">
            重置链接
          </view>
          <view class="share-btn-primary" @click="!saving && createOrUpdate(false)">
            {{ saving ? '处理中…' : (share?.shareCode ? '保存设置' : '生成链接') }}
          </view>
        </view>
      </template>
    </view>
  </wd-popup>
</template>

<style lang="scss" scoped>
.share-btn-primary {
  display: inline-flex;
  align-items: center;
  justify-content: center;
  padding: 6px 14px;
  border-radius: 9px;
  background: #059669;
  color: #ffffff;
  font-size: 12px;
  font-weight: 600;
  cursor: pointer;
}

.share-btn-ghost {
  display: inline-flex;
  align-items: center;
  justify-content: center;
  padding: 5px 12px;
  border-radius: 9px;
  background: var(--ot-fill);
  border: 1px solid var(--ot-border);
  color: var(--ot-text);
  font-size: 12px;
  cursor: pointer;
}

.share-btn-danger {
  display: inline-flex;
  align-items: center;
  justify-content: center;
  padding: 5px 12px;
  border-radius: 9px;
  background: rgba(244, 63, 94, 0.12);
  color: #e11d48;
  font-size: 12px;
  font-weight: 500;
  cursor: pointer;
}
</style>
