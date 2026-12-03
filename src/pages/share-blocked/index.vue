<script lang="ts" setup>
definePage({
  layout: false,
  style: { navigationBarTitleText: '公开分享域' },
})
</script>

<template>
  <view class="min-h-screen flex items-center justify-center bg-gray-50 p-6 dark:bg-gray-950">
    <view class="max-w-md w-full flex flex-col items-center gap-3 border border-gray-200 rounded-2xl bg-white p-8 text-center shadow-sm dark:border-gray-800 dark:bg-gray-900">
      <view class="i-carbon-share text-4xl text-blue-500" />
      <text class="text-lg text-gray-900 font-600 dark:text-gray-100">
        公开分享域名
      </text>
      <text class="text-sm text-gray-500 leading-relaxed dark:text-gray-400">
        当前域名仅用于公开外链与分享访问（图床外链、短链跳转、快传提取与分享页），不提供登录或后台管理功能。
      </text>
    </view>
  </view>
</template>
