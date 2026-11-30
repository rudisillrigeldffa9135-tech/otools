<script lang="ts" setup>
import type { EventCategory, EventRecord } from '../types'
import { buildTimelineWindow, calcDurationDays, parseDateYmd } from '../calc'

const props = defineProps<{
  categories: EventCategory[]
  records: EventRecord[]
}>()

const emit = defineEmits<{
  (e: 'select', id: number): void
}>()

const mode = ref<'swimlane' | 'feed'>('swimlane')
const zoom = ref<'year' | 'quarter' | 'month'>('year')
const anchorYear = ref(new Date().getFullYear())
const anchorMonth = ref(new Date().getMonth())

const win = computed(() => buildTimelineWindow(anchorYear.value, anchorMonth.value, zoom.value))
const catMap = computed(() => new Map(props.categories.map(c => [c.id, c])))

const visibleLanes = computed(() =>
  props.categories.filter(c => props.records.some(r => r.categoryId === c.id) || props.categories.length <= 6),
)

function shiftWindow(dir: -1 | 1) {
  if (zoom.value === 'year') {
    anchorYear.value += dir
  }
  else if (zoom.value === 'quarter') {
    const m = anchorMonth.value + dir * 3
    const d = new Date(anchorYear.value, m, 1)
    anchorYear.value = d.getFullYear()
    anchorMonth.value = d.getMonth()
  }
  else {
    const d = new Date(anchorYear.value, anchorMonth.value + dir, 1)
    anchorYear.value = d.getFullYear()
    anchorMonth.value = d.getMonth()
  }
}

function resetToday() {
  const now = new Date()
  anchorYear.value = now.getFullYear()
  anchorMonth.value = now.getMonth()
}

function laneEvents(catId: number) {
  const { startMs, endMs } = win.value
  const span = endMs - startMs
  return props.records
    .filter((r) => {
      if (r.categoryId !== catId)
        return false
      const s = parseDateYmd(r.startDate)
      const e = r.endDate ? parseDateYmd(r.endDate) + 86400000 : s
      return e >= startMs && s <= endMs
    })
    .map((r) => {
      const s = parseDateYmd(r.startDate)
      const e = r.endDate ? parseDateYmd(r.endDate) + 86400000 : s
      const clampedS = Math.max(s, startMs)
      const clampedE = Math.min(e, endMs)
      const leftPct = ((clampedS - startMs) / span) * 100
      const widthPct = r.endDate ? Math.max(((clampedE - clampedS) / span) * 100, 1.5) : 0
      return {
        record: r,
        leftPct,
        widthPct: Math.min(widthPct, 100 - leftPct),
        isRange: Boolean(r.endDate),
      }
    })
}
</script>

