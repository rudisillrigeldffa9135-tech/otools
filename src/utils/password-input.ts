/**
 * 密码输入遮罩适配。
 *
 * 移动端浏览器 / WebView 中，原生的 `<input type="password">` 会触发手机系统或输入法的
 * 「安全键盘」，导致无法粘贴、长按复制或使用剪贴板。
 * 因此 H5 端始终使用普通文本输入框，通过 CSS `-webkit-text-security: disc`（`.ot-pwd-mask`）
 * 实现圆点遮罩；仅在不支持该 CSS 属性的非 H5 端（如小程序、App）保留原生 `password` 属性。
 */

let nativePassword = true
// #ifdef H5
nativePassword = false
// #endif

export const USE_NATIVE_PASSWORD = nativePassword

/** 返回当前是否应启用原生 `<input :password>` 属性 */
export function useNativePassword(masked = true): boolean {
  return USE_NATIVE_PASSWORD && masked
}

/** 返回 H5 端 CSS 遮罩类名（明文或非 H5 端返回空字符串） */
export function pwdMaskClass(masked = true): string {
  return !USE_NATIVE_PASSWORD && masked ? 'ot-pwd-mask' : ''
}
