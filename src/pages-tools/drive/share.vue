<script lang="ts" setup>
import type { ISharedDriveItem, ISharedDriveResp } from '@/api/drive'
import type { PreviewKind } from './utils'
import dayjs from 'dayjs'
import { getSharedDrive } from '@/api/drive'
import { absoluteApiUrl } from '@/api/files'
import { triggerDownloadH5 } from '@/utils/download'
import { pwdMaskClass, useNativePassword } from '@/utils/password-input'
import DrivePreview from './components/drive-preview.vue'
import { fileIconOf, formatBytes, previewKindOf } from './utils'

definePage({
  style: { navigationBarTitleText: '网盘分享' },
})

const data = ref<ISharedDriveResp | null>(null)
const loading = ref(true)
const error = ref('')
const needPassword = ref(false)
const password = ref('')
const showPwd = ref(false)
const passwordError = ref('')
const checking = ref(false)
let code = ''

function rememberKey() {
  return `ot-drive-share:${code}`
}

async function load(folderId = 0, pwd = '') {
  if (!code) {
    error.value = '分享链接缺少提取码'
    loading.value = false
    return
  }
  const firstLoad = !data.value
  if (firstLoad)
    loading.value = true
  checking.value = !!pwd
  try {
    const res = await getSharedDrive(code, folderId, pwd)
    data.value = res
    needPassword.value = false
    passwordError.value = ''
    if (pwd) {
      try {
        sessionStorage.setItem(rememberKey(), pwd)
      }
      catch {}
    }
  }
  catch (e: any) {
    if (e?.statusCode === 401 || e?.statusCode === 403) {
      needPassword.value = true
      passwordError.value = pwd ? (e?.message || '访问密码错误') : ''
      if (pwd) {
        try {
          sessionStorage.removeItem(rememberKey())
        }
        catch {}
      }
    }
    else {
      error.value = e?.message || '分享不存在或已失效'
    }
  }
  finally {
    loading.value = false
    checking.value = false
  }
}

onLoad((query) => {
  code = String(query?.code || '').trim()
  let saved = ''
  try {
    saved = sessionStorage.getItem(rememberKey()) || ''
  }
  catch {}
  load(0, saved)
})

function submitPassword() {
  if (!password.value) {
    passwordError.value = '请输入访问密码'
    return
  }
  load(0, password.value)
}

function openFolder(folderId: number) {
  load(folderId, password.value || sessionStorage.getItem(rememberKey()) || '')
}

/* ---------------- 预览与下载 ---------------- */

const previewOpen = ref(false)
const previewState = reactive({
  name: '',
  size: 0,
  kind: 'none' as PreviewKind,
  previewUrl: '',
  downloadUrl: '',
  textContent: '',
  loading: false,
})

function handleItemClick(item: ISharedDriveItem) {
  if (item.isDir)
    return openFolder(item.id)
  const kind = previewKindOf(item.name, item.mime)
  previewState.name = item.name
  previewState.size = item.size
  previewState.kind = kind === 'text' ? 'none' : kind
  previewState.previewUrl = absoluteApiUrl(item.previewPath)
  previewState.downloadUrl = absoluteApiUrl(item.downloadPath)
  previewState.textContent = ''
  previewState.loading = false
  previewOpen.value = true
}

function downloadItem(item: ISharedDriveItem) {
  if (item.isDir)
    return
  const url = absoluteApiUrl(item.downloadPath)
  // #ifdef H5
  triggerDownloadH5(url, item.name)
  // #endif
  // #ifndef H5
  uni.setClipboardData({ data: url })
  // #endif
}
</script>

