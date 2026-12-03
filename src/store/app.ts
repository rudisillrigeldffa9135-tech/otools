import { defineStore } from 'pinia'
import { computed, ref } from 'vue'
import { getPublicSiteConfig } from '@/api/site'

export type ThemeMode = 'light' | 'dark' | 'auto'

function getSystemTheme(): 'light' | 'dark' {
  // #ifdef H5
  if (window.matchMedia?.('(prefers-color-scheme: dark)').matches)
    return 'dark'
  return 'light'
  // #endif
  // #ifndef H5
  return (uni.getAppBaseInfo?.().theme as 'light' | 'dark') || 'light'
  // #endif
}

export const useAppStore = defineStore(
  'app',
  () => {
    const themeMode = ref<ThemeMode>('auto')
    const systemTheme = ref(getSystemTheme())
    const adminOrigin = ref('')
    const shareOrigin = ref('')

    const isDark = computed(() =>
      themeMode.value === 'auto' ? systemTheme.value === 'dark' : themeMode.value === 'dark',
    )

    function setThemeMode(mode: ThemeMode) {
      themeMode.value = mode
    }

    function toggleDark() {
      themeMode.value = isDark.value ? 'light' : 'dark'
    }

    function syncSystemTheme(theme?: 'light' | 'dark') {
      systemTheme.value = theme || getSystemTheme()
    }

    function setSiteConfig(cfg: { adminOrigin?: string, shareOrigin?: string }) {
      adminOrigin.value = cfg.adminOrigin || ''
      shareOrigin.value = cfg.shareOrigin || ''
    }

    async function fetchSiteConfig() {
      try {
        const cfg = await getPublicSiteConfig()
        setSiteConfig(cfg)
      }
      catch {
        // 忽略启动期网络异常，保留本地缓存
      }
    }

    return {
      themeMode,
      isDark,
      adminOrigin,
      shareOrigin,
      setThemeMode,
      toggleDark,
      syncSystemTheme,
      setSiteConfig,
      fetchSiteConfig,
    }
  },
  {
    persist: {
      paths: ['themeMode', 'adminOrigin', 'shareOrigin'],
    },
  },
)
