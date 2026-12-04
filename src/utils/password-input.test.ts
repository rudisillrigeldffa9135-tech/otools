import { describe, expect, it } from 'vitest'
import { pwdMaskClass, USE_NATIVE_PASSWORD, useNativePassword } from './password-input'

describe('password-input', () => {
  it('toggles mask class and native password consistently', () => {
    expect(useNativePassword(true)).toBe(USE_NATIVE_PASSWORD)
    expect(useNativePassword(false)).toBe(false)
    expect(pwdMaskClass(true)).toBe(USE_NATIVE_PASSWORD ? '' : 'ot-pwd-mask')
    expect(pwdMaskClass(false)).toBe('')
  })
})