<template>
  <ot-tool-layout>
    <view v-if="loading" class="py-16 text-center text-13px text-muted">
      加载中…
    </view>
    <view v-else-if="error" class="ot-ds__empty">
      <view class="i-carbon-cloud-offline text-44px text-muted" />
      <text class="mt-3 text-15px text-main">{{ error }}</text>
      <text class="mt-1 text-12px text-muted">请向分享者确认链接是否有效</text>
    </view>
    <view v-else-if="needPassword" class="ot-ds__empty">
      <view class="i-carbon-locked text-40px text-muted" />
      <text class="mt-3 text-15px text-main">该网盘分享需要访问密码</text>
      <view class="ot-ds__pwd">
        <input
          v-model="password" class="ot-mono min-w-0 flex-1 text-15px" :class="pwdMaskClass(!showPwd)"
          :password="useNativePassword(!showPwd)" placeholder="输入访问密码"
          :maxlength="32" confirm-type="done" @confirm="submitPassword"
        >
        <view
          class="cursor-pointer px-1 text-16px text-muted"
          :class="showPwd ? 'i-carbon-view-off' : 'i-carbon-view'"
          @click="showPwd = !showPwd"
        />
        <wd-button size="small" :loading="checking" @click="submitPassword">
          查看
        </wd-button>
      </view>
      <text v-if="passwordError" class="mt-2 text-13px text-red-500">{{ passwordError }}</text>
    </view>
    <ot-panel v-else-if="data">
      <view class="flex flex-wrap items-center justify-between gap-2 border-b border-[var(--ot-border)] pb-3">
        <view class="min-w-0 flex-1">
          <view class="truncate text-16px text-main font-600">
            {{ data.rootName }}
          </view>
          <view class="mt-0.5 text-12px text-muted">
            {{ data.expiresAt ? `${dayjs(data.expiresAt * 1000).format('YYYY-MM-DD HH:mm')} 失效` : '永久有效' }}
          </view>
        </view>
      </view>

      <!-- 面包屑 -->
      <view v-if="data.isDir" class="mt-3 flex flex-wrap items-center gap-1 text-13px">
        <text class="cursor-pointer text-[var(--wot-color-theme)] font-500" @click="openFolder(0)">
          {{ data.rootName }}
        </text>
        <template v-for="c in data.breadcrumbs" :key="c.id">
          <text class="text-muted">/</text>
          <text class="cursor-pointer text-main hover:text-[var(--wot-color-theme)]" @click="openFolder(c.id)">
            {{ c.name }}
          </text>
        </template>
      </view>

      <view v-if="!data.items.length" class="py-10 text-center text-13px text-muted">
        该文件夹为空
      </view>
      <view v-else class="mt-3 divide-y divide-[var(--ot-border)]">
        <view
          v-for="item in data.items" :key="item.id"
          class="flex items-center gap-3 py-2.5"
        >
          <view
            v-if="!item.isDir && previewKindOf(item.name, item.mime) === 'image' && item.previewPath"
            class="h-36px w-36px shrink-0 cursor-pointer overflow-hidden rounded-8px bg-[var(--ot-fill)]"
            @click="handleItemClick(item)"
          >
            <!-- #ifdef H5 -->
            <img :src="absoluteApiUrl(item.previewPath)" :alt="item.name" loading="lazy" class="h-full w-full object-cover">
            <!-- #endif -->
            <!-- #ifndef H5 -->
            <image :src="absoluteApiUrl(item.previewPath)" mode="aspectFill" class="h-full w-full" />
            <!-- #endif -->
          </view>
          <view
            v-else
            class="shrink-0 text-22px" :class="fileIconOf(item.isDir, item.name, item.mime).icon"
            :style="{ color: fileIconOf(item.isDir, item.name, item.mime).color }"
            @click="handleItemClick(item)"
          />
          <view class="min-w-0 flex-1 cursor-pointer" @click="handleItemClick(item)">
            <view class="truncate text-14px text-main font-500">
              {{ item.name }}
            </view>
            <view class="text-11px text-muted">
              {{ item.isDir ? '文件夹' : formatBytes(item.size) }}
            </view>
          </view>
          <wd-button v-if="!item.isDir" size="small" type="info" plain @click="downloadItem(item)">
            下载
          </wd-button>
        </view>
      </view>
    </ot-panel>

    <drive-preview
      v-model="previewOpen"
      :name="previewState.name"
      :size="previewState.size"
      :kind="previewState.kind"
      :preview-url="previewState.previewUrl"
      :download-url="previewState.downloadUrl"
      :text-content="previewState.textContent"
      :loading="previewState.loading"
    />
  </ot-tool-layout>
</template>

<style lang="scss" scoped>
.ot-ds__empty {
  display: flex;
  flex-direction: column;
  align-items: center;
  padding: 60px 16px;
  text-align: center;
}

.ot-ds__pwd {
  display: flex;
  align-items: center;
  gap: 8px;
  box-sizing: border-box;
  width: min(100%, 320px);
  margin-top: 16px;
  padding: 6px 6px 6px 14px;
  border-radius: 12px;
  background: var(--ot-card);
  border: 1px solid var(--ot-border);
  color: var(--ot-text);
}
</style>
