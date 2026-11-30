<script lang="ts" setup>
import type { EventCategory, EventRecord } from '../types'
import { createEventRecord, updateEventRecord } from '@/api/events'
import { toast } from '@/utils/common'
import { todayYmd } from '../calc'
import EventFieldInput from './event-field-input.vue'

const props = defineProps<{
  visible: boolean
  categories: EventCategory[]
  editingRecord: EventRecord | null
  defaultCategoryId?: number
}>()

const emit = defineEmits<{
  (e: 'close'): void
  (e: 'saved'): void
}>()

const categoryId = ref<number>(0)
const title = ref('')
const startDate = ref('')
const hasEndDate = ref(false)
const endDate = ref('')
const startTime = ref('')
const location = ref('')
const tagsInput = ref('')
const payload = ref<Record<string, unknown>>({})
const notes = ref('')
const saving = ref(false)

const activeCategory = computed(() => props.categories.find(c => c.id === categoryId.value))
const showRangeToggle = computed(() => activeCategory.value?.eventMode !== 'point')

watch(
  () => props.visible,
  (open) => {
    if (!open)
      return
    if (props.editingRecord) {
      categoryId.value = props.editingRecord.categoryId
      title.value = props.editingRecord.title
      startDate.value = props.editingRecord.startDate
      hasEndDate.value = Boolean(props.editingRecord.endDate)
      endDate.value = props.editingRecord.endDate || props.editingRecord.startDate
      startTime.value = props.editingRecord.startTime || ''
      location.value = props.editingRecord.location || ''
      tagsInput.value = props.editingRecord.tags.join(', ')
      payload.value = { ...props.editingRecord.payload }
      notes.value = props.editingRecord.notes || ''
    }
    else {
      const first = props.categories.find(c => c.id === props.defaultCategoryId) || props.categories[0]
      categoryId.value = first?.id || 0
      title.value = ''
      const td = todayYmd()
      startDate.value = td
      hasEndDate.value = first?.eventMode === 'range'
      endDate.value = td
      startTime.value = ''
      location.value = ''
      tagsInput.value = ''
      payload.value = {}
      notes.value = ''
    }
  },
)

function onCategoryPick(e: any) {
  const cat = props.categories[Number(e.detail?.value ?? 0)]
  if (!cat)
    return
  categoryId.value = cat.id
  if (cat.eventMode === 'range')
    hasEndDate.value = true
  if (cat.eventMode === 'point')
    hasEndDate.value = false
}

async function handleSave() {
  if (!categoryId.value) {
    toast('请先选择记录项目')
    return
  }
  if (!title.value.trim()) {
    toast('请输入事件标题')
    return
  }
  if (hasEndDate.value && endDate.value < startDate.value) {
    toast('结束日期不能早于开始日期')
    return
  }

  const tags = tagsInput.value.split(/[,，]/).map(s => s.trim()).filter(Boolean)
  saving.value = true
  try {
    if (props.editingRecord) {
      await updateEventRecord(props.editingRecord.id, {
        categoryId: categoryId.value,
        title: title.value.trim(),
        startDate: startDate.value,
        endDate: hasEndDate.value ? endDate.value : null,
        startTime: startTime.value,
        location: location.value.trim(),
        tags,
        payload: payload.value,
        notes: notes.value,
      })
    }
    else {
      await createEventRecord({
        categoryId: categoryId.value,
        title: title.value.trim(),
        startDate: startDate.value,
        endDate: hasEndDate.value ? endDate.value : null,
        startTime: startTime.value,
        location: location.value.trim(),
        tags,
        payload: payload.value,
        notes: notes.value,
      })
    }
    toast('保存成功')
    emit('saved')
    emit('close')
  }
  catch (e: any) {
    toast(e?.message || '保存失败')
  }
  finally {
    saving.value = false
  }
}
</script>

