<script lang="ts" setup>
import type { ISiteProbeResult } from '@/api/site'
import { getAdminSiteSettings, probeShareOrigin, updateAdminSiteSettings } from '@/api/site'
import { useAppStore } from '@/store/app'
import { copyText, toast } from '@/utils/common'
import StoragePanel from './components/storage-panel.vue'

definePage({
  style: { navigationBarTitleText: '站点设置' },
})

type SiteTab = 'domain' | 'storage' | 'automation' | 'guide'

const appStore = useAppStore()
const activeTab = ref<SiteTab>('domain')
const SITE_TABS: Array<{ key: SiteTab, label: string, icon: string }> = [
  { key: 'domain', label: '域名与外链', icon: 'i-carbon-globe' },
  { key: 'storage', label: '存储与凭证', icon: 'i-carbon-object-storage' },
  { key: 'automation', label: '备份 / Bot / AI', icon: 'i-carbon-bot' },
  { key: 'guide', label: '接入教程', icon: 'i-carbon-book' },
]
const loading = ref(false)
const saving = ref(false)
const probing = ref(false)

const currentOrigin = ref('')
const form = reactive({
  adminOrigin: '',
  shareOrigin: '',
})
const probeResult = ref<ISiteProbeResult | null>(null)

const isIsolated = computed(() => {
  const share = form.shareOrigin.trim().replace(/\/$/, '')
  const admin = (form.adminOrigin.trim() || currentOrigin.value).replace(/\/$/, '')
  return Boolean(share && share !== admin)
})

const previewOrigin = computed(() => {
  return (form.shareOrigin.trim() || form.adminOrigin.trim() || currentOrigin.value).replace(/\/$/, '')
})

async function load() {
  loading.value = true
  try {
    const res = await getAdminSiteSettings()
    currentOrigin.value = res.currentOrigin
    form.adminOrigin = res.adminOrigin
    form.shareOrigin = res.shareOrigin
    appStore.setSiteConfig(res)
  }
  finally {
    loading.value = false
  }
}

onLoad(load)

function fillCurrentAsAdmin() {
  if (!currentOrigin.value)
    return
  form.adminOrigin = currentOrigin.value
}

function clearShareOrigin() {
  form.shareOrigin = ''
  probeResult.value = null
}

async function testShareOrigin() {
  const target = form.shareOrigin.trim()
  if (!target)
    return toast('请先填写外链域名')
  probing.value = true
  probeResult.value = null
  try {
    probeResult.value = await probeShareOrigin(target)
  }
  catch (e: any) {
    probeResult.value = { ok: false, status: 0, reason: e?.message || '检测失败' }
  }
  finally {
    probing.value = false
  }
}

async function save() {
  saving.value = true
  try {
    const res = await updateAdminSiteSettings({
      adminOrigin: form.adminOrigin.trim(),
      shareOrigin: form.shareOrigin.trim(),
    })
    currentOrigin.value = res.currentOrigin
    form.adminOrigin = res.adminOrigin
    form.shareOrigin = res.shareOrigin
    appStore.setSiteConfig(res)
    toast('站点域名设置已保存', 'success')
  }
  catch {
    // 错误提示已由 http 层弹出
  }
  finally {
    saving.value = false
  }
}
</script>

