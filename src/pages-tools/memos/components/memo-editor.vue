<script setup lang="ts">
import type { MemoAttachment, MemoVisibility } from '../types'
import { deleteMemoImage, uploadMemoImage } from '@/api/memos'
import {
  compressImageFileH5,
  compressImagePathNative,
  formatBytes,
} from '@/pages-tools/hospital/image-compress'
import { toast } from '@/utils/common'

const props = withDefaults(defineProps<{
  initialContent?: string
  initialVisibility?: MemoVisibility
  initialAttachments?: MemoAttachment[]
  existingTags?: string[]
  submitLabel?: string
  placeholder?: string
  showCancel?: boolean
  loading?: boolean
}>(), {
  initialContent: '',
  initialVisibility: 'private',
  initialAttachments: () => [],
  existingTags: () => [],
  submitLabel: '发布',
  placeholder: '此刻在想什么？支持 #标签、- [ ] 待办、**加粗**、代码块…',
  showCancel: false,
  loading: false,
})

const emit = defineEmits<{
  submit: [payload: { content: string, visibility: MemoVisibility, attachments: MemoAttachment[] }]
  cancel: []
}>()

const content = ref(props.initialContent)
const visibility = ref<MemoVisibility>(props.initialVisibility)
const attachments = ref<MemoAttachment[]>(props.initialAttachments.map(a => ({ ...a })))
const uploading = ref(false)
const showTagPicker = ref(false)
const compressHint = ref('')

watch(() => props.initialContent, (v) => {
  content.value = v
})
watch(() => props.initialVisibility, (v) => {
  visibility.value = v
})

const VISIBILITY_OPTIONS: { id: MemoVisibility, label: string, icon: string }[] = [
  { id: 'private', label: '仅自己', icon: 'i-carbon-locked' },
  { id: 'protected', label: '站内可见', icon: 'i-carbon-user-multiple' },
  { id: 'public', label: '公开', icon: 'i-carbon-earth' },
]

function cycleVisibility() {
  const order: MemoVisibility[] = ['private', 'protected', 'public']
  const idx = order.indexOf(visibility.value)
  visibility.value = order[(idx + 1) % order.length]
}

const currentVis = computed(() => VISIBILITY_OPTIONS.find(v => v.id === visibility.value) || VISIBILITY_OPTIONS[0])

function insertSnippet(snippet: string) {
  if (!content.value) {
    content.value = snippet
  }
  else {
    const sep = content.value.endsWith('\n') || content.value.endsWith(' ') ? '' : '\n'
    content.value = `${content.value}${sep}${snippet}`
  }
}

function insertTag(tag: string) {
  const sep = !content.value || content.value.endsWith(' ') || content.value.endsWith('\n') ? '' : ' '
  content.value = `${content.value}${sep}#${tag} `
  showTagPicker.value = false
}

async function handleImageFile(file: File) {
  if (attachments.value.length >= 9)
    return toast('单条最多添加 9 张图片')
  uploading.value = true
  try {
    const compressed = await compressImageFileH5(file)
    compressHint.value = `已压缩 ${formatBytes(compressed.originalSize)} → ${formatBytes(compressed.compressedSize)}`
    const uploaded = await uploadMemoImage(compressed.bytes, compressed.mime)
    attachments.value.push(uploaded)
    URL.revokeObjectURL(compressed.previewUrl)
  }
  catch (e: any) {
    toast(e?.message || '上传失败')
  }
  finally {
    uploading.value = false
  }
}

function pickImage(useCamera = false) {
  if (attachments.value.length >= 9)
    return toast('单条最多添加 9 张图片')
  if (uploading.value)
    return

  // #ifdef H5
  const input = document.createElement('input')
  input.type = 'file'
  input.accept = 'image/*'
  if (useCamera)
    input.setAttribute('capture', 'environment')
  input.onchange = async () => {
    const file = input.files?.[0]
    if (file)
      await handleImageFile(file)
  }
  input.click()
  // #endif

  // #ifndef H5
  uni.chooseImage({
    count: 1,
    sizeType: ['compressed'],
    sourceType: useCamera ? ['camera'] : ['album'],
    success: async (res) => {
      const tempPath = res.tempFilePaths?.[0]
      if (!tempPath)
        return
      uploading.value = true
      try {
        const compressed = await compressImagePathNative(tempPath)
        compressHint.value = `已压缩至 ${formatBytes(compressed.compressedSize)}`
        const uploaded = await uploadMemoImage(compressed.bytes, compressed.mime)
        attachments.value.push(uploaded)
      }
      catch (e: any) {
        toast(e?.message || '上传失败')
      }
      finally {
        uploading.value = false
      }
    },
  })
  // #endif
}

async function removeAttachment(idx: number) {
  const att = attachments.value[idx]
  if (!att)
    return
  attachments.value.splice(idx, 1)
  try {
    await deleteMemoImage(att.key)
  }
  catch {}
}

function handlePaste(e: ClipboardEvent) {
  // #ifdef H5
  const items = e.clipboardData?.items
  if (!items)
    return
  for (const item of Array.from(items)) {
    if (item.type.startsWith('image/')) {
      const file = item.getAsFile()
      if (file) {
        e.preventDefault()
        handleImageFile(file)
        break
      }
    }
  }
  // #endif
}

function handleKeydown(e: KeyboardEvent) {
  // #ifdef H5
  if ((e.ctrlKey || e.metaKey) && e.key === 'Enter') {
    e.preventDefault()
    doSubmit()
  }
  // #endif
}