<template>
  <wd-popup
    :model-value="visible"
    position="center"
    :z-index="1100"
    custom-style="width: min(94vw, 620px); border-radius: 16px; overflow: hidden;"
    @close="emit('close')"
  >
    <view class="ot-ev-modal bg-card text-main">
      <!-- Header -->
      <view class="border-base flex shrink-0 items-center justify-between border-b px-4 py-3">
        <view class="min-w-0 flex items-center gap-2">
          <view
            v-if="activeCategory"
            :class="activeCategory.icon"
            class="shrink-0 text-18px"
            :style="{ color: activeCategory.color }"
          />
          <text class="truncate text-15px text-main font-600">
            {{ editingRecord ? '编辑事件记录' : '新增事件记录' }}
          </text>
        </view>
        <view class="i-carbon-close shrink-0 cursor-pointer p-1 text-18px text-muted hover:text-main" @click="emit('close')" />
      </view>

      <!-- Body -->
      <scroll-view scroll-y class="ot-ev-modal__scroll">
        <view class="box-border p-4 space-y-4">
          <view class="grid grid-cols-1 gap-3 sm:grid-cols-3">
            <view class="min-w-0">
              <text class="mb-1 block text-12px text-muted">记录项目 *</text>
              <picker
                mode="selector"
                :range="categories.map(c => c.name)"
                :value="Math.max(0, categories.findIndex(c => c.id === categoryId))"
                @change="onCategoryPick"
              >
                <view class="border-base bg-page box-border flex items-center justify-between border rounded-lg px-3 py-2 text-13px text-main">
                  <text class="truncate">{{ activeCategory?.name || '选择项目' }}</text>
                  <view class="i-carbon-chevron-down shrink-0 text-14px text-muted" />
                </view>
              </picker>
            </view>
            <view class="min-w-0 sm:col-span-2">
              <text class="mb-1 block text-12px text-muted">事件标题 *</text>
              <input
                v-model="title"
                class="border-base bg-page box-border w-full border rounded-lg px-3 py-2 text-13px text-main"
                placeholder="如：晨起测血压 / 云南五日游"
              >
            </view>
          </view>

          <!-- Date & Time -->
          <view class="border-base bg-page/50 border rounded-lg p-3 space-y-2.5">
            <view class="flex items-center justify-between">
              <text class="text-12px text-main font-500">时间设置</text>
              <view
                v-if="showRangeToggle"
                class="flex cursor-pointer items-center gap-1.5 text-12px text-muted"
                @click="hasEndDate = !hasEndDate"
              >
                <view :class="hasEndDate ? 'i-carbon-checkbox-checked-filled text-primary' : 'i-carbon-checkbox'" class="text-15px" />
                <text>记录时间区间（持续天数）</text>
              </view>
            </view>

            <view class="grid grid-cols-1 gap-3 sm:grid-cols-2">
              <view>
                <text class="mb-1 block text-11px text-muted">{{ hasEndDate ? '开始日期 *' : '发生日期 *' }}</text>
                <picker mode="date" :value="startDate" @change="(e: any) => { startDate = e.detail?.value || startDate }">
                  <view class="border-base flex items-center justify-between border rounded-lg bg-card px-3 py-1.5 text-12px text-main">
                    <text>{{ startDate }}</text>
                    <view class="i-carbon-calendar text-14px text-muted" />
                  </view>
                </picker>
              </view>

              <view v-if="hasEndDate">
                <text class="mb-1 block text-11px text-muted">结束日期</text>
                <picker mode="date" :value="endDate" @change="(e: any) => { endDate = e.detail?.value || endDate }">
                  <view class="border-base flex items-center justify-between border rounded-lg bg-card px-3 py-1.5 text-12px text-main">
                    <text>{{ endDate }}</text>
                    <view class="i-carbon-calendar text-14px text-muted" />
                  </view>
                </picker>
              </view>

              <view v-else>
                <text class="mb-1 block text-11px text-muted">具体时刻（可选）</text>
                <picker mode="time" :value="startTime" @change="(e: any) => { startTime = e.detail?.value || '' }">
                  <view class="border-base flex items-center justify-between border rounded-lg bg-card px-3 py-1.5 text-12px text-main">
                    <text :class="startTime ? 'text-main' : 'text-muted'">{{ startTime || '选择时刻' }}</text>
                    <view class="i-carbon-time text-14px text-muted" />
                  </view>
                </picker>
              </view>
            </view>
          </view>

          <!-- Location & Tags -->
          <view class="grid grid-cols-1 gap-3 sm:grid-cols-2">
            <view class="min-w-0">
              <text class="mb-1 block text-12px text-muted">地点（可选）</text>
              <input
                v-model="location"
                class="border-base bg-page box-border w-full border rounded-lg px-3 py-2 text-13px text-main"
                placeholder="如：家中 / 协和医院 / 杭州"
              >
            </view>
            <view class="min-w-0">
              <text class="mb-1 block text-12px text-muted">标签（逗号分隔）</text>
              <input
                v-model="tagsInput"
                class="border-base bg-page box-border w-full border rounded-lg px-3 py-2 text-13px text-main"
                placeholder="如：医保, 复查, 重要"
              >
            </view>
          </view>

          <!-- Dynamic Fields -->
          <view v-if="activeCategory && activeCategory.fieldsSchema.length > 0" class="border-base border-t pt-3 space-y-3">
            <text class="block text-12px text-muted font-600">
              {{ activeCategory.name }} · 专属指标与字段
            </text>
            <view class="grid grid-cols-1 gap-3 sm:grid-cols-2">
              <view
                v-for="field in activeCategory.fieldsSchema"
                :key="field.key"
                class="min-w-0"
                :class="(field.type === 'textarea' || field.type === 'checklist' || field.type === 'multi_select') ? 'sm:col-span-2' : ''"
              >
                <text class="mb-1 block text-12px text-muted">
                  {{ field.label }}{{ field.required ? ' *' : '' }}
                </text>
                <EventFieldInput
                  :field="field"
                  :model-value="payload[field.key]"
                  @update:model-value="val => { payload[field.key] = val }"
                />
              </view>
            </view>
          </view>

          <view>
            <text class="mb-1 block text-12px text-muted">补充备注 / 复盘总结</text>
            <textarea
              v-model="notes"
              class="border-base bg-page box-border min-h-72px w-full border rounded-lg px-3 py-2 text-13px text-main"
              placeholder="记录更多上下文、感受或注意事项..."
            />
          </view>
        </view>
      </scroll-view>

      <!-- Footer -->
      <view class="border-base flex shrink-0 items-center justify-end gap-2 border-t px-4 py-3 pb-safe">
        <view class="border-base cursor-pointer border rounded-lg px-4 py-1.5 text-12px text-main" @click="emit('close')">
          取消
        </view>
        <view
          class="cursor-pointer rounded-lg bg-primary px-4 py-1.5 text-12px text-white font-500"
          :class="{ 'opacity-50': saving }"
          @click="handleSave"
        >
          {{ saving ? '保存中...' : '保存记录' }}
        </view>
      </view>
    </view>
  </wd-popup>
</template>

<style lang="scss" scoped>
.ot-ev-modal {
  display: flex;
  flex-direction: column;
  width: 100%;
  max-height: 88vh;
  box-sizing: border-box;
}

.ot-ev-modal__scroll {
  width: 100%;
  max-height: calc(88vh - 112px);
  min-height: 0;
  box-sizing: border-box;
}
</style>
