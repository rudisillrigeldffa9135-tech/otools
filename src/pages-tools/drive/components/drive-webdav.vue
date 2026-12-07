<script setup lang="ts">
import type { ICreatedWebdavToken, IWebdavToken } from '@/api/drive'
import dayjs from 'dayjs'
import { createWebdavToken, deleteWebdavToken, listWebdavTokens } from '@/api/drive'
import { confirmDelete, copyText, toast } from '@/utils/common'
import { getShareOrigin, getSiteOrigin } from '@/utils/site'

const props = defineProps<{
  currentFolderId: number
  currentFolderName: string
}>()

const open = defineModel<boolean>({ required: true })

const tokens = ref<IWebdavToken[]>([])
const loading = ref(false)
const creating = ref(false)
const name = ref('')
const readonlyMode = ref(false)
const scopeCurrent = ref(false)
const created = ref<ICreatedWebdavToken | null>(null)

const shareOrigin = computed(() => getShareOrigin())
const siteOrigin = computed(() => getSiteOrigin())
const hasSeparateShareOrigin = computed(() => !!shareOrigin.value && shareOrigin.value !== siteOrigin.value)
const davEndpoint = computed(() => `${shareOrigin.value || siteOrigin.value}/dav/`)
const adminDavEndpoint = computed(() => `${siteOrigin.value}/dav/`)

async function load() {
  loading.value = true
  try {
    tokens.value = await listWebdavTokens()
  }
  finally {
    loading.value = false
  }
}

watch(open, (v) => {
  if (v) {
    created.value = null
    name.value = ''
    readonlyMode.value = false
    scopeCurrent.value = false
    load()
  }
})

async function create() {
  const n = name.value.trim()
  if (!n)
    return toast('请输入设备或应用名称')
  creating.value = true
  try {
    const res = await createWebdavToken({
      name: n,
      rootNodeId: scopeCurrent.value ? props.currentFolderId : 0,
      readonly: readonlyMode.value,
    })
    created.value = res
    name.value = ''
    toast('凭证已生成，请及时保存密码', 'success')
    await load()
  }
  finally {
    creating.value = false
  }
}

function remove(item: IWebdavToken) {
  confirmDelete('吊销凭证', `确定吊销「${item.name}」的 WebDAV 凭证吗？`, async () => {
    await deleteWebdavToken(item.id)
    toast('已吊销', 'success')
    load()
  }, '吊销')
}
</script>

