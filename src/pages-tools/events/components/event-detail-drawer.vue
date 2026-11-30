<script lang="ts" setup>
import type {
  ChecklistItem,
  EventCategory,
  EventContext,
  EventFieldDefinition,
  EventRecord,
  EventRelationType,
} from '../types'
import {
  createEventRelation,
  deleteEventRecord,
  deleteEventRelation,
  getEventRecordContext,
  updateEventRecord,
} from '@/api/events'
import { toast } from '@/utils/common'
import { calcDurationDays } from '../calc'

const props = defineProps<{
  recordId: number | null
  categories: EventCategory[]
  records: EventRecord[]
}>()

const emit = defineEmits<{
  (e: 'close'): void
  (e: 'edit', record: EventRecord): void
  (e: 'selectRecord', id: number): void
  (e: 'changed'): void
}>()

const context = ref<EventContext | null>(null)
const showRelForm = ref(false)
const relTargetIdx = ref(0)
const relTypeIdx = ref(0)
const relNote = ref('')

const RELATION_OPTIONS: Array<{ value: EventRelationType, label: string }> = [
  { value: 'related', label: '相关事件' },
  { value: 'caused_by', label: '诱因/前因' },
  { value: 'follow_up', label: '后续/复查' },
]

async function loadContext(id: number) {
  try {
    context.value = await getEventRecordContext(id, 7)
  }
  catch {
    context.value = null
  }
}

watch(
  () => props.recordId,
  (id) => {
    showRelForm.value = false
    if (id)
      loadContext(id)
    else context.value = null
  },
  { immediate: true },
)

const record = computed(() => {
  if (!props.recordId)
    return null
  if (context.value?.record.id === props.recordId)
    return context.value.record
  return props.records.find(r => r.id === props.recordId) || null
})

const category = computed(() =>
  record.value ? props.categories.find(c => c.id === record.value!.categoryId) : undefined,
)

const catMap = computed(() => new Map(props.categories.map(c => [c.id, c])))
const otherRecords = computed(() => props.records.filter(r => r.id !== props.recordId))

function formatVal(field: EventFieldDefinition, val: unknown): string {
  if (val === null || val === undefined || val === '')
    return '-'
  if (field.type === 'number')
    return `${val}${field.unit || ''}`
  if (field.type === 'boolean')
    return val ? '是' : '否'
  if (field.type === 'rating')
    return `${val} / ${field.max || 5}`
  if (field.type === 'select')
    return (field.options || []).find(o => o.value === val)?.label || String(val)
  if (field.type === 'multi_select') {
    const vals = Array.isArray(val) ? (val as string[]) : []
    return vals.map(v => (field.options || []).find(o => o.value === v)?.label || v).join(', ') || '-'
  }
  return String(val)
}

async function toggleChecklist(fieldKey: string, itemId: string) {
  if (!record.value)
    return
  const items = Array.isArray(record.value.payload[fieldKey])
    ? (record.value.payload[fieldKey] as ChecklistItem[])
    : []
  const next = items.map(it => (it.id === itemId ? { ...it, done: !it.done } : it))
  await updateEventRecord(record.value.id, {
    payload: { ...record.value.payload, [fieldKey]: next },
  })
  await loadContext(record.value.id)
  emit('changed')
}

async function handleDelete() {
  if (!record.value)
    return
  uni.showModal({
    title: '确认删除',
    content: `确定要删除「${record.value.title}」吗？`,
    success: async (res) => {
      if (!res.confirm || !record.value)
        return
      await deleteEventRecord(record.value.id)
      toast('已删除')
      emit('changed')
      emit('close')
    },
  })
}

async function addRelation() {
  if (!record.value || otherRecords.value.length === 0)
    return
  const target = otherRecords.value[relTargetIdx.value]
  if (!target)
    return
  await createEventRelation({
    sourceRecordId: record.value.id,
    targetRecordId: target.id,
    relationType: RELATION_OPTIONS[relTypeIdx.value].value,
    note: relNote.value.trim(),
  })
  relNote.value = ''
  showRelForm.value = false
  await loadContext(record.value.id)
}

async function removeRelation(relId: number) {
  if (!record.value)
    return
  await deleteEventRelation(relId)
  await loadContext(record.value.id)
}
</script>

