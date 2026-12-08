import { describe, expect, it, vi } from 'vitest'
import { dataUrlToBlob, downloadDataUrlH5, triggerDownloadH5 } from './download'

describe('download helpers', () => {
  it('converts base64 dataUrl to Blob synchronously', async () => {
    const b64 = btoa('hello-png')
    const blob = dataUrlToBlob(`data:image/png;base64,${b64}`)
    expect(blob.type).toBe('image/png')
    expect(await blob.text()).toBe('hello-png')
  })

  it('converts plain encoded dataUrl to Blob', async () => {
    const blob = dataUrlToBlob('data:text/plain;charset=utf-8,hello%20world')
    expect(blob.type).toBe('text/plain')
    expect(await blob.text()).toBe('hello world')
  })

  it('mounts anchor to document.body without target="_blank" and cleans up', () => {
    vi.useFakeTimers()
    const origRevoke = URL.revokeObjectURL
    const revokeMock = vi.fn()
    URL.revokeObjectURL = revokeMock
    const appendSpy = vi.spyOn(document.body, 'appendChild')
    const clickSpy = vi.spyOn(HTMLAnchorElement.prototype, 'click').mockImplementation(() => {})

    try {
      triggerDownloadH5('blob:https://example.com/123', 'test.png', { revokeAfterMs: 15_000 })

      expect(appendSpy).toHaveBeenCalledTimes(1)
      const anchor = appendSpy.mock.calls[0][0] as HTMLAnchorElement
      expect(anchor.tagName).toBe('A')
      expect(anchor.download).toBe('test.png')
      expect(anchor.target).toBe('')
      expect(clickSpy).toHaveBeenCalledTimes(1)

      // Should not revoke synchronously
      expect(revokeMock).not.toHaveBeenCalled()
      vi.advanceTimersByTime(15_000)
      expect(revokeMock).toHaveBeenCalledWith('blob:https://example.com/123')
    }
    finally {
      clickSpy.mockRestore()
      appendSpy.mockRestore()
      URL.revokeObjectURL = origRevoke
      vi.useRealTimers()
    }
  })

  it('converts dataUrl to blob URL when downloading', () => {
    const origCreate = URL.createObjectURL
    const createMock = vi.fn(() => 'blob:mock-1')
    URL.createObjectURL = createMock
    const clickSpy = vi.spyOn(HTMLAnchorElement.prototype, 'click').mockImplementation(() => {})

    try {
      downloadDataUrlH5(`data:image/png;base64,${btoa('abc')}`, 'poster.png')
      expect(createMock).toHaveBeenCalledTimes(1)
      expect(clickSpy).toHaveBeenCalledTimes(1)
    }
    finally {
      clickSpy.mockRestore()
      URL.createObjectURL = origCreate
    }
  })
})
