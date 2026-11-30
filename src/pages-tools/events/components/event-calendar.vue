<script lang="ts" setup>
import type { EventCategory, EventRecord } from '../types'
import { buildDayEventsMap, formatYmd, todayYmd } from '../calc'

const props = defineProps<{
  categories: EventCategory[]
  records: EventRecord[]
}>()

const emit = defineEmits<{
  (e: 'select', id: number): void
}>()

const monthYear = ref(new Date().getFullYear())
const monthIdx = ref(new Date().getMonth())

const catMap = computed(() => new Map(props.categories.map(c => [c.id, c])))
const dayEventsMap = computed(() => buildDayEventsMap(props.records))

const heatmapWeeks = computed(() => {
  const now = new Date()
  const todayUtc = Date.UTC(now.getFullYear(), now.getMonth(), now.getDate())
  const dow = new Date(todayUtc).getUTCDay()
  const endSunday = todayUtc + (6 - dow) * 86400000
  const startMs = endSunday - 52 * 7 * 86400000 + 86400000

  const weeks: Array<Array<{ key: string, count: number }>> = []
  let cursor = startMs
  for (let w = 0; w < 52; w++) {
    const week: Array<{ key: string, count: number }> = []
    for (let d = 0; d < 7; d++) {
      const key = formatYmd(cursor)
      week.push({ key, count: dayEventsMap.value.get(key)?.length || 0 })
      cursor += 86400000
    }
    weeks.push(week)
  }
  return weeks
})

const monthCells = computed(() => {
  const firstDay = new Date(monthYear.value, monthIdx.value, 1)
  const offset = firstDay.getDay()
  const days = new Date(monthYear.value, monthIdx.value + 1, 0).getDate()
  const cells: Array<{ key: string, day: number | null, events: EventRecord[] }> = []

  for (let i = 0; i < offset; i++) {
    cells.push({ key: `empty-${i}`, day: null, events: [] })
  }
  for (let d = 1; d <= days; d++) {
    const key = `${monthYear.value}-${String(monthIdx.value + 1).padStart(2, '0')}-${String(d).padStart(2, '0')}`
    cells.push({ key, day: d, events: dayEventsMap.value.get(key) || [] })
  }
  return cells
})

const todayKey = todayYmd()

function shiftMonth(dir: -1 | 1) {
  const d = new Date(monthYear.value, monthIdx.value + dir, 1)
  monthYear.value = d.getFullYear()
  monthIdx.value = d.getMonth()
}

function resetMonth() {
  const now = new Date()
  monthYear.value = now.getFullYear()
  monthIdx.value = now.getMonth()
}

function heatClass(count: number) {
  if (count === 0)
    return 'bg-page border-base/60'
  if (count === 1)
    return 'bg-emerald-500/35 border-emerald-500/40'
  if (count === 2)
    return 'bg-emerald-500/65 border-emerald-500/65'
  return 'bg-emerald-500 border-emerald-400'
}
</script>

<template>
  <view class="space-y-4">
    <!-- Annual Heatmap -->
    <view class="border-base border rounded-xl bg-card p-3 sm:p-4">
      <view class="mb-2.5 flex items-center justify-between">
        <text class="text-12px text-main font-600">近一年事件活跃热力图</text>
        <view class="flex items-center gap-1 text-10px text-muted">
          <text>少</text>
          <view class="border-base/60 bg-page h-2.5 w-2.5 border rounded-sm" />
          <view class="h-2.5 w-2.5 rounded-sm bg-emerald-500/35" />
          <view class="h-2.5 w-2.5 rounded-sm bg-emerald-500/65" />
          <view class="h-2.5 w-2.5 rounded-sm bg-emerald-500" />
          <text>多</text>
        </view>
      </view>
      <scroll-view scroll-x class="w-full whitespace-nowrap">
        <view class="inline-flex gap-1 pb-1">
          <view v-for="(week, wi) in heatmapWeeks" :key="wi" class="flex flex-col gap-1">
            <view
              v-for="cell in week"
              :key="cell.key"
              class="h-3 w-3 border rounded-2px"
              :class="heatClass(cell.count)"
            />
          </view>
        </view>
      </scroll-view>
    </view>

    <!-- Monthly Calendar -->
    <view class="border-base border rounded-xl bg-card p-3 sm:p-4">
      <view class="mb-3 flex items-center justify-between">
        <text class="text-14px text-main font-600">{{ monthYear }} 年 {{ monthIdx + 1 }} 月</text>
        <view class="flex items-center gap-1.5">
          <view class="border-base cursor-pointer border rounded-lg p-1 text-muted hover:text-main" @click="shiftMonth(-1)">
            <view class="i-carbon-chevron-left text-14px" />
          </view>
          <view class="border-base cursor-pointer border rounded-lg px-2.5 py-1 text-11px text-muted hover:text-main" @click="resetMonth">
            本月
          </view>
          <view class="border-base cursor-pointer border rounded-lg p-1 text-muted hover:text-main" @click="shiftMonth(1)">
            <view class="i-carbon-chevron-right text-14px" />
          </view>
        </view>
      </view>

      <view class="grid grid-cols-7 mb-1.5 gap-1 text-center text-11px text-muted">
        <view v-for="w in ['日', '一', '二', '三', '四', '五', '六']" :key="w" class="py-1">
          {{ w }}
        </view>
      </view>

      <view class="grid grid-cols-7 gap-1">
        <view
          v-for="cell in monthCells"
          :key="cell.key"
          class="min-h-72px min-w-0 overflow-hidden border rounded-lg p-1"
          :class="cell.day
            ? (cell.key === todayKey ? 'border-primary bg-primary/5' : 'border-base/60 bg-page/40')
            : 'border-transparent bg-transparent'"
        >
          <template v-if="cell.day">
            <text
              class="mb-1 block text-11px"
              :class="cell.key === todayKey ? 'text-primary font-700' : 'text-muted'"
            >
              {{ cell.day }}
            </text>
            <view class="space-y-1">
              <view
                v-for="ev in cell.events.slice(0, 3)"
                :key="ev.id"
                class="cursor-pointer truncate rounded px-1 py-0.5 text-10px text-white font-500"
                :style="{ backgroundColor: catMap.get(ev.categoryId)?.color || '#3b82f6' }"
                @click="emit('select', ev.id)"
              >
                {{ ev.title }}
              </view>
              <text v-if="cell.events.length > 3" class="block text-center text-10px text-muted">
                +{{ cell.events.length - 3 }}
              </text>
            </view>
          </template>
        </view>
      </view>
    </view>
  </view>
</template>
