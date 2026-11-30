<script lang="ts" setup>
import type { EventCategory, EventFieldDefinition, EventFieldType, EventMode } from '../types'
import { createEventCategory, updateEventCategory } from '@/api/events'
import { toast } from '@/utils/common'
import { EVENT_CATEGORY_PRESETS, EVENT_COLOR_OPTIONS, EVENT_ICON_OPTIONS } from '../presets'

const props = defineProps<{
  visible: boolean
  editingCategory: EventCategory | null
}>()

const emit = defineEmits<{
  (e: 'close'): void
  (e: 'saved'): void
}>()

const FIELD_TYPES: Array<{ value: EventFieldType, label: string }> = [
  { value: 'text', label: '单行文本' },
  { value: 'textarea', label: '多行文本' },
  { value: 'number', label: '数值（支持趋势分析）' },
  { value: 'select', label: '单选下拉' },
  { value: 'multi_select', label: '多选标签' },
  { value: 'boolean', label: '是 / 否开关' },
  { value: 'rating', label: '评分（星级）' },
  { value: 'date', label: '日期' },
  { value: 'checklist', label: '清单项' },
]

const EVENT_MODES: Array<{ value: EventMode, label: string }> = [
  { value: 'both', label: '灵活（单点 & 区间）' },
  { value: 'point', label: '单点事件（如血压）' },
  { value: 'range', label: '区间事件（如住院/旅游）' },
]

const name = ref('')
const description = ref('')
const icon = ref('i-carbon-flag')
const color = ref('#3b82f6')
const eventMode = ref<EventMode>('both')
const fields = ref<EventFieldDefinition[]>([])
const saving = ref(false)

watch(
  () => props.visible,
  (open) => {
    if (!open)
      return
    if (props.editingCategory) {
      name.value = props.editingCategory.name
      description.value = props.editingCategory.description
      icon.value = props.editingCategory.icon
      color.value = props.editingCategory.color
      eventMode.value = props.editingCategory.eventMode
      fields.value = props.editingCategory.fieldsSchema.map(f => ({ ...f }))
    }
    else {
      name.value = ''
      description.value = ''
      icon.value = 'i-carbon-flag'
      color.value = '#3b82f6'
      eventMode.value = 'both'
      fields.value = []
    }
  },
)

function applyPreset(presetKey: string) {
  const p = EVENT_CATEGORY_PRESETS.find(x => x.presetKey === presetKey)
  if (!p)
    return
  name.value = p.name
  description.value = p.description
  icon.value = p.icon
  color.value = p.color
  eventMode.value = p.eventMode
  fields.value = p.fieldsSchema.map(f => ({ ...f }))
}

function addField() {
  const idx = fields.value.length + 1
  fields.value.push({
    key: `field_${Date.now().toString(36)}_${idx}`,
    label: `字段 ${idx}`,
    type: 'text',
    showInTable: true,
  })
}

function removeField(idx: number) {
  fields.value.splice(idx, 1)
}

function updateOptionsText(idx: number, raw: string) {
  const labels = raw.split(/[,，]/).map(s => s.trim()).filter(Boolean)
  fields.value[idx].options = labels.map(l => ({ label: l, value: l }))
}

