<script setup lang="ts">
import type {
  BowelAttachment,
  BowelKind,
  BristolType,
  StoolColor,
  StoolFeeling,
  UrineColor,
  UrineVolume,
} from '../types'
import dayjs from 'dayjs'
import { createBowelLog, deleteBowelImage, uploadBowelImage } from '@/api/bowel'
import {
  compressImageFileH5,
  compressImagePathNative,
  formatBytes,
} from '@/pages-tools/hospital/image-compress'
import { toast } from '@/utils/common'

const props = defineProps<{
  initKind: BowelKind
  initDay: string
  initDurationSec?: number
}>()

const emit = defineEmits<{
  saved: []
}>()

const open = defineModel<boolean>({ required: true })

const saving = ref(false)
const kind = ref<BowelKind>('stool')
const bristol = ref<BristolType>(4)
const stoolColor = ref<StoolColor>('brown')
const feeling = ref<StoolFeeling>('smooth')
const urineColor = ref<UrineColor>('pale_yellow')
const urineVolume = ref<UrineVolume>('normal')
const symptoms = ref<string[]>([])
const note = ref('')
const attachments = ref<BowelAttachment[]>([])
const uploading = ref(false)
const compressHint = ref('')

const BRISTOL_LIST: { id: BristolType, title: string, desc: string, tag: string }[] = [
  { id: 1, title: '1型 · 硬球状', desc: '颗颗分明，像羊粪', tag: '便秘' },
  { id: 2, title: '2型 · 凹凸香肠', desc: '偏硬块状集合', tag: '偏干' },
  { id: 3, title: '3型 · 裂纹香肠', desc: '表面有裂纹，正常偏干', tag: '正常' },
  { id: 4, title: '4型 · 光滑香蕉', desc: '表面光滑柔软，理想状态', tag: '理想' },
  { id: 5, title: '5型 · 软团块', desc: '边缘清晰，偏软易排', tag: '偏软' },
  { id: 6, title: '6型 · 糊状', desc: '边缘蓬松，糊状便', tag: '腹泻倾向' },
  { id: 7, title: '7型 · 水样', desc: '全液体，无固体块', tag: '腹泻' },
]

const STOOL_COLORS: { id: StoolColor, label: string, hex: string }[] = [
  { id: 'brown', label: '棕褐', hex: '#8b5a2b' },
  { id: 'yellow', label: '金黄', hex: '#d97706' },
  { id: 'dark', label: '深黑', hex: '#374151' },
  { id: 'green', label: '偏绿', hex: '#15803d' },
  { id: 'red', label: '偏红', hex: '#dc2626' },
  { id: 'pale', label: '陶土', hex: '#d6d3d1' },
]

const STOOL_FEELINGS: { id: StoolFeeling, label: string }[] = [
  { id: 'smooth', label: '顺畅' },
  { id: 'strain', label: '费力' },
  { id: 'urgent', label: '急迫' },
  { id: 'pain', label: '腹痛' },
  { id: 'incomplete', label: '未尽感' },
]

const URINE_COLORS: { id: UrineColor, label: string, hex: string }[] = [
  { id: 'clear', label: '透明', hex: '#f8fafc' },
  { id: 'pale_yellow', label: '淡黄', hex: '#fef08a' },
  { id: 'yellow', label: '明黄', hex: '#facc15' },
  { id: 'dark_yellow', label: '深黄', hex: '#eab308' },
  { id: 'amber', label: '茶色', hex: '#b45309' },
  { id: 'red', label: '偏红', hex: '#ef4444' },
]

const URINE_VOLUMES: { id: UrineVolume, label: string }[] = [
  { id: 'low', label: '偏少' },
  { id: 'normal', label: '适中' },
  { id: 'high', label: '较多' },
]

const STOOL_SYMPTOMS = ['带血', '黏液', '恶臭', '未消化食物', '胀气', '漂浮']
const URINE_SYMPTOMS = ['夜尿', '尿频', '尿急', '灼热刺痛', '泡沫多', '异味重']

watch(open, (v) => {
  if (!v)
    return
  kind.value = props.initKind
  bristol.value = 4
  stoolColor.value = 'brown'
  feeling.value = 'smooth'
  urineColor.value = 'pale_yellow'
  urineVolume.value = 'normal'
  symptoms.value = []
  note.value = ''
  attachments.value = []
  compressHint.value = ''
})

function toggleSymptom(s: string) {
  const idx = symptoms.value.indexOf(s)
  if (idx >= 0)
    symptoms.value.splice(idx, 1)
  else if (symptoms.value.length < 8)
    symptoms.value.push(s)
}

async function pickOrCapture(useCamera: boolean) {
  if (attachments.value.length >= 3)
    return toast('单次最多上传 3 张压缩照片')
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
    if (!file)
      return
    uploading.value = true
    try {
      const compressed = await compressImageFileH5(file)
      compressHint.value = `已压缩：${formatBytes(compressed.originalSize)} → ${formatBytes(compressed.compressedSize)}`
      const uploaded = await uploadBowelImage(compressed.bytes, compressed.mime)
      attachments.value.push(uploaded)
      URL.revokeObjectURL(compressed.previewUrl)
      toast('照片已压缩上传', 'success')
    }
    catch (e: any) {
      toast(e?.message || '上传失败')
    }
    finally {
      uploading.value = false
    }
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
        const uploaded = await uploadBowelImage(compressed.bytes, compressed.mime)
        attachments.value.push(uploaded)
        toast('照片已压缩上传', 'success')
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
    await deleteBowelImage(att.key)
  }
  catch {}
}

