<script setup lang="ts">
import type { InlineSpan } from '../markdown'
import type { MemoAttachment, MemoItem, MemoVisibility } from '../types'
import dayjs from 'dayjs'
import { fetchMemoImageObjectUrl } from '@/api/memos'
import { formatBytes } from '@/pages-tools/hospital/image-compress'
import { copyText, toast } from '@/utils/common'
import { parseMemoBlocks, toggleTodoLine } from '../markdown'
import MemoEditor from './memo-editor.vue'

const props = withDefaults(defineProps<{
  memo: MemoItem
  existingTags?: string[]
  readonly?: boolean
}>(), {
  existingTags: () => [],
  readonly: false,
})

const emit = defineEmits<{
  tagClick: [tag: string]
  update: [id: number, payload: { content?: string, visibility?: MemoVisibility, pinned?: boolean, status?: 'active' | 'archived', attachments?: MemoAttachment[] }]
  share: [memo: MemoItem]
  delete: [memo: MemoItem]
}>()

const editing = ref(false)
const savingEdit = ref(false)
const imgCache = reactive<Record<string, string>>({})
const loadingImgKey = ref<string | null>(null)

const blocks = computed(() => parseMemoBlocks(props.memo.content))

const relTime = computed(() => {
  const diffSec = Math.max(0, Math.floor(Date.now() / 1000 - props.memo.createdAt))
  if (diffSec < 60)
    return '刚刚'
  if (diffSec < 3600)
    return `${Math.floor(diffSec / 60)} 分钟前`
  if (diffSec < 86400)
    return `${Math.floor(diffSec / 3600)} 小时前`
  return dayjs(props.memo.createdAt * 1000).format('YYYY-MM-DD HH:mm')
})

const visInfo = computed(() => {
  if (props.memo.visibility === 'public')
    return { icon: 'i-carbon-earth', label: '公开' }
  if (props.memo.visibility === 'protected')
    return { icon: 'i-carbon-user-multiple', label: '站内' }
  return { icon: 'i-carbon-locked', label: '私密' }
})

function onSpanClick(span: InlineSpan) {
  if (span.type === 'tag') {
    emit('tagClick', span.tag)
  }
  else if (span.type === 'link') {
    // #ifdef H5
    window.open(span.href, '_blank', 'noopener')
    // #endif
    // #ifndef H5
    copyText(span.href)
    // #endif
  }
}

function onToggleTodo(todoIndex: number) {
  if (props.readonly)
    return
  const nextContent = toggleTodoLine(props.memo.content, todoIndex)
  if (nextContent !== props.memo.content)
    emit('update', props.memo.id, { content: nextContent })
}

async function onSaveEdit(payload: { content: string, visibility: MemoVisibility, attachments: MemoAttachment[] }) {
  savingEdit.value = true
  try {
    emit('update', props.memo.id, payload)
    editing.value = false
  }
  finally {
    savingEdit.value = false
  }
}

async function openImage(att: MemoAttachment) {
  try {
    let url = imgCache[att.key]
    if (!url) {
      loadingImgKey.value = att.key
      url = await fetchMemoImageObjectUrl(att.key, att.mime)
      imgCache[att.key] = url
    }
    uni.previewImage({ urls: [url], current: url })
  }
  catch (e: any) {
    toast(e?.message || '图片加载失败')
  }
  finally {
    loadingImgKey.value = null
  }
}

onUnmounted(() => {
  // #ifdef H5
  Object.values(imgCache).forEach((u) => {
    if (u.startsWith('blob:'))
      URL.revokeObjectURL(u)
  })
  // #endif
})
</script>

