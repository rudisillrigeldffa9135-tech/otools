<script setup lang="ts">
import type { PreviewKind } from '../utils'
import { copyText } from '@/utils/common'
import { formatBytes } from '../utils'

const props = defineProps<{
  name: string
  size: number
  kind: PreviewKind
  previewUrl: string
  downloadUrl: string
  textContent: string
  loading: boolean
}>()

const open = defineModel<boolean>({ required: true })

function triggerDownload() {
  if (!props.downloadUrl)
    return
  // #ifdef H5
  const a = document.createElement('a')
  a.href = props.downloadUrl
  a.download = props.name
  a.target = '_blank'
  a.rel = 'noopener'
  document.body.appendChild(a)
  a.click()
  a.remove()
  // #endif
  // #ifndef H5
  copyText(props.downloadUrl)
  // #endif
}
</script>

<template>
  <wd-popup
    v-model="open" position="center" :z-index="1000" closable
    custom-style="width: 94vw; max-width: 780px; border-radius: 16px;"
  >
    <view class="ot-dp">
      <view class="flex items-center gap-2 pr-8">
        <text class="min-w-0 flex-1 truncate text-15px text-main font-600">{{ name }}</text>
        <text class="shrink-0 text-12px text-muted">{{ formatBytes(size) }}</text>
      </view>

      <view class="ot-dp__body mt-3">
        <view v-if="loading" class="py-16 text-center text-13px text-muted">
          加载预览中…
        </view>
        <template v-else-if="kind === 'image'">
          <!-- #ifdef H5 -->
          <img :src="previewUrl" :alt="name" class="mx-auto block max-h-[65vh] max-w-full rounded-8px object-contain">
          <!-- #endif -->
          <!-- #ifndef H5 -->
          <image :src="previewUrl" mode="aspectFit" class="h-360px w-full" />
          <!-- #endif -->
        </template>
        <template v-else-if="kind === 'video'">
          <!-- #ifdef H5 -->
          <video :src="previewUrl" controls autoplay playsinline class="max-h-[65vh] w-full rounded-8px bg-black" />
          <!-- #endif -->
          <!-- #ifndef H5 -->
          <video :src="previewUrl" controls class="h-260px w-full rounded-8px" />
          <!-- #endif -->
        </template>
        <template v-else-if="kind === 'audio'">
          <view class="py-6">
            <!-- #ifdef H5 -->
            <component :is="'audio'" :src="previewUrl" controls autoplay class="w-full" />
            <!-- #endif -->
            <!-- #ifndef H5 -->
            <view class="text-center text-13px text-muted">
              请下载或复制直链后播放音频
            </view>
            <!-- #endif -->
          </view>
        </template>
        <template v-else-if="kind === 'pdf'">
          <!-- #ifdef H5 -->
          <iframe :src="previewUrl" class="h-[65vh] w-full rounded-8px border-none bg-white" />
          <!-- #endif -->
          <!-- #ifndef H5 -->
          <view class="py-10 text-center text-13px text-muted">
            小程序暂不支持内嵌 PDF 预览，请点击下方下载或复制链接。
          </view>
          <!-- #endif -->
        </template>
        <template v-else-if="kind === 'text'">
          <scroll-view scroll-y class="max-h-[60vh] rounded-10px bg-[var(--ot-fill)] p-3">
            <text class="ot-mono whitespace-pre-wrap break-all text-12px text-main leading-20px" selectable user-select>{{ textContent }}</text>
          </scroll-view>
        </template>
        <template v-else>
          <view class="py-10 text-center text-13px text-muted">
            该格式暂不支持在线预览，请下载后查看。
          </view>
        </template>
      </view>

      <view class="mt-4 flex flex-wrap justify-end gap-2">
        <wd-button v-if="kind === 'text' && textContent" size="small" type="info" plain @click="copyText(textContent)">
          复制内容
        </wd-button>
        <wd-button size="small" @click="triggerDownload">
          下载文件
        </wd-button>
      </view>
    </view>
  </wd-popup>
</template>

<style lang="scss" scoped>
.ot-dp {
  box-sizing: border-box;
  padding: 18px 20px;
  background: var(--ot-card);
  color: var(--ot-text);
}
</style>
