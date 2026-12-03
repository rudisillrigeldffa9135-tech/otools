import { formatImageLink } from './images'

describe('formatImageLink', () => {
  const url = 'https://otools.example.com/i/AB23CD.webp'

  it('生成 URL / Markdown / HTML / BBCode 外链格式', () => {
    expect(formatImageLink(url, 'demo.png', 'url')).toBe(url)
    expect(formatImageLink(url, 'demo.png', 'markdown')).toBe(`![demo.png](${url})`)
    expect(formatImageLink(url, 'demo.png', 'html')).toBe(`<img src="${url}" alt="demo.png" />`)
    expect(formatImageLink(url, 'demo.png', 'bbcode')).toBe(`[img]${url}[/img]`)
  })

  it('清洗文件名中破坏 Markdown/HTML 结构的特殊字符', () => {
    expect(formatImageLink(url, 'a[1]"<test>.png', 'markdown')).toBe(`![a1test.png](${url})`)
  })
})