<template>
  <view class="space-y-3">
    <!-- Controls -->
    <view class="border-base flex flex-wrap items-center justify-between gap-2 border rounded-xl bg-card px-3 py-2">
      <view class="flex items-center gap-1.5">
        <view
          class="border-base cursor-pointer border rounded-lg p-1.5 text-muted hover:text-main"
          @click="shiftWindow(-1)"
        >
          <view class="i-carbon-chevron-left text-14px" />
        </view>
        <text class="min-w-96px text-center text-13px text-main font-600">{{ win.label }}</text>
        <view
          class="border-base cursor-pointer border rounded-lg p-1.5 text-muted hover:text-main"
          @click="shiftWindow(1)"
        >
          <view class="i-carbon-chevron-right text-14px" />
        </view>
        <view
          class="border-base cursor-pointer border rounded-lg px-2 py-1 text-11px text-muted hover:text-main"
          @click="resetToday"
        >
          今天
        </view>
      </view>

      <view class="flex items-center gap-2">
        <view v-if="mode === 'swimlane'" class="border-base bg-page flex border rounded-lg p-0.5 text-11px">
          <view
            v-for="z in (['year', 'quarter', 'month'] as const)"
            :key="z"
            class="cursor-pointer rounded-md px-2 py-1"
            :class="zoom === z ? 'bg-primary text-white font-600' : 'text-muted'"
            @click="zoom = z"
          >
            {{ z === 'year' ? '年' : z === 'quarter' ? '季' : '月' }}
          </view>
        </view>

        <view class="border-base bg-page flex border rounded-lg p-0.5 text-11px">
          <view
            class="cursor-pointer rounded-md px-2.5 py-1"
            :class="mode === 'swimlane' ? 'bg-card text-main font-600' : 'text-muted'"
            @click="mode = 'swimlane'"
          >
            泳道对比
          </view>
          <view
            class="cursor-pointer rounded-md px-2.5 py-1"
            :class="mode === 'feed' ? 'bg-card text-main font-600' : 'text-muted'"
            @click="mode = 'feed'"
          >
            时间流
          </view>
        </view>
      </view>
    </view>

    <!-- Swimlane View -->
    <view v-if="mode === 'swimlane'" class="border-base border rounded-xl bg-card p-3 sm:p-4">
      <scroll-view scroll-x class="w-full">
        <view class="min-w-460px">
          <view class="border-base mb-2 flex border-b pb-2">
            <view class="w-28 shrink-0 text-11px text-muted font-600 sm:w-34">
              记录项目泳道
            </view>
            <view class="relative mx-2 h-4 flex-1">
              <text
                v-for="(t, i) in win.ticks"
                :key="i"
                class="absolute top-0 whitespace-nowrap text-10px text-muted -translate-x-1/2"
                :style="{ left: `${t.pct}%` }"
              >
                {{ t.label }}
              </text>
            </view>
          </view>

          <view v-if="visibleLanes.length === 0" class="py-10 text-center text-12px text-muted">
            暂无记录项目
          </view>

          <view v-else class="space-y-2.5">
            <view
              v-for="cat in visibleLanes"
              :key="cat.id"
              class="border-base/60 bg-page/50 flex items-center border rounded-lg px-2 py-2"
            >
              <view class="w-26 flex shrink-0 items-center gap-1.5 pr-2 sm:w-32">
                <view :class="cat.icon" class="shrink-0 text-15px" :style="{ color: cat.color }" />
                <text class="truncate text-12px text-main font-500">{{ cat.name }}</text>
              </view>

              <view class="border-base/40 relative mx-2 h-8 flex-1 overflow-hidden border rounded bg-card/60">
                <view
                  v-for="(t, i) in win.ticks"
                  :key="i"
                  class="bg-base/40 absolute inset-y-0 w-1px"
                  :style="{ left: `${t.pct}%` }"
                />

                <template v-for="item in laneEvents(cat.id)" :key="item.record.id">
                  <view
                    v-if="item.isRange"
                    class="absolute top-1 h-6 flex cursor-pointer items-center truncate rounded px-1.5 text-10px text-white font-500"
                    :style="{
                      left: `${item.leftPct}%`,
                      width: `${item.widthPct}%`,
                      backgroundColor: cat.color,
                    }"
                    @click="emit('select', item.record.id)"
                  >
                    <text class="truncate">{{ item.record.title }}</text>
                  </view>
                  <view
                    v-else
                    class="absolute top-1/2 z-10 h-3.5 w-3.5 cursor-pointer border-2 border-card rounded-full -translate-x-1/2 -translate-y-1/2"
                    :style="{ left: `${item.leftPct}%`, backgroundColor: cat.color }"
                    @click="emit('select', item.record.id)"
                  />
                </template>
              </view>
            </view>
          </view>
        </view>
      </scroll-view>
    </view>

    <!-- Chronological Feed -->
    <view v-else class="border-base border rounded-xl bg-card p-4">
      <view v-if="records.length === 0" class="py-10 text-center text-12px text-muted">
        当前筛选条件下暂无事件记录
      </view>
      <view v-else class="border-base ml-2 border-l-2 pl-4 space-y-3">
        <view
          v-for="rec in records"
          :key="rec.id"
          class="border-base bg-page/50 relative cursor-pointer border rounded-xl p-3"
          @click="emit('select', rec.id)"
        >
          <view
            class="absolute top-4 h-3 w-3 border-2 border-card rounded-full -left-23px"
            :style="{ backgroundColor: catMap.get(rec.categoryId)?.color || '#3b82f6' }"
          />
          <view class="flex flex-wrap items-center justify-between gap-2">
            <view class="flex items-center gap-2">
              <text
                class="rounded px-1.5 py-0.5 text-10px font-500"
                :style="{
                  backgroundColor: `${catMap.get(rec.categoryId)?.color || '#3b82f6'}20`,
                  color: catMap.get(rec.categoryId)?.color || '#3b82f6',
                }"
              >
                {{ catMap.get(rec.categoryId)?.name || '事件' }}
              </text>
              <text class="text-13px text-main font-600">{{ rec.title }}</text>
            </view>
            <text class="text-11px text-muted">
              {{ rec.startDate }}{{ rec.endDate ? ` ~ ${rec.endDate}` : '' }}
              {{ calcDurationDays(rec.startDate, rec.endDate) ? `(${calcDurationDays(rec.startDate, rec.endDate)}天)` : '' }}
            </text>
          </view>
          <text v-if="rec.notes" class="line-clamp-2 mt-1.5 block text-12px text-muted">
            {{ rec.notes }}
          </text>
        </view>
      </view>
    </view>
  </view>
</template>
