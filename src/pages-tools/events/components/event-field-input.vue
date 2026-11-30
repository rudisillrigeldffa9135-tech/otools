<script lang="ts" setup>
import type { ChecklistItem, EventFieldDefinition } from '../types'

const props = defineProps<{
  field: EventFieldDefinition
  modelValue: unknown
}>()

const emit = defineEmits<{
  (e: 'update:modelValue', value: unknown): void
}>()

const newCheckText = ref('')

const selectOptions = computed(() => props.field.options || [])
const selectedIndex = computed(() => {
  const val = typeof props.modelValue === 'string' ? props.modelValue : ''
  return selectOptions.value.findIndex(o => o.value === val)
})

function onSelectChange(e: any) {
  const idx = Number(e?.detail?.value ?? -1)
  const opt = selectOptions.value[idx]
  emit('update:modelValue', opt ? opt.value : '')
}

function toggleMulti(val: string) {
  const cur = Array.isArray(props.modelValue) ? (props.modelValue as string[]) : []
  const next = cur.includes(val) ? cur.filter(v => v !== val) : [...cur, val]
  emit('update:modelValue', next)
}

function addCheckItem() {
  const txt = newCheckText.value.trim()
  if (!txt)
    return
  const cur = Array.isArray(props.modelValue) ? (props.modelValue as ChecklistItem[]) : []
  emit('update:modelValue', [
    ...cur,
    { id: `${Date.now()}_${Math.random().toString(36).slice(2, 6)}`, text: txt, done: false },
  ])
  newCheckText.value = ''
}

function toggleCheckItem(id: string) {
  const cur = Array.isArray(props.modelValue) ? (props.modelValue as ChecklistItem[]) : []
  emit('update:modelValue', cur.map(item => (item.id === id ? { ...item, done: !item.done } : item)))
}

function removeCheckItem(id: string) {
  const cur = Array.isArray(props.modelValue) ? (props.modelValue as ChecklistItem[]) : []
  emit('update:modelValue', cur.filter(item => item.id !== id))
}
</script>

