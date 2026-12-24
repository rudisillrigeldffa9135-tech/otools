<script setup lang="ts">
import type { MemoHeatmapDay } from '../types'
import dayjs from 'dayjs'

const props = defineProps<{
  heatmap: MemoHeatmapDay[]
  selectedDay: string
}>()

const emit = defineEmits<{
  select: [day: string]
}>()

const countMap = computed(() => {
  const map = new Map<string, number>()
  for (const h of props.heatmap)
    map.set(h.day, h.count)
  return map
})

/** 近 12 周（84 天）按列排列，每列 7 天 */
const weeks = computed(() => {
  const today = dayjs()
  const totalDays = 84
  const start = today.subtract(totalDays - 1, 'day')
  const cols: { day: string, count: number, level: number }[][] = []
  let col: { day: string, count: number, level: number }[] = []

  for (let i = 0; i < totalDays; i++) {
    const d = start.add(i, 'day')
    const ymd = d.format('YYYY-MM-DD')
    const count = countMap.value.get(ymd) || 0
    const level = count === 0 ? 0 : (count === 1 ? 1 : (count <= 3 ? 2 : (count <= 5 ? 3 : 4)))
    col.push({ day: ymd, count, level })
    if (col.length === 7) {
      cols.push(col)
      col = []
    }
  }
  if (col.length)
    cols.push(col)
  return cols
})

const LEVEL_COLORS = [
  'var(--ot-fill)',
  '#bbf7d0',
  '#4ade80',
  '#16a34a',
  '#166534',
]

function onTap(day: string) {
  emit('select', props.selectedDay === day ? '' : day)
}
</script>

<template>
  <view class="box-border w-full overflow-hidden">
    <view class="mb-2 flex items-center justify-between text-11px text-muted">
      <text>近 12 周活跃度</text>
      <text v-if="selectedDay" class="cursor-pointer text-emerald-600 font-500" @click="emit('select', '')">
        {{ selectedDay }} ×
      </text>
    </view>

    <view class="grid grid-cols-12 gap-3px">
      <view v-for="(col, ci) in weeks" :key="ci" class="flex flex-col gap-3px">
        <view
          v-for="cell in col"
          :key="cell.day"
          class="aspect-square w-full cursor-pointer rounded-3px transition"
          :style="{
            backgroundColor: LEVEL_COLORS[cell.level],
            outline: selectedDay === cell.day ? '2px solid #059669' : 'none',
            outlineOffset: '1px',
          }"
          :title="`${cell.day}: ${cell.count} 条`"
          @click="onTap(cell.day)"
        />
      </view>
    </view>

    <view class="mt-2 flex items-center justify-end gap-1 text-10px text-muted">
      <text>少</text>
      <view
        v-for="(c, i) in LEVEL_COLORS"
        :key="i"
        class="h-8px w-8px rounded-2px"
        :style="{ backgroundColor: c }"
      />
      <text>多</text>
    </view>
  </view>
</template>