async function handleSave() {
  if (!name.value.trim()) {
    toast('请输入记录项目名称')
    return
  }
  saving.value = true
  try {
    const cleanFields = fields.value.map((f, i) => ({
      ...f,
      key: f.key.trim() || `field_${i}`,
      label: f.label.trim() || `字段 ${i + 1}`,
    }))
    if (props.editingCategory) {
      await updateEventCategory(props.editingCategory.id, {
        name: name.value.trim(),
        description: description.value.trim(),
        icon: icon.value,
        color: color.value,
        eventMode: eventMode.value,
        fieldsSchema: cleanFields,
      })
    }
    else {
      await createEventCategory({
        name: name.value.trim(),
        description: description.value.trim(),
        icon: icon.value,
        color: color.value,
        eventMode: eventMode.value,
        fieldsSchema: cleanFields,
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
    custom-style="width: min(94vw, 680px); border-radius: 16px; overflow: hidden;"
    @close="emit('close')"
  >
    <view class="ot-ev-modal bg-card text-main">
      <!-- Header -->
      <view class="border-base flex shrink-0 items-center justify-between border-b px-4 py-3">
        <view class="min-w-0 flex items-center gap-2">
          <view :class="icon" class="shrink-0 text-18px" :style="{ color }" />
          <text class="truncate text-15px text-main font-600">
            {{ editingCategory ? '编辑记录项目' : '新建自定义记录项目' }}
          </text>
        </view>
        <view class="i-carbon-close shrink-0 cursor-pointer p-1 text-18px text-muted hover:text-main" @click="emit('close')" />
      </view>

      <!-- Body -->
      <scroll-view scroll-y class="ot-ev-modal__scroll">
        <view class="box-border p-4 space-y-4">
          <view v-if="!editingCategory" class="border-base bg-page/60 border rounded-lg p-3">
            <text class="mb-2 block text-11px text-muted">从预设模板快速填充（可继续自定义）：</text>
            <view class="flex flex-wrap gap-2">
              <view
                v-for="p in EVENT_CATEGORY_PRESETS"
                :key="p.presetKey"
                class="border-base flex cursor-pointer items-center gap-1.5 border rounded-lg bg-card px-2.5 py-1.5 text-12px text-main hover:border-primary"
                @click="applyPreset(p.presetKey)"
              >
                <view :class="p.icon" class="text-14px" :style="{ color: p.color }" />
                <text>{{ p.name }}</text>
              </view>
            </view>
          </view>

          <view class="grid grid-cols-1 gap-3 sm:grid-cols-2">
            <view class="min-w-0">
              <text class="mb-1 block text-12px text-muted">项目名称 *</text>
              <input
                v-model="name"
                class="border-base bg-page box-border w-full border rounded-lg px-3 py-2 text-13px text-main"
                placeholder="例如：健康记录 / 住院记录 / 旅游记录"
              >
            </view>
            <view class="min-w-0">
              <text class="mb-1 block text-12px text-muted">时间形态</text>
              <picker
                mode="selector"
                :range="EVENT_MODES.map(m => m.label)"
                :value="Math.max(0, EVENT_MODES.findIndex(m => m.value === eventMode))"
                @change="(e: any) => { eventMode = EVENT_MODES[Number(e.detail?.value ?? 0)].value }"
              >
                <view class="border-base bg-page box-border flex items-center justify-between border rounded-lg px-3 py-2 text-13px text-main">
                  <text class="truncate">{{ EVENT_MODES.find(m => m.value === eventMode)?.label }}</text>
                  <view class="i-carbon-chevron-down shrink-0 text-14px text-muted" />
                </view>
              </picker>
            </view>
          </view>

          <view>
            <text class="mb-1 block text-12px text-muted">项目描述</text>
            <input
              v-model="description"
              class="border-base bg-page box-border w-full border rounded-lg px-3 py-2 text-13px text-main"
              placeholder="简短描述该项目记录的内容..."
            >
          </view>

          <view class="grid grid-cols-1 gap-3 sm:grid-cols-2">
            <view>
              <text class="mb-1.5 block text-12px text-muted">图标</text>
              <view class="flex flex-wrap gap-1.5">
                <view
                  v-for="ic in EVENT_ICON_OPTIONS"
                  :key="ic.key"
                  class="cursor-pointer border rounded-lg p-2"
                  :class="icon === ic.key ? 'border-primary bg-primary/15 text-primary' : 'border-base bg-page text-muted'"
                  @click="icon = ic.key"
                >
                  <view :class="ic.key" class="text-16px" />
                </view>
              </view>
            </view>

            <view>
              <text class="mb-1.5 block text-12px text-muted">主题色</text>
              <view class="flex flex-wrap gap-2">
                <view
                  v-for="c in EVENT_COLOR_OPTIONS"
                  :key="c"
                  class="h-6 w-6 cursor-pointer border-2 rounded-full"
                  :class="color === c ? 'border-white ring-2 ring-primary' : 'border-transparent'"
                  :style="{ backgroundColor: c }"
                  @click="color = c"
                />
              </view>
            </view>
          </view>

          <!-- Dynamic Fields -->
          <view class="border-base border-t pt-3">
            <view class="mb-2.5 flex items-center justify-between">
              <view>
                <text class="block text-13px text-main font-600">自定义字段</text>
                <text class="text-11px text-muted">“数值”和“评分”字段会自动同步至分析引擎</text>
              </view>
              <view
                class="flex cursor-pointer items-center gap-1 rounded-lg bg-primary px-3 py-1.5 text-12px text-white"
                @click="addField"
              >
                <view class="i-carbon-add text-14px" />
                <text>添加字段</text>
              </view>
            </view>

            <view v-if="fields.length === 0" class="border-base border rounded-lg border-dashed py-6 text-center text-12px text-muted">
              暂无自定义字段，可点击右上角添加
            </view>

            <view v-else class="space-y-2">
              <view
                v-for="(field, idx) in fields"
                :key="field.key + idx"
                class="border-base bg-page border rounded-lg p-2.5 space-y-2"
              >
                <view class="flex flex-wrap items-center gap-2">
                  <input
                    v-model="field.label"
                    class="border-base box-border min-w-100px flex-1 border rounded bg-card px-2.5 py-1.5 text-12px text-main"
                    placeholder="字段名称"
                  >
                  <picker
                    mode="selector"
                    :range="FIELD_TYPES.map(ft => ft.label)"
                    :value="Math.max(0, FIELD_TYPES.findIndex(ft => ft.value === field.type))"
                    @change="(e: any) => { field.type = FIELD_TYPES[Number(e.detail?.value ?? 0)].value }"
                  >
                    <view class="border-base flex shrink-0 items-center gap-1 border rounded bg-card px-2.5 py-1.5 text-12px text-main">
                      <text>{{ FIELD_TYPES.find(ft => ft.value === field.type)?.label }}</text>
                      <view class="i-carbon-chevron-down text-12px text-muted" />
                    </view>
                  </picker>
                  <input
                    v-if="field.type === 'number'"
                    v-model="field.unit"
                    class="border-base box-border w-20 shrink-0 border rounded bg-card px-2 py-1.5 text-12px text-main"
                    placeholder="单位"
                  >
                  <view
                    class="i-carbon-trash-can shrink-0 cursor-pointer text-15px text-muted hover:text-red-500"
                    @click="removeField(idx)"
                  />
                </view>
                <view v-if="field.type === 'select' || field.type === 'multi_select'" class="flex items-center gap-2">
                  <text class="shrink-0 text-11px text-muted">选项(逗号分隔):</text>
                  <input
                    :value="(field.options || []).map(o => o.label).join(', ')"
                    class="border-base box-border min-w-0 flex-1 border rounded bg-card px-2 py-1 text-12px text-main"
                    placeholder="例如：门诊, 住院, 体检"
                    @input="(e: any) => updateOptionsText(idx, e.detail?.value ?? '')"
                  >
                </view>
              </view>
            </view>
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
          {{ saving ? '保存中...' : '保存项目' }}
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