<template>
  <!-- text -->
  <input
    v-if="field.type === 'text'"
    :value="typeof modelValue === 'string' ? modelValue : ''"
    class="border-base bg-page box-border w-full border rounded-lg px-3 py-2 text-13px text-main"
    :placeholder="field.placeholder || `输入${field.label}`"
    placeholder-class="text-muted"
    @input="(e: any) => emit('update:modelValue', e.detail?.value ?? '')"
  >

  <!-- textarea -->
  <textarea
    v-else-if="field.type === 'textarea'"
    :value="typeof modelValue === 'string' ? modelValue : ''"
    class="border-base bg-page box-border min-h-72px w-full border rounded-lg px-3 py-2 text-13px text-main"
    :placeholder="field.placeholder || `输入${field.label}`"
    placeholder-class="text-muted"
    @input="(e: any) => emit('update:modelValue', e.detail?.value ?? '')"
  />

  <!-- number -->
  <view v-else-if="field.type === 'number'" class="flex items-center gap-2">
    <input
      type="digit"
      :value="modelValue !== null && modelValue !== undefined ? String(modelValue) : ''"
      class="border-base bg-page box-border min-w-0 flex-1 border rounded-lg px-3 py-2 text-13px text-main"
      :placeholder="field.placeholder || '0'"
      placeholder-class="text-muted"
      @input="(e: any) => {
        const v = e.detail?.value ?? ''
        emit('update:modelValue', v === '' ? null : Number(v))
      }"
    >
    <text v-if="field.unit" class="shrink-0 text-12px text-muted">{{ field.unit }}</text>
  </view>

  <!-- select -->
  <picker
    v-else-if="field.type === 'select'"
    mode="selector"
    :range="selectOptions.map(o => o.label)"
    :value="selectedIndex >= 0 ? selectedIndex : 0"
    @change="onSelectChange"
  >
    <view class="border-base bg-page box-border flex items-center justify-between border rounded-lg px-3 py-2 text-13px">
      <text class="truncate" :class="selectedIndex >= 0 ? 'text-main' : 'text-muted'">
        {{ selectedIndex >= 0 ? selectOptions[selectedIndex].label : '请选择...' }}
      </text>
      <view class="i-carbon-chevron-down shrink-0 text-14px text-muted" />
    </view>
  </picker>

  <!-- multi_select -->
  <view v-else-if="field.type === 'multi_select'" class="flex flex-wrap gap-1.5">
    <view
      v-for="opt in selectOptions"
      :key="opt.value"
      class="cursor-pointer border rounded-md px-2.5 py-1 text-12px transition-colors"
      :class="Array.isArray(modelValue) && modelValue.includes(opt.value)
        ? 'border-primary bg-primary text-white'
        : 'border-base bg-page text-muted'"
      @click="toggleMulti(opt.value)"
    >
      {{ opt.label }}
    </view>
  </view>

  <!-- boolean -->
  <view
    v-else-if="field.type === 'boolean'"
    class="inline-flex cursor-pointer items-center gap-2 border rounded-lg px-3 py-1.5 text-12px"
    :class="modelValue ? 'border-primary bg-primary/10 text-primary' : 'border-base bg-page text-muted'"
    @click="emit('update:modelValue', !modelValue)"
  >
    <view :class="modelValue ? 'i-carbon-checkbox-checked-filled' : 'i-carbon-checkbox'" class="text-15px" />
    <text>{{ modelValue ? '是' : '否' }}</text>
  </view>

  <!-- rating -->
  <view v-else-if="field.type === 'rating'" class="flex items-center gap-1.5">
    <view
      v-for="score in (field.max || 5)"
      :key="score"
      class="cursor-pointer p-0.5 text-18px"
      :class="Number(modelValue || 0) >= score ? 'i-carbon-star-filled text-amber-400' : 'i-carbon-star text-muted'"
      @click="emit('update:modelValue', Number(modelValue) === score ? null : score)"
    />
    <text v-if="modelValue" class="ml-1 text-12px text-muted">{{ modelValue }}/{{ field.max || 5 }}</text>
  </view>

  <!-- date -->
  <picker
    v-else-if="field.type === 'date'"
    mode="date"
    :value="typeof modelValue === 'string' ? modelValue : ''"
    @change="(e: any) => emit('update:modelValue', e.detail?.value ?? '')"
  >
    <view class="border-base bg-page flex items-center justify-between border rounded-lg px-3 py-2 text-13px">
      <text :class="modelValue ? 'text-main' : 'text-muted'">
        {{ modelValue || '选择日期' }}
      </text>
      <view class="i-carbon-calendar text-14px text-muted" />
    </view>
  </picker>

  <!-- checklist -->
  <view v-else-if="field.type === 'checklist'" class="space-y-1.5">
    <view
      v-for="item in (Array.isArray(modelValue) ? (modelValue as ChecklistItem[]) : [])"
      :key="item.id"
      class="border-base bg-page flex items-center justify-between border rounded-md px-2.5 py-1.5 text-12px"
    >
      <view class="min-w-0 flex flex-1 cursor-pointer items-center gap-2" @click="toggleCheckItem(item.id)">
        <view
          :class="item.done ? 'i-carbon-checkbox-checked-filled text-primary' : 'i-carbon-checkbox text-muted'"
          class="shrink-0 text-15px"
        />
        <text class="truncate" :class="item.done ? 'line-through text-muted' : 'text-main'">
          {{ item.text }}
        </text>
      </view>
      <view
        class="i-carbon-trash-can ml-2 shrink-0 cursor-pointer text-14px text-muted hover:text-red-500"
        @click="removeCheckItem(item.id)"
      />
    </view>
    <view class="flex items-center gap-1.5">
      <input
        v-model="newCheckText"
        class="border-base bg-page min-w-0 flex-1 border rounded-md px-2.5 py-1.5 text-12px text-main"
        placeholder="输入清单项..."
        placeholder-class="text-muted"
        confirm-type="done"
        @confirm="addCheckItem"
      >
      <view
        class="shrink-0 cursor-pointer rounded-md bg-primary px-2.5 py-1.5 text-12px text-white"
        @click="addCheckItem"
      >
        添加
      </view>
    </view>
  </view>
</template>
