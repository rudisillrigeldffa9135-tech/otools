<script lang="ts" setup>
import type { HospitalAttachment } from '../types'
import { fetchHospitalImageObjectUrl } from '@/api/hospital'
import { toast } from '@/utils/common'
import { formatBytes } from '../image-compress'

const props = defineProps<{
  attachments?: HospitalAttachment[]
}>()

const urlCache = reactive<Record<string, string>>({})
const loadingKey = ref<string | null>(null)

async function handlePreview(att: HospitalAttachment) {
  try {
    let url = urlCache[att.key]
    if (!url) {
      loadingKey.value = att.key
      url = await fetchHospitalImageObjectUrl(att.key, att.mime)
      urlCache[att.key] = url
    }
    uni.previewImage({
      urls: [url],
      current: url,
    })
  }
  catch (e: any) {
    toast(e?.message || '图片加载失败')
  }
  finally {
    loadingKey.value = null
  }
}

onUnmounted(() => {
  // #ifdef H5
  Object.values(urlCache).forEach((u) => {
    if (u.startsWith('blob:'))
      URL.revokeObjectURL(u)
  })
  // #endif
})
</script>

<template>
  <view v-if="attachments && attachments.length > 0" class="flex flex-wrap gap-1.5 pt-1">
    <view
      v-for="(att, idx) in attachments"
      :key="att.key"
      class="flex cursor-pointer items-center gap-1 border border-line rounded-8px bg-fill px-2 py-1 text-11px text-main hover:border-primary"
      @click.stop="handlePreview(att)"
    >
      <view class="i-carbon-image text-13px text-primary" />
      <text>{{ loadingKey === att.key ? '加载中...' : `照片 ${idx + 1}` }}</text>
      <text class="text-10px text-muted">({{ formatBytes(att.size) }})</text>
    </view>
  </view>
</template>