async function submit() {
  saving.value = true
  try {
    const todayStr = dayjs().format('YYYY-MM-DD')
    const loggedAt = props.initDay === todayStr
      ? Math.floor(Date.now() / 1000)
      : Math.floor(dayjs(`${props.initDay} 12:00:00`).valueOf() / 1000)

    await createBowelLog({
      kind: kind.value,
      day: props.initDay,
      loggedAt,
      bristol: kind.value === 'stool' ? bristol.value : undefined,
      stoolColor: kind.value === 'stool' ? stoolColor.value : undefined,
      feeling: kind.value === 'stool' ? feeling.value : undefined,
      urineColor: kind.value === 'urine' ? urineColor.value : undefined,
      urineVolume: kind.value === 'urine' ? urineVolume.value : undefined,
      symptoms: symptoms.value,
      durationSec: kind.value === 'stool' && props.initDurationSec ? props.initDurationSec : undefined,
      note: note.value.trim(),
      attachments: attachments.value,
    })

    toast('打卡记录已保存', 'success')
    open.value = false
    emit('saved')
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
    v-model="open"
    position="center"
    :z-index="1000"
    closable
    custom-style="width: 94vw; max-width: 540px; border-radius: 20px; max-height: 88vh; overflow: hidden;"
  >
    <view class="bg-[var(--ot-card)] text-main">
      <view class="flex items-center justify-between border-b border-[var(--ot-border)] px-5 py-3.5">
        <text class="text-16px font-600">详细记录 · {{ initDay }}</text>
        <view class="inline-flex rounded-10px bg-[var(--ot-fill)] p-0.5">
          <view
            class="cursor-pointer rounded-8px px-3 py-1 text-12px transition"
            :class="kind === 'stool' ? 'bg-[var(--ot-card)] text-amber-600 font-600 shadow-sm' : 'text-sub'"
            @click="kind = 'stool'; symptoms = []"
          >
            大便
          </view>
          <view
            class="cursor-pointer rounded-8px px-3 py-1 text-12px transition"
            :class="kind === 'urine' ? 'bg-[var(--ot-card)] text-sky-600 font-600 shadow-sm' : 'text-sub'"
            @click="kind = 'urine'; symptoms = []"
          >
            小便
          </view>
        </view>
      </view>

      <scroll-view scroll-y class="max-h-68vh px-5 py-4">
        <view class="space-y-4">
          <!-- 大便专属：布里斯托分型 -->
          <template v-if="kind === 'stool'">
            <view>
              <view class="mb-1.5 flex items-center justify-between">
                <text class="text-12px text-sub font-600">布里斯托分型 (1~7 型)</text>
                <text class="text-11px text-muted">3~4 型为理想</text>
              </view>
              <view class="grid grid-cols-1 gap-1.5 sm:grid-cols-2">
                <view
                  v-for="b in BRISTOL_LIST"
                  :key="b.id"
                  class="flex cursor-pointer items-center justify-between border rounded-10px px-3 py-2 transition"
                  :class="bristol === b.id
                    ? 'border-amber-500 bg-amber-500/10'
                    : 'border-[var(--ot-border)] bg-[var(--ot-fill)]'"
                  @click="bristol = b.id"
                >
                  <view class="min-w-0">
                    <view class="text-12px text-main font-600">
                      {{ b.title }}
                    </view>
                    <view class="text-10px text-muted">
                      {{ b.desc }}
                    </view>
                  </view>
                  <text
                    class="shrink-0 rounded-full px-2 py-0.5 text-10px font-500"
                    :class="b.id === 3 || b.id === 4
                      ? 'bg-emerald-500/15 text-emerald-600'
                      : (b.id <= 2 ? 'bg-amber-500/15 text-amber-600' : 'bg-rose-500/15 text-rose-500')"
                  >
                    {{ b.tag }}
                  </text>
                </view>
              </view>
            </view>

            <view class="grid grid-cols-1 gap-3 sm:grid-cols-2">
              <view>
                <view class="mb-1.5 text-12px text-sub font-600">
                  颜色
                </view>
                <view class="flex flex-wrap gap-1.5">
                  <view
                    v-for="c in STOOL_COLORS"
                    :key="c.id"
                    class="flex cursor-pointer items-center gap-1.5 border rounded-full px-2.5 py-1 text-11px transition"
                    :class="stoolColor === c.id ? 'border-[var(--wot-color-theme)] bg-[var(--wot-color-theme)]/10 font-600' : 'border-[var(--ot-border)]'"
                    @click="stoolColor = c.id"
                  >
                    <view class="h-10px w-10px rounded-full" :style="{ backgroundColor: c.hex }" />
                    <text>{{ c.label }}</text>
                  </view>
                </view>
              </view>

              <view>
                <view class="mb-1.5 text-12px text-sub font-600">
                  排便感受
                </view>
                <view class="flex flex-wrap gap-1.5">
                  <view
                    v-for="f in STOOL_FEELINGS"
                    :key="f.id"
                    class="cursor-pointer rounded-full px-2.5 py-1 text-11px transition"
                    :class="feeling === f.id ? 'bg-amber-500 text-white font-600' : 'bg-[var(--ot-fill)] text-sub'"
                    @click="feeling = f.id"
                  >
                    {{ f.label }}
                  </view>
                </view>
              </view>
            </view>
          </template>

          <!-- 小便专属：尿色与尿量 -->
          <template v-else>
            <view>
              <view class="mb-1.5 flex items-center justify-between">
                <text class="text-12px text-sub font-600">尿液颜色（水合度参考）</text>
                <text class="text-11px text-muted">淡黄为佳</text>
              </view>
              <view class="grid grid-cols-3 gap-2 sm:grid-cols-6">
                <view
                  v-for="uc in URINE_COLORS"
                  :key="uc.id"
                  class="flex cursor-pointer flex-col items-center gap-1 border rounded-10px py-2 transition"
                  :class="urineColor === uc.id ? 'border-sky-500 bg-sky-500/10 font-600' : 'border-[var(--ot-border)] bg-[var(--ot-fill)]'"
                  @click="urineColor = uc.id"
                >
                  <view class="h-18px w-18px border border-black/10 rounded-full" :style="{ backgroundColor: uc.hex }" />
                  <text class="text-11px text-main">{{ uc.label }}</text>
                </view>
              </view>
            </view>

            <view>
              <view class="mb-1.5 text-12px text-sub font-600">
                排尿量感
              </view>
              <view class="grid grid-cols-3 gap-2">
                <view
                  v-for="v in URINE_VOLUMES"
                  :key="v.id"
                  class="cursor-pointer rounded-10px py-2 text-center text-12px transition"
                  :class="urineVolume === v.id ? 'bg-sky-500 text-white font-600' : 'bg-[var(--ot-fill)] text-sub'"
                  @click="urineVolume = v.id"
                >
                  {{ v.label }}
                </view>
              </view>
            </view>
          </template>

          <!-- 伴随症状 -->
          <view>
            <view class="mb-1.5 text-12px text-sub font-600">
              伴随情况（选填）
            </view>
            <view class="flex flex-wrap gap-1.5">
              <view
                v-for="s in (kind === 'stool' ? STOOL_SYMPTOMS : URINE_SYMPTOMS)"
                :key="s"
                class="cursor-pointer rounded-full px-2.5 py-1 text-11px transition"
                :class="symptoms.includes(s)
                  ? 'bg-rose-500 text-white font-600'
                  : 'bg-[var(--ot-fill)] text-sub'"
                @click="toggleSymptom(s)"
              >
                {{ s }}
              </view>
            </view>
          </view>

          <!-- 拍照 / 传图（自动压缩） -->
          <view class="rounded-14px bg-[var(--ot-fill)] p-3">
            <view class="flex items-center justify-between gap-2">
              <view>
                <text class="text-12px text-sub font-600">实拍留档（自动强压缩省空间）</text>
                <view v-if="compressHint" class="mt-0.5 text-10px text-emerald-600">
                  {{ compressHint }}
                </view>
              </view>
              <view class="flex items-center gap-1.5">
                <wd-button size="small" plain :loading="uploading" @click="pickOrCapture(true)">
                  拍照
                </wd-button>
                <wd-button size="small" plain :loading="uploading" @click="pickOrCapture(false)">
                  相册
                </wd-button>
              </view>
            </view>

            <view v-if="attachments.length" class="mt-2.5 flex flex-wrap gap-2">
              <view
                v-for="(att, idx) in attachments"
                :key="att.key"
                class="flex items-center gap-1.5 border border-[var(--ot-border)] rounded-8px bg-[var(--ot-card)] px-2.5 py-1 text-11px"
              >
                <view class="i-carbon-image text-14px text-emerald-600" />
                <text>照片 {{ idx + 1 }} ({{ formatBytes(att.size) }})</text>
                <view class="i-carbon-close cursor-pointer text-13px text-muted hover:text-rose-500" @click="removeAttachment(idx)" />
              </view>
            </view>
          </view>

          <!-- 备注 -->
          <view>
            <view class="mb-1 text-12px text-sub font-600">
              饮食 / 备注（选填）
            </view>
            <input v-model="note" class="ot-input" placeholder="如：昨晚吃了麻辣火锅 / 喝水较多" :maxlength="160">
          </view>
        </view>
      </scroll-view>

      <view class="flex items-center justify-end gap-2 border-t border-[var(--ot-border)] px-5 py-3">
        <wd-button plain size="small" @click="open = false">
          取消
        </wd-button>
        <wd-button type="primary" size="small" :loading="saving || uploading" @click="submit">
          保存打卡
        </wd-button>
      </view>
    </view>
  </wd-popup>
</template>