function doSubmit() {
  if (props.loading || uploading.value)
    return
  if (!content.value.trim() && !attachments.value.length)
    return toast('写点什么或上传一张图片吧')
  emit('submit', {
    content: content.value.trim(),
    visibility: visibility.value,
    attachments: attachments.value,
  })
}

function reset() {
  content.value = ''
  attachments.value = []
  compressHint.value = ''
  showTagPicker.value = false
}

defineExpose({ reset })
</script>

<template>
  <view class="box-border w-full border border-[var(--ot-border)] rounded-16px bg-[var(--ot-card)] p-3 shadow-sm">
    <textarea
      v-model="content"
      class="memo-textarea"
      :placeholder="placeholder"
      :maxlength="20000"
      auto-height
      @paste="handlePaste"
      @keydown="handleKeydown"
    />

    <!-- 标签联想选择条 -->
    <view v-if="showTagPicker" class="mb-2 flex flex-wrap gap-1.5 border-t border-[var(--ot-border)] pt-2">
      <text v-if="!existingTags.length" class="text-11px text-muted">
        暂无历史标签，直接输入 #标签名 即可创建
      </text>
      <view
        v-for="t in existingTags.slice(0, 16)"
        :key="t"
        class="cursor-pointer rounded-full bg-emerald-500/12 px-2 py-0.5 text-11px text-emerald-700 font-500 dark:text-emerald-300"
        @click="insertTag(t)"
      >
        #{{ t }}
      </view>
    </view>

    <!-- 已上传图片 -->
    <view v-if="attachments.length || compressHint" class="mb-2 flex flex-wrap items-center gap-1.5">
      <view
        v-for="(att, idx) in attachments"
        :key="att.key"
        class="flex items-center gap-1 border border-[var(--ot-border)] rounded-8px bg-[var(--ot-fill)] px-2 py-1 text-11px text-main"
      >
        <view class="i-carbon-image text-13px text-emerald-600" />
        <text>图{{ idx + 1 }} ({{ formatBytes(att.size) }})</text>
        <view class="i-carbon-close cursor-pointer text-12px text-muted hover:text-rose-500" @click="removeAttachment(idx)" />
      </view>
      <text v-if="compressHint" class="text-10px text-emerald-600">{{ compressHint }}</text>
    </view>

    <!-- 工具栏与发布按钮 -->
    <view class="flex flex-wrap items-center justify-between gap-2 border-t border-[var(--ot-border)] pt-2.5">
      <view class="flex flex-wrap items-center gap-1">
        <view
          class="memo-tool-btn"
          title="插入标签"
          @click="showTagPicker = !showTagPicker"
        >
          <text class="font-700">#</text>
        </view>
        <view
          class="memo-tool-btn"
          title="插入待办"
          @click="insertSnippet('- [ ] ')"
        >
          <view class="i-carbon-checkbox text-15px" />
        </view>
        <view
          class="memo-tool-btn"
          title="插入代码块"
          @click="insertSnippet('```\n\n```')"
        >
          <view class="i-carbon-code text-15px" />
        </view>
        <view
          class="memo-tool-btn"
          title="上传图片（自动压缩）"
          @click="pickImage(false)"
        >
          <view class="i-carbon-image text-15px" />
        </view>
        <view
          class="memo-tool-btn"
          title="拍照上传"
          @click="pickImage(true)"
        >
          <view class="i-carbon-camera text-15px" />
        </view>
      </view>

      <view class="flex shrink-0 items-center gap-1.5">
        <view
          class="flex cursor-pointer items-center gap-1 border border-[var(--ot-border)] rounded-8px bg-[var(--ot-fill)] px-2 py-1 text-11px text-sub"
          @click="cycleVisibility"
        >
          <view :class="currentVis.icon" class="text-13px" />
          <text>{{ currentVis.label }}</text>
        </view>
        <view v-if="showCancel" class="memo-btn-ghost" @click="emit('cancel')">
          取消
        </view>
        <view
          class="memo-btn-primary"
          :class="{ 'opacity-60': loading || uploading }"
          @click="doSubmit"
        >
          {{ uploading ? '传图中…' : (loading ? '保存中…' : submitLabel) }}
        </view>
      </view>
    </view>
  </view>
</template>

<style lang="scss" scoped>
.memo-textarea {
  box-sizing: border-box;
  width: 100%;
  min-height: 76px;
  max-height: 280px;
  padding: 4px 2px 10px;
  background: transparent;
  color: var(--ot-text);
  font-size: 14px;
  line-height: 1.6;
}

.memo-tool-btn {
  display: inline-flex;
  align-items: center;
  justify-content: center;
  width: 30px;
  height: 30px;
  border-radius: 8px;
  color: var(--ot-text-2);
  cursor: pointer;

  &:hover {
    background: var(--ot-fill);
    color: #059669;
  }
}

.memo-btn-primary {
  display: inline-flex;
  align-items: center;
  justify-content: center;
  padding: 6px 14px;
  border-radius: 9px;
  background: #059669;
  color: #ffffff;
  font-size: 12px;
  font-weight: 600;
  cursor: pointer;
}

.memo-btn-ghost {
  display: inline-flex;
  align-items: center;
  justify-content: center;
  padding: 5px 10px;
  border-radius: 9px;
  background: var(--ot-fill);
  border: 1px solid var(--ot-border);
  color: var(--ot-text);
  font-size: 12px;
  cursor: pointer;
}
</style>