<template>
  <wd-popup
    :model-value="Boolean(recordId && record)"
    position="right"
    :z-index="1050"
    custom-style="width: min(92vw, 440px); height: 100vh; overflow: hidden;"
    @close="emit('close')"
  >
    <view v-if="record" class="ot-ev-drawer border-base h-full w-full flex flex-col border-l bg-card text-main">
      <!-- Header -->
      <view class="border-base flex shrink-0 items-center justify-between border-b px-4 py-3">
        <view class="min-w-0 flex items-center gap-2">
          <view
            v-if="category"
            class="h-7 w-7 flex shrink-0 items-center justify-center rounded-lg"
            :style="{ backgroundColor: `${category.color}20` }"
          >
            <view :class="category.icon" class="text-15px" :style="{ color: category.color }" />
          </view>
          <view class="min-w-0">
            <text class="block text-11px text-muted">{{ category?.name || '事件' }}</text>
            <text class="block truncate text-14px text-main font-600">{{ record.title }}</text>
          </view>
        </view>
        <view class="flex shrink-0 items-center gap-2">
          <view class="i-carbon-edit cursor-pointer p-1 text-16px text-muted hover:text-main" @click="emit('edit', record)" />
          <view class="i-carbon-trash-can cursor-pointer p-1 text-16px text-muted hover:text-red-500" @click="handleDelete" />
          <view class="i-carbon-close cursor-pointer p-1 text-18px text-muted hover:text-main" @click="emit('close')" />
        </view>
      </view>

      <!-- Body -->
      <scroll-view scroll-y class="ot-ev-drawer__scroll">
        <view class="box-border p-4 pb-safe space-y-4">
          <view class="border-base bg-page/60 border rounded-lg p-3 text-12px space-y-1.5">
            <view class="flex items-center justify-between">
              <text class="text-main">
                {{ record.startDate }}{{ record.startTime ? ` ${record.startTime}` : '' }}
                {{ record.endDate ? ` ~ ${record.endDate}` : '' }}
              </text>
              <text
                v-if="calcDurationDays(record.startDate, record.endDate)"
                class="rounded bg-primary/15 px-1.5 py-0.5 text-11px text-primary font-500"
              >
                共 {{ calcDurationDays(record.startDate, record.endDate) }} 天
              </text>
            </view>
            <text v-if="record.location" class="block text-muted">地点：{{ record.location }}</text>
            <view v-if="record.tags.length > 0" class="flex flex-wrap gap-1 pt-1">
              <text v-for="t in record.tags" :key="t" class="rounded bg-card px-2 py-0.5 text-11px text-muted">
                #{{ t }}
              </text>
            </view>
          </view>

          <!-- Fields -->
          <view v-if="category && category.fieldsSchema.length > 0" class="space-y-2">
            <text class="block text-12px text-muted font-600">记录详情</text>
            <view v-for="field in category.fieldsSchema" :key="field.key">
              <view
                v-if="field.type === 'checklist'"
                class="border-base bg-page/40 border rounded-lg p-2.5 space-y-1.5"
              >
                <text class="block text-12px text-muted">{{ field.label }}</text>
                <view
                  v-for="it in (Array.isArray(record.payload[field.key]) ? (record.payload[field.key] as ChecklistItem[]) : [])"
                  :key="it.id"
                  class="flex cursor-pointer items-center gap-2 text-12px"
                  @click="toggleChecklist(field.key, it.id)"
                >
                  <view :class="it.done ? 'i-carbon-checkbox-checked-filled text-primary' : 'i-carbon-checkbox text-muted'" class="text-15px" />
                  <text :class="it.done ? 'line-through text-muted' : 'text-main'">{{ it.text }}</text>
                </view>
              </view>
              <view v-else class="border-base/50 flex items-start justify-between gap-3 border-b pb-2 text-12px">
                <text class="shrink-0 text-muted">{{ field.label }}</text>
                <text class="text-right text-main">{{ formatVal(field, record.payload[field.key]) }}</text>
              </view>
            </view>
          </view>

          <view v-if="record.notes" class="space-y-1">
            <text class="block text-12px text-muted font-600">补充备注</text>
            <view class="border-base bg-page/40 whitespace-pre-wrap border rounded-lg p-3 text-12px text-main">
              {{ record.notes }}
            </view>
          </view>

          <!-- Explicit Relations -->
          <view class="border-base border-t pt-3 space-y-2">
            <view class="flex items-center justify-between">
              <text class="text-12px text-main font-600">显式事件关联</text>
              <text class="cursor-pointer text-11px text-primary" @click="showRelForm = !showRelForm">
                + 添加关联
              </text>
            </view>

            <view v-if="showRelForm && otherRecords.length > 0" class="border-base bg-page border rounded-lg p-2.5 text-12px space-y-2">
              <picker
                mode="selector"
                :range="otherRecords.map(r => `[${r.startDate}] ${r.title}`)"
                :value="relTargetIdx"
                @change="(e: any) => { relTargetIdx = Number(e.detail?.value ?? 0) }"
              >
                <view class="border-base flex items-center justify-between border rounded bg-card px-2 py-1.5 text-12px text-main">
                  <text class="truncate">{{ otherRecords[relTargetIdx]?.title }}</text>
                  <view class="i-carbon-chevron-down text-12px text-muted" />
                </view>
              </picker>
              <picker
                mode="selector"
                :range="RELATION_OPTIONS.map(o => o.label)"
                :value="relTypeIdx"
                @change="(e: any) => { relTypeIdx = Number(e.detail?.value ?? 0) }"
              >
                <view class="border-base flex items-center justify-between border rounded bg-card px-2 py-1.5 text-12px text-main">
                  <text>{{ RELATION_OPTIONS[relTypeIdx].label }}</text>
                  <view class="i-carbon-chevron-down text-12px text-muted" />
                </view>
              </picker>
              <input
                v-model="relNote"
                class="border-base box-border w-full border rounded bg-card px-2 py-1.5 text-12px text-main"
                placeholder="关联说明(可选)"
              >
              <view class="flex justify-end gap-2">
                <text class="cursor-pointer text-muted" @click="showRelForm = false">取消</text>
                <text class="cursor-pointer rounded bg-primary px-2.5 py-1 text-white" @click="addRelation">确认</text>
              </view>
            </view>

            <view v-if="context?.relations.length" class="space-y-1.5">
              <view
                v-for="item in context.relations"
                :key="item.relation.id"
                class="border-base bg-page/50 flex items-center justify-between border rounded-lg px-2.5 py-1.5 text-12px"
              >
                <view class="min-w-0 flex-1 cursor-pointer" @click="emit('selectRecord', item.relatedRecord.id)">
                  <text class="block truncate text-main font-500">{{ item.relatedRecord.title }}</text>
                  <text class="text-10px text-muted">
                    {{ RELATION_OPTIONS.find(o => o.value === item.relation.relationType)?.label }} · {{ item.relatedRecord.startDate }}
                  </text>
                </view>
                <view class="i-carbon-close ml-2 shrink-0 cursor-pointer text-14px text-muted hover:text-red-500" @click="removeRelation(item.relation.id)" />
              </view>
            </view>
            <text v-else class="block text-11px text-muted">暂无显式关联事件</text>
          </view>

          <!-- ±7 Days Window Context -->
          <view class="border-base border-t pt-3 space-y-2">
            <text class="block text-12px text-main font-600">前后 7 天时间窗口上下文</text>
            <view v-if="context && (context.beforeEvents.length > 0 || context.afterEvents.length > 0)" class="space-y-1.5">
              <view
                v-for="ev in [...context.beforeEvents, ...context.afterEvents]"
                :key="ev.id"
                class="border-base/70 bg-page/40 flex cursor-pointer items-center justify-between border rounded-lg px-2.5 py-1.5 text-12px"
                @click="emit('selectRecord', ev.id)"
              >
                <view class="min-w-0 flex items-center gap-2">
                  <view
                    class="h-2 w-2 shrink-0 rounded-full"
                    :style="{ backgroundColor: catMap.get(ev.categoryId)?.color || '#3b82f6' }"
                  />
                  <text class="truncate text-main">{{ ev.title }}</text>
                </view>
                <text class="ml-2 shrink-0 text-10px text-muted">
                  {{ ev.startDate < record.startDate ? '之前' : '之后' }} · {{ ev.startDate }}
                </text>
              </view>
            </view>
            <text v-else class="block text-11px text-muted">前后 7 天内无其他事件记录</text>
          </view>
        </view>
      </scroll-view>
    </view>
  </wd-popup>
</template>

<style lang="scss" scoped>
.ot-ev-drawer {
  box-sizing: border-box;
}

.ot-ev-drawer__scroll {
  width: 100%;
  height: calc(100vh - 57px);
  min-height: 0;
  box-sizing: border-box;
}
</style>