<template>
  <view
    class="box-border w-full border rounded-16px bg-[var(--ot-card)] p-3.5 shadow-sm transition"
    :class="memo.pinned ? 'border-emerald-500/45' : 'border-[var(--ot-border)]'"
  >
    <!-- 编辑模式 -->
    <MemoEditor
      v-if="editing"
      :initial-content="memo.content"
      :initial-visibility="memo.visibility"
      :initial-attachments="memo.attachments"
      :existing-tags="existingTags"
      :loading="savingEdit"
      submit-label="保存修改"
      show-cancel
      @submit="onSaveEdit"
      @cancel="editing = false"
    />

    <!-- 展示模式 -->
    <template v-else>
      <view class="mb-2 flex items-center justify-between gap-2">
        <view class="min-w-0 flex flex-wrap items-center gap-1.5 text-11px text-muted">
          <text class="font-500">{{ relTime }}</text>
          <text v-if="memo.authorName" class="text-sub font-500">· {{ memo.authorName }}</text>
          <view v-if="memo.pinned" class="rounded-4px bg-emerald-500/15 px-1.5 py-0.2 text-10px text-emerald-600 font-600">
            置顶
          </view>
          <view class="flex items-center gap-0.5 text-10px">
            <view :class="visInfo.icon" class="text-12px" />
            <text>{{ visInfo.label }}</text>
          </view>
          <text v-if="memo.shareCode" class="rounded-4px bg-sky-500/12 px-1.5 py-0.2 text-10px text-sky-600">
            已分享
          </text>
        </view>

        <view v-if="!readonly" class="flex shrink-0 items-center gap-1">
          <view
            class="i-carbon-pin cursor-pointer p-1 text-14px"
            :class="memo.pinned ? 'text-emerald-600' : 'text-muted hover:text-main'"
            title="置顶/取消置顶"
            @click="emit('update', memo.id, { pinned: !memo.pinned })"
          />
          <view
            class="i-carbon-edit cursor-pointer p-1 text-14px text-muted hover:text-emerald-600"
            title="编辑"
            @click="editing = true"
          />
          <view
            class="i-carbon-share cursor-pointer p-1 text-14px text-muted hover:text-sky-600"
            title="分享"
            @click="emit('share', memo)"
          />
          <view
            class="i-carbon-archive cursor-pointer p-1 text-14px text-muted hover:text-amber-600"
            :title="memo.status === 'archived' ? '取消归档' : '归档'"
            @click="emit('update', memo.id, { status: memo.status === 'archived' ? 'active' : 'archived' })"
          />
          <view
            class="i-carbon-copy cursor-pointer p-1 text-14px text-muted hover:text-main"
            title="复制内容"
            @click="copyText(memo.content)"
          />
          <view
            class="i-carbon-trash-can cursor-pointer p-1 text-14px text-muted hover:text-rose-500"
            title="删除"
            @click="emit('delete', memo)"
          />
        </view>
      </view>

      <!-- 结构化 Markdown 渲染（零 XSS，跨端兼容） -->
      <view class="text-14px text-main leading-relaxed space-y-1.5">
        <template v-for="(block, bi) in blocks" :key="bi">
          <view v-if="block.type === 'codeblock'" class="ot-mono overflow-x-auto border border-[var(--ot-border)] rounded-10px bg-[var(--ot-fill)] p-2.5 text-12px whitespace-pre-wrap">
            {{ block.code }}
          </view>

          <view
            v-else-if="block.type === 'todo'"
            class="flex cursor-pointer items-start gap-2"
            @click="onToggleTodo(block.index)"
          >
            <view
              class="mt-0.5 shrink-0 text-16px"
              :class="block.checked ? 'i-carbon-checkbox-checked-filled text-emerald-600' : 'i-carbon-checkbox text-muted'"
            />
            <view class="min-w-0 flex-1 break-words" :class="{ 'line-through text-muted': block.checked }">
              <template v-for="(sp, si) in block.spans" :key="si">
                <text v-if="sp.type === 'text'">{{ sp.text }}</text>
                <text v-else-if="sp.type === 'bold'" class="font-700">{{ sp.text }}</text>
                <text v-else-if="sp.type === 'italic'" class="italic">{{ sp.text }}</text>
                <text v-else-if="sp.type === 'strike'" class="line-through">{{ sp.text }}</text>
                <text v-else-if="sp.type === 'code'" class="ot-mono rounded-4px bg-[var(--ot-fill)] px-1 py-0.2 text-12px">{{ sp.text }}</text>
                <text
                  v-else-if="sp.type === 'tag'"
                  class="cursor-pointer rounded-4px bg-emerald-500/12 px-1 py-0.2 text-12px text-emerald-600 font-500"
                  @click.stop="onSpanClick(sp)"
                >
                  {{ sp.text }}
                </text>
                <text
                  v-else-if="sp.type === 'link'"
                  class="cursor-pointer text-sky-600 underline"
                  @click.stop="onSpanClick(sp)"
                >
                  {{ sp.text }}
                </text>
              </template>
            </view>
          </view>

          <view v-else-if="block.type === 'quote'" class="border-l-3 border-emerald-500/60 pl-2.5 text-sub">
            <template v-for="(sp, si) in block.spans" :key="si">
              <text v-if="sp.type === 'text'">{{ sp.text }}</text>
              <text v-else-if="sp.type === 'bold'" class="font-700">{{ sp.text }}</text>
              <text v-else-if="sp.type === 'italic'" class="italic">{{ sp.text }}</text>
              <text v-else-if="sp.type === 'code'" class="ot-mono rounded-4px bg-[var(--ot-fill)] px-1 py-0.2 text-12px">{{ sp.text }}</text>
              <text
                v-else-if="sp.type === 'tag'"
                class="cursor-pointer rounded-4px bg-emerald-500/12 px-1 py-0.2 text-12px text-emerald-600"
                @click="onSpanClick(sp)"
              >
                {{ sp.text }}
              </text>
              <text
                v-else-if="sp.type === 'link'"
                class="cursor-pointer text-sky-600 underline"
                @click="onSpanClick(sp)"
              >
                {{ sp.text }}
              </text>
            </template>
          </view>

          <view v-else-if="block.type === 'bullet'" class="flex items-start gap-1.5 pl-1">
            <text class="mt-0.5 text-muted">•</text>
            <view class="min-w-0 flex-1 break-words">
              <template v-for="(sp, si) in block.spans" :key="si">
                <text v-if="sp.type === 'text'">{{ sp.text }}</text>
                <text v-else-if="sp.type === 'bold'" class="font-700">{{ sp.text }}</text>
                <text v-else-if="sp.type === 'italic'" class="italic">{{ sp.text }}</text>
                <text v-else-if="sp.type === 'code'" class="ot-mono rounded-4px bg-[var(--ot-fill)] px-1 py-0.2 text-12px">{{ sp.text }}</text>
                <text
                  v-else-if="sp.type === 'tag'"
                  class="cursor-pointer rounded-4px bg-emerald-500/12 px-1 py-0.2 text-12px text-emerald-600"
                  @click="onSpanClick(sp)"
                >
                  {{ sp.text }}
                </text>
                <text
                  v-else-if="sp.type === 'link'"
                  class="cursor-pointer text-sky-600 underline"
                  @click="onSpanClick(sp)"
                >
                  {{ sp.text }}
                </text>
              </template>
            </view>
          </view>

          <view v-else class="break-words">
            <template v-for="(sp, si) in block.spans" :key="si">
              <text v-if="sp.type === 'text'">{{ sp.text }}</text>
              <text v-else-if="sp.type === 'bold'" class="font-700">{{ sp.text }}</text>
              <text v-else-if="sp.type === 'italic'" class="italic">{{ sp.text }}</text>
              <text v-else-if="sp.type === 'strike'" class="line-through">{{ sp.text }}</text>
              <text v-else-if="sp.type === 'code'" class="ot-mono rounded-4px bg-[var(--ot-fill)] px-1 py-0.2 text-12px">{{ sp.text }}</text>
              <text
                v-else-if="sp.type === 'tag'"
                class="cursor-pointer rounded-4px bg-emerald-500/12 px-1.5 py-0.2 text-12px text-emerald-600 font-500"
                @click="onSpanClick(sp)"
              >
                {{ sp.text }}
              </text>
              <text
                v-else-if="sp.type === 'link'"
                class="cursor-pointer break-all text-sky-600 underline"
                @click="onSpanClick(sp)"
              >
                {{ sp.text }}
              </text>
            </template>
          </view>
        </template>
      </view>

      <!-- 图片附件 -->
      <view v-if="memo.attachments.length" class="mt-2.5 flex flex-wrap gap-1.5">
        <view
          v-for="(att, idx) in memo.attachments"
          :key="att.key"
          class="flex cursor-pointer items-center gap-1 border border-[var(--ot-border)] rounded-8px bg-[var(--ot-fill)] px-2.5 py-1 text-11px text-sub hover:border-emerald-500"
          @click="openImage(att)"
        >
          <view class="i-carbon-image text-13px text-emerald-600" />
          <text>{{ loadingImgKey === att.key ? '加载中…' : `查看图片 ${idx + 1} (${formatBytes(att.size)})` }}</text>
        </view>
      </view>
    </template>
  </view>
</template>
