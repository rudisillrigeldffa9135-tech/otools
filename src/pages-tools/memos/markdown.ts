export interface MemoTagNode {
  name: string
  fullTag: string
  count: number
  children: MemoTagNode[]
}

export type InlineSpan
  = | { type: 'text', text: string }
    | { type: 'bold', text: string }
    | { type: 'italic', text: string }
    | { type: 'strike', text: string }
    | { type: 'code', text: string }
    | { type: 'tag', text: string, tag: string }
    | { type: 'link', text: string, href: string }

export type MemoBlock
  = | { type: 'codeblock', lang: string, code: string }
    | { type: 'todo', index: number, checked: boolean, spans: InlineSpan[] }
    | { type: 'quote', spans: InlineSpan[] }
    | { type: 'bullet', spans: InlineSpan[] }
    | { type: 'paragraph', spans: InlineSpan[] }

const TAG_CHAR_RE = /^[\w\u4E00-\u9FA5][\w\u4E00-\u9FA5/-]{0,40}/

/** 忽略 fenced code block 和 inline code 后提取所有 #标签（支持 #一级/二级） */
export function extractTags(content: string): string[] {
  const withoutCodeBlocks = content.replace(/```[\s\S]*?```/g, ' ')
  const withoutInlineCode = withoutCodeBlocks.replace(/`[^`\n]+`/g, ' ')
  const set = new Set<string>()
  const re = /(^|[\s,，。；;、()（）[\]])#([\w\u4E00-\u9FA5][\w\u4E00-\u9FA5/-]{0,40})/g
  let m: RegExpExecArray | null = re.exec(withoutInlineCode)
  while (m) {
    const raw = m[2].replace(/\/+$/, '')
    if (raw && !/^\d+$/.test(raw))
      set.add(raw)
    m = re.exec(withoutInlineCode)
  }
  return Array.from(set).slice(0, 30)
}

export function matchTagFilter(tags: string[], filterTag: string): boolean {
  const target = filterTag.trim().replace(/^#/, '')
  if (!target)
    return true
  return tags.some(t => t === target || t.startsWith(`${target}/`))
}

export function hasAnyTodo(content: string): boolean {
  return /(?:^|\n)[ \t]*[-*]\s\[[ x]\]\s/i.test(content)
}

/** 切换正文中第 todoIndex 个（从 0 开始）复选框的完成状态 */
export function toggleTodoLine(content: string, todoIndex: number): string {
  let idx = 0
  let inFence = false
  const lines = content.split('\n')
  const updated = lines.map((line) => {
    if (/^\s*```/.test(line)) {
      inFence = !inFence
      return line
    }
    if (inFence)
      return line
    const m = line.match(/^([ \t]*[-*]\s\[)([ x])(\]\s.*)$/i)
    if (!m)
      return line
    if (idx === todoIndex) {
      idx++
      const next = m[2] === ' ' ? 'x' : ' '
      return `${m[1]}${next}${m[3]}`
    }
    idx++
    return line
  })
  return updated.join('\n')
}

