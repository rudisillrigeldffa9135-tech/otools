<script setup lang="ts">
// 工具页统一外壳：根据当前路由自动识别工具，展示标题 / 描述 / 收藏，并记录最近使用
import { useToolStore } from '@/store/tool'
import { getCategory } from '@/tools/categories'
import { getToolByPath } from '@/tools/registry'
import { currRoute } from '@/utils'

/** 内容区最大宽度，编辑器类工具可以放宽 */
const props = withDefaults(defineProps<{ maxWidth?: number }>(), { maxWidth: 960 })

const toolStore = useToolStore()
const path = ref('')

onLoad(() => {
  path.value = currRoute().path
  const tool = getToolByPath(path.value)
  if (tool) {
    toolStore.addRecent(tool.id)
    uni.setNavigationBarTitle({ title: tool.name })
  }
})

const tool = computed(() => getToolByPath(path.value))
const color = computed(() => (tool.value ? getCategory(tool.value.category).color : ''))

// #ifdef H5
/** 在新标签页再开一份当前工具，方便多个页面同时操作 */
function openInNewTab() {
  window.open(location.href, '_blank', 'noopener')
}
// #endif
</script>

<template>
  <view class="ot-container pb-5 pt-2 md:pt-3" :style="{ maxWidth: `${props.maxWidth}px` }">
    <view v-if="tool" class="mb-2 flex items-center gap-2">
      <view class="ot-tool-layout__icon" :style="{ color, backgroundColor: `${color}1a` }">
        <view :class="tool.icon" class="text-17px" />
      </view>
      <view class="min-w-0 flex-1">
        <view class="flex items-center gap-1.5">
          <text class="truncate text-14px text-main font-600 md:text-15px">{{ tool.name }}</text>
        </view>
        <view class="truncate text-11px text-muted leading-15px">
          {{ tool.desc }}
        </view>
      </view>
      <!-- #ifdef H5 -->
      <view class="i-carbon-launch shrink-0 cursor-pointer p-1 text-16px text-muted hover:text-[var(--wot-color-theme)]" title="在新标签页中打开" @click="openInNewTab" />
      <!-- #endif -->
      <view
        class="shrink-0 cursor-pointer p-1 text-18px"
        :class="toolStore.isFavorite(tool.id) ? 'i-carbon-star-filled text-amber-400' : 'i-carbon-star text-muted'"
        @click="toolStore.toggleFavorite(tool.id)"
      />
    </view>
    <view class="flex flex-col gap-2">
      <slot />
    </view>
  </view>
</template>

<style lang="scss" scoped>
.ot-tool-layout__icon {
  flex-shrink: 0;
  width: 30px;
  height: 30px;
  border-radius: 8px;
  display: flex;
  align-items: center;
  justify-content: center;
}
</style>