<template>
  <wd-popup
    v-model="open" position="center" :z-index="1000" closable
    custom-style="width: 94vw; max-width: 560px; border-radius: 16px;"
  >
    <view class="ot-dav">
      <view class="text-16px text-main font-600">
        WebDAV 挂载与凭证
      </view>
      <view class="mt-2 flex items-center gap-2 rounded-10px bg-[var(--ot-fill)] px-3 py-2 text-12px">
        <text class="shrink-0 text-muted">{{ hasSeparateShareOrigin ? '外链地址' : '服务器地址' }}</text>
        <text class="ot-mono min-w-0 flex-1 truncate text-main" selectable>{{ davEndpoint }}</text>
        <text class="shrink-0 cursor-pointer text-[var(--wot-color-theme)] font-500" @click="copyText(davEndpoint)">复制</text>
      </view>
      <view v-if="hasSeparateShareOrigin" class="mt-1.5 flex items-center gap-2 rounded-10px bg-[var(--ot-fill)] px-3 py-1.5 text-11px">
        <text class="shrink-0 text-muted">管理地址</text>
        <text class="ot-mono min-w-0 flex-1 truncate text-sub" selectable>{{ adminDavEndpoint }}</text>
        <text class="shrink-0 cursor-pointer text-[var(--wot-color-theme)]" @click="copyText(adminDavEndpoint)">复制</text>
      </view>

      <view v-if="created" class="mt-3 border border-emerald-500/30 rounded-10px bg-emerald-500/10 p-3 text-12px">
        <view class="text-emerald-600 font-600 dark:text-emerald-400">
          凭证「{{ created.name }}」创建成功（密码仅展示一次，请立即保存）：
        </view>
        <view class="mt-2 flex items-center justify-between gap-2">
          <text class="ot-mono break-all text-main">账号：{{ created.username }}</text>
          <text class="shrink-0 cursor-pointer text-[var(--wot-color-theme)]" @click="copyText(created.username)">复制</text>
        </view>
        <view class="mt-1 flex items-center justify-between gap-2">
          <text class="ot-mono break-all text-main">密码：{{ created.secret }}</text>
          <text class="shrink-0 cursor-pointer text-[var(--wot-color-theme)]" @click="copyText(created.secret)">复制</text>
        </view>
      </view>

      <view class="mt-4 border border-[var(--ot-border)] rounded-10px p-3">
        <view class="text-13px text-main font-600">
          新建访问凭证
        </view>
        <view class="mt-2 flex items-center gap-2">
          <input v-model="name" class="ot-input flex-1" placeholder="设备名称（如 Mac Finder、Infuse）" :maxlength="40">
          <wd-button size="small" :loading="creating" @click="create">
            生成
          </wd-button>
        </view>
        <view class="mt-2.5 flex flex-wrap items-center gap-x-5 gap-y-2 text-12px text-sub">
          <label class="flex cursor-pointer items-center gap-1.5" @click="readonlyMode = !readonlyMode">
            <wd-switch v-model="readonlyMode" size="16px" @click.stop />
            <text>仅只读（禁止写入和删除）</text>
          </label>
          <label v-if="currentFolderId > 0" class="flex cursor-pointer items-center gap-1.5" @click="scopeCurrent = !scopeCurrent">
            <wd-switch v-model="scopeCurrent" size="16px" @click.stop />
            <text>仅挂载当前目录（{{ currentFolderName }}）</text>
          </label>
        </view>
      </view>

      <view class="mt-4 text-13px text-main font-600">
        已创建凭证（{{ tokens.length }}）
      </view>
      <scroll-view scroll-y class="mt-2 max-h-220px">
        <view v-if="loading && !tokens.length" class="py-6 text-center text-12px text-muted">
          加载中…
        </view>
        <view v-else-if="!tokens.length" class="py-6 text-center text-12px text-muted">
          暂无凭证，点击上方「生成」即可使用 WebDAV 客户端挂载。
        </view>
        <view v-for="item in tokens" :key="item.id" class="ot-dav__item">
          <view class="min-w-0 flex-1">
            <view class="flex items-center gap-2">
              <text class="truncate text-13px text-main font-500">{{ item.name }}</text>
              <text class="rounded-4px bg-[var(--ot-fill)] px-1.5 py-0.5 text-11px text-sub">
                {{ item.readonly ? '只读' : '读写' }}
              </text>
            </view>
            <view class="ot-mono mt-0.5 truncate text-11px text-muted">
              {{ item.username }} · 目录：{{ item.rootName }}
            </view>
            <view class="mt-0.5 text-11px text-muted">
              {{ item.lastUsedAt ? `最近使用 ${dayjs(item.lastUsedAt * 1000).format('MM-DD HH:mm')}` : '尚未使用' }}
            </view>
          </view>
          <view class="i-carbon-trash-can shrink-0 cursor-pointer p-1.5 text-16px text-muted hover:text-red-500" @click="remove(item)" />
        </view>
      </scroll-view>

      <view class="mt-3 text-11px text-muted leading-18px">
        支持 Windows 资源管理器、macOS Finder（⌘K）、RaiDrive、Infuse、Rclone 等客户端（Basic Auth）。已优先使用外链分享域名（免 Cloudflare Access 拦截）；若未配置独立外链域名且管理域名开启了 Access，请将 <text class="ot-mono">/dav/*</text> 加入 Bypass 规则。
      </view>
    </view>
  </wd-popup>
</template>

<style lang="scss" scoped>
.ot-dav {
  box-sizing: border-box;
  padding: 18px 20px;
  background: var(--ot-card);
  color: var(--ot-text);
}

.ot-dav__item {
  display: flex;
  align-items: center;
  gap: 10px;
  padding: 10px 0;
  border-bottom: 1px solid var(--ot-border);

  &:last-child {
    border-bottom: none;
  }
}
</style>