export function parseInlineSpans(line: string): InlineSpan[] {
  const out: InlineSpan[] = []
  let i = 0
  let buf = ''

  const flush = () => {
    if (buf) {
      out.push({ type: 'text', text: buf })
      buf = ''
    }
  }

  while (i < line.length) {
    const rest = line.slice(i)

    // 行内代码 `code`
    if (line[i] === '`') {
      const end = line.indexOf('`', i + 1)
      if (end > i + 1) {
        flush()
        out.push({ type: 'code', text: line.slice(i + 1, end) })
        i = end + 1
        continue
      }
    }

    // 链接 [text](https://...)
    const linkMatch = rest.match(/^\[([^\]\n]+)\]\((https?:\/\/[^\s)]+)\)/)
    if (linkMatch) {
      flush()
      out.push({ type: 'link', text: linkMatch[1], href: linkMatch[2] })
      i += linkMatch[0].length
      continue
    }

    // 裸 URL
    const urlMatch = rest.match(/^https?:\/\/[^\s<>"')]+/)
    if (urlMatch) {
      flush()
      out.push({ type: 'link', text: urlMatch[0], href: urlMatch[0] })
      i += urlMatch[0].length
      continue
    }

    // 加粗 **text**
    if (rest.startsWith('**')) {
      const end = line.indexOf('**', i + 2)
      if (end > i + 2) {
        flush()
        out.push({ type: 'bold', text: line.slice(i + 2, end) })
        i = end + 2
        continue
      }
    }

    // 删除线 ~~text~~
    if (rest.startsWith('~~')) {
      const end = line.indexOf('~~', i + 2)
      if (end > i + 2) {
        flush()
        out.push({ type: 'strike', text: line.slice(i + 2, end) })
        i = end + 2
        continue
      }
    }

    // 斜体 *text*
    if (line[i] === '*' && line[i + 1] !== '*' && line[i + 1] !== ' ') {
      const end = line.indexOf('*', i + 1)
      if (end > i + 1) {
        flush()
        out.push({ type: 'italic', text: line.slice(i + 1, end) })
        i = end + 1
        continue
      }
    }

    // 标签 #tag
    if (line[i] === '#') {
      const prev = i === 0 ? ' ' : line[i - 1]
      if (/[\s,，。；;、()（）[\]]/.test(prev)) {
        const tagMatch = rest.slice(1).match(TAG_CHAR_RE)
        if (tagMatch) {
          const tag = tagMatch[0].replace(/\/+$/, '')
          if (tag && !/^\d+$/.test(tag)) {
            flush()
            out.push({ type: 'tag', text: `#${tag}`, tag })
            i += 1 + tag.length
            continue
          }
        }
      }
    }

    buf += line[i]
    i++
  }

  flush()
  return out
}

export function parseMemoBlocks(content: string): MemoBlock[] {
  const lines = content.split('\n')
  const blocks: MemoBlock[] = []
  let inCode = false
  let codeLang = ''
  let codeLines: string[] = []
  let todoIndex = 0

  for (const line of lines) {
    const fence = line.match(/^\s*```(\w*)\s*$/)
    if (fence) {
      if (inCode) {
        blocks.push({ type: 'codeblock', lang: codeLang, code: codeLines.join('\n') })
        inCode = false
        codeLang = ''
        codeLines = []
      }
      else {
        inCode = true
        codeLang = fence[1] || ''
      }
      continue
    }

    if (inCode) {
      codeLines.push(line)
      continue
    }

    const todoMatch = line.match(/^[ \t]*[-*]\s\[([ x])\]\s(.*)$/i)
    if (todoMatch) {
      blocks.push({
        type: 'todo',
        index: todoIndex++,
        checked: todoMatch[1].toLowerCase() === 'x',
        spans: parseInlineSpans(todoMatch[2]),
      })
      continue
    }

    const quoteMatch = line.match(/^>\s?(.*)$/)
    if (quoteMatch) {
      blocks.push({ type: 'quote', spans: parseInlineSpans(quoteMatch[1]) })
      continue
    }

    const bulletMatch = line.match(/^[ \t]*[-*]\s(\S.*)$/)
    if (bulletMatch) {
      blocks.push({ type: 'bullet', spans: parseInlineSpans(bulletMatch[1]) })
      continue
    }

    if (line.trim() === '') {
      if (blocks.length && blocks[blocks.length - 1].type === 'paragraph')
        continue
      continue
    }

    blocks.push({ type: 'paragraph', spans: parseInlineSpans(line) })
  }

  if (inCode && codeLines.length)
    blocks.push({ type: 'codeblock', lang: codeLang, code: codeLines.join('\n') })

  return blocks
}

export function buildTagTree(stats: { tag: string, count: number }[]): MemoTagNode[] {
  const root: MemoTagNode[] = []
  const nodeMap = new Map<string, MemoTagNode>()

  for (const { tag, count } of stats) {
    const parts = tag.split('/').filter(Boolean)
    let path = ''
    let siblings = root
    for (let i = 0; i < parts.length; i++) {
      const part = parts[i]
      path = path ? `${path}/${part}` : part
      let node = nodeMap.get(path)
      if (!node) {
        node = { name: part, fullTag: path, count: 0, children: [] }
        nodeMap.set(path, node)
        siblings.push(node)
      }
      if (i === parts.length - 1)
        node.count += count
      siblings = node.children
    }
  }

  const sortNodes = (nodes: MemoTagNode[]) => {
    nodes.sort((a, b) => b.count - a.count || a.name.localeCompare(b.name, 'zh'))
    nodes.forEach(n => sortNodes(n.children))
  }
  sortNodes(root)
  return root
}
