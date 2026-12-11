import { describe, expect, it } from 'vitest'
import { looksLikeLxScript, parseLxSourceHeader } from './music'

describe('music LX source helpers', () => {
  it('parses @name, @version, @author from LX source header', () => {
    const script = `/**
     * @name 测试音源
     * @version 2.1.0
     * @author Tester
     * @description demo
     */
    const { EVENT_NAMES, on } = globalThis.lx;
    on(EVENT_NAMES.request, ({ action }) => action === 'musicUrl' ? Promise.resolve('') : Promise.reject());`
    expect(looksLikeLxScript(script)).toBe(true)
    expect(parseLxSourceHeader(script)).toEqual({
      name: '测试音源',
      version: '2.1.0',
      author: 'Tester',
      description: 'demo',
    })
  })
})