<template>
  <view class="ot-container flex flex-col gap-3 pb-8 pt-4 md:pt-6" style="max-width: 960px">
    <!-- 顶部 Tab 导航 -->
    <view class="grid grid-cols-2 gap-1.5 rounded-xl bg-gray-100 p-1 sm:grid-cols-4 dark:bg-gray-800/80">
      <view
        v-for="tab in SITE_TABS"
        :key="tab.key"
        class="flex cursor-pointer items-center justify-center gap-1.5 rounded-lg px-2.5 py-2 text-xs font-600 transition-all"
        :class="activeTab === tab.key ? 'bg-white text-blue-600 shadow-sm dark:bg-gray-900 dark:text-blue-400' : 'text-gray-600 dark:text-gray-300'"
        @click="activeTab = tab.key"
      >
        <view :class="tab.icon" />
        <text>{{ tab.label }}</text>
      </view>
    </view>

    <view v-show="activeTab === 'domain'" class="flex flex-col gap-3">
      <!-- 架构状态可视化卡片 -->
      <ot-panel title="双域名隔离状态">
        <template #extra>
          <wd-tag :type="isIsolated ? 'success' : 'warning'" plain>
            {{ isIsolated ? '已启用双域名隔离' : '单域名模式' }}
          </wd-tag>
        </template>

        <view class="flex flex-col gap-3">
          <view class="grid grid-cols-1 gap-2.5 sm:grid-cols-3">
            <view class="flex flex-col gap-1 border border-blue-200 rounded-xl bg-blue-50/70 p-3 dark:border-blue-800 dark:bg-blue-950/30">
              <view class="flex items-center gap-1.5 text-xs text-blue-600 font-600 dark:text-blue-400">
                <view class="i-carbon-security" />
                <text>管理域名（CF Access）</text>
              </view>
              <text class="truncate text-xs text-gray-700 font-mono dark:text-gray-200">
                {{ form.adminOrigin || currentOrigin || '未设置（当前域名）' }}
              </text>
              <text class="text-[11px] text-gray-500">
                用于登录、上传与管理全站工具
              </text>
            </view>

            <view class="flex flex-col items-center justify-center gap-1 border border-gray-200 rounded-xl bg-gray-50 p-3 text-center dark:border-gray-700 dark:bg-gray-800/40">
              <view class="i-carbon-cloud-service-management text-xl text-indigo-500" />
              <text class="text-xs text-gray-700 font-600 dark:text-gray-200">
                同一 Cloudflare Worker
              </text>
              <text class="text-[11px] text-gray-500">
                自动识别 Host 并隔离私有接口
              </text>
            </view>

            <view class="flex flex-col gap-1 border rounded-xl p-3" :class="isIsolated ? 'border-emerald-200 bg-emerald-50/70 dark:border-emerald-800 dark:bg-emerald-950/30' : 'border-amber-200 bg-amber-50/70 dark:border-amber-800 dark:bg-amber-950/30'">
              <view class="flex items-center gap-1.5 text-xs font-600" :class="isIsolated ? 'text-emerald-600 dark:text-emerald-400' : 'text-amber-600 dark:text-amber-400'">
                <view class="i-carbon-share" />
                <text>外链域名（公开免鉴权）</text>
              </view>
              <text class="truncate text-xs text-gray-700 font-mono dark:text-gray-200">
                {{ previewOrigin || '未设置（同管理域名）' }}
              </text>
              <text class="text-[11px] text-gray-500">
                {{ isIsolated ? '仅放行外链与公开分享，私有 API 返回 403' : '未分离，外链仍走当前域名' }}
              </text>
            </view>
          </view>
        </view>
      </ot-panel>

      <!-- 域名配置表单 -->
      <ot-panel title="域名配置">
        <view class="flex flex-col gap-4">
          <!-- 管理域名 -->
          <view class="flex flex-col gap-1.5">
            <view class="flex items-center justify-between gap-2">
              <text class="text-sm text-main font-600">
                管理域名（Admin Origin）
              </text>
              <view class="flex items-center gap-2">
                <text class="cursor-pointer text-xs text-blue-500" @click="fillCurrentAsAdmin">
                  填入当前域名
                </text>
                <text
                  v-if="form.adminOrigin"
                  class="cursor-pointer text-xs text-gray-500"
                  @click="copyText(form.adminOrigin)"
                >
                  复制
                </text>
              </view>
            </view>
            <wd-input
              v-model="form.adminOrigin"
              placeholder="如 https://tools.example.com（留空则默认当前访问域名）"
              clearable
            />
            <text class="text-xs text-muted">
              当前访问域名：{{ currentOrigin || '-' }}。建议在 Cloudflare Zero Trust 中仅对该域名启用 Access 策略。
            </text>
          </view>

          <!-- 外链域名 -->
          <view class="flex flex-col gap-1.5">
            <view class="flex items-center justify-between gap-2">
              <text class="text-sm text-main font-600">
                外链域名（Share Origin）
              </text>
              <view class="flex items-center gap-2">
                <text
                  v-if="form.shareOrigin"
                  class="cursor-pointer text-xs text-gray-500"
                  @click="copyText(form.shareOrigin)"
                >
                  复制
                </text>
                <text
                  v-if="form.shareOrigin"
                  class="cursor-pointer text-xs text-red-500"
                  @click="clearShareOrigin"
                >
                  清空
                </text>
              </view>
            </view>
            <view class="flex items-center gap-2">
              <wd-input
                v-model="form.shareOrigin"
                placeholder="如 https://s.example.com（不挂 CF Access 的公开域名）"
                clearable
                class="flex-1"
              />
              <wd-button size="small" plain :loading="probing" @click="testShareOrigin">
                检测连通性
              </wd-button>
            </view>

            <view
              v-if="probeResult"
              class="rounded-lg px-3 py-2 text-xs"
              :class="probeResult.ok ? 'bg-emerald-50 text-emerald-700 dark:bg-emerald-950/40 dark:text-emerald-300' : 'bg-red-50 text-red-600 dark:bg-red-950/40 dark:text-red-300'"
            >
              {{ probeResult.ok ? '✓ ' : '✕ ' }}{{ probeResult.reason }}
            </view>

            <text class="text-xs text-muted">
              设置后，图床、短链接、文本快传、文件快传、便签与纪念日分享生成的外链将自动使用该域名；且 Worker 会自动拦截该域名上的所有登录与管理接口。
            </text>
          </view>

          <view class="flex justify-end gap-2 pt-1">
            <wd-button :loading="loading" plain @click="load">
              重置
            </wd-button>
            <wd-button type="primary" :loading="saving" @click="save">
              保存配置
            </wd-button>
          </view>
        </view>
      </ot-panel>

      <!-- 外链生成效果预览 -->
      <ot-panel title="外链生成效果预览">
        <view class="flex flex-col gap-2 text-xs">
          <view class="flex items-center justify-between gap-2 rounded-lg bg-gray-50 px-3 py-2 dark:bg-gray-800/40">
            <text class="shrink-0 text-gray-500">
              图床外链
            </text>
            <text class="truncate text-gray-800 font-mono dark:text-gray-200">
              {{ previewOrigin }}/i/AB23CD.webp
            </text>
          </view>
          <view class="flex items-center justify-between gap-2 rounded-lg bg-gray-50 px-3 py-2 dark:bg-gray-800/40">
            <text class="shrink-0 text-gray-500">
              短链接
            </text>
            <text class="truncate text-gray-800 font-mono dark:text-gray-200">
              {{ previewOrigin }}/s/AB23CD
            </text>
          </view>
          <view class="flex items-center justify-between gap-2 rounded-lg bg-gray-50 px-3 py-2 dark:bg-gray-800/40">
            <text class="shrink-0 text-gray-500">
              快传提取页
            </text>
            <text class="truncate text-gray-800 font-mono dark:text-gray-200">
              {{ previewOrigin }}/#/pages-tools/filedrop/index?code=AB23CD
            </text>
          </view>
        </view>
      </ot-panel>

      <!-- Cloudflare 配置指引 -->
      <ot-panel title="Cloudflare 配置指引">
        <view class="flex flex-col gap-2 text-xs text-muted leading-relaxed">
          <text>1. 登录 Cloudflare 控制台 → Workers & Pages → 当前项目 → Settings → Domains & Routes，将「外链域名」（如 s.example.com）添加为自定义域。</text>
          <text>2. 在 Cloudflare Zero Trust → Access → Applications 中，仅对「管理域名」开启 Access 保护，不要为「外链域名」添加 Access 策略。</text>
          <text>3. 保存上方配置后点击「检测连通性」，确认返回绿色提示即可全站生效。</text>
        </view>
      </ot-panel>
    </view>

    <!-- 多存储引擎可视化、配置与接入教程（按 Tab 显示） -->
    <StoragePanel v-show="activeTab !== 'domain'" :section="activeTab === 'domain' ? 'storage' : activeTab" />
  </view>
</template>
