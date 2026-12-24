<script setup lang="ts">
import type { Tool } from '@/tools/types'
import { useToolStore } from '@/store/tool'
import { getCategory } from '@/tools/categories'

const props = defineProps<{ tool: Tool }>()

const toolStore = useToolStore()
const color = computed(() => getCategory(props.tool.category).color)

/** 收藏按钮在链接内，H5 需阻止链接跳转 */
function toggleFav(e?: Event) {
  e?.preventDefault?.()
  toolStore.toggleFavorite(props.tool.id)
}
</script>

<template>
  <ot-link :to="tool.path" class="ot-tool-card" hover-class="is-hover">
    <view class="flex items-start justify-between">
      <view class="ot-tool-card__icon" :style="{ color, backgroundColor: `${color}1a` }">
        <view :class="tool.icon" class="text-16px" />
      </view>
      <view
        class="ot-tool-card__fav"
        :class="toolStore.isFavorite(tool.id) ? 'i-carbon-star-filled text-amber-400' : 'i-carbon-star text-muted'"
        @click.stop="toggleFav"
      />
    </view>
    <view class="mt-2 flex items-center gap-1">
      <text class="truncate text-13px text-main font-600">{{ tool.name }}</text>
      <text v-if="tool.isNew" class="ot-tool-card__new">NEW</text>
    </view>
    <view class="ot-ellipsis-2 mt-0.5 text-11px text-muted leading-15px">
      {{ tool.desc }}
    </view>
  </ot-link>
</template>

<style lang="scss" scoped>
.ot-tool-card {
  display: block;
  box-sizing: border-box;
  height: 100%;
  padding: 10px;
  border-radius: 10px;
  background: var(--ot-card);
  border: 1px solid var(--ot-border);
  cursor: pointer;
  transition:
    transform 0.15s,
    box-shadow 0.15s,
    border-color 0.15s;

  /* #ifdef H5 */
  &:hover {
    transform: translateY(-2px);
    border-color: color-mix(in srgb, var(--wot-color-theme) 35%, var(--ot-border));
    box-shadow: var(--ot-shadow);
  }
  /* #endif */

  &.is-hover {
    opacity: 0.85;
  }
}

.ot-tool-card__icon {
  width: 30px;
  height: 30px;
  border-radius: 8px;
  display: flex;
  align-items: center;
  justify-content: center;
}

.ot-tool-card__fav {
  font-size: 15px;
  padding: 1px;
}

.ot-tool-card__new {
  flex-shrink: 0;
  font-size: 10px;
  line-height: 14px;
  padding: 0 4px;
  border-radius: 4px;
  color: #fff;
  background: #ef4444;
}
</style>
