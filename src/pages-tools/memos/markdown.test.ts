import { describe, expect, it } from 'vitest'
import {
  buildTagTree,
  extractTags,
  hasAnyTodo,
  matchTagFilter,
  parseMemoBlocks,
  toggleTodoLine,
} from './markdown'

describe('memos markdown helpers', () => {
  it('extracts inline and nested tags while ignoring code blocks', () => {
    const content = [
      '今天完成了一个功能 #工作/后端 #随想',
      '```ts',
      'const a = "#忽略我"',
      '```',
      '行内 `#也忽略` 以及 https://example.com/#anchor 和纯数字 #123',
    ].join('\n')
    expect(extractTags(content)).toEqual(['工作/后端', '随想'])
  })

  it('matches nested tag filters', () => {
    expect(matchTagFilter(['工作/后端', '随想'], '工作')).toBe(true)
    expect(matchTagFilter(['工作/后端'], '工作/后端')).toBe(true)
    expect(matchTagFilter(['工作/后端'], '生活')).toBe(false)
  })

  it('detects and toggles todo lines safely', () => {
    const raw = '今日计划\n- [ ] 买菜\n- [x] 跑步\n- [ ] 读书'
    expect(hasAnyTodo(raw)).toBe(true)
    expect(toggleTodoLine(raw, 0)).toBe('今日计划\n- [x] 买菜\n- [x] 跑步\n- [ ] 读书')
    expect(toggleTodoLine(raw, 1)).toBe('今日计划\n- [ ] 买菜\n- [ ] 跑步\n- [ ] 读书')
  })

  it('parses blocks into safe structured nodes', () => {
    const blocks = parseMemoBlocks('你好 **世界** #标签\n> 引用\n- [ ] 任务\n```js\nconsole.log(1)\n```')
    expect(blocks.map(b => b.type)).toEqual(['paragraph', 'quote', 'todo', 'codeblock'])
  })

  it('builds nested tag tree', () => {
    const tree = buildTagTree([
      { tag: '项目/前端', count: 2 },
      { tag: '项目/后端', count: 3 },
      { tag: '随想', count: 5 },
    ])
    expect(tree[0].fullTag).toBe('随想')
    const project = tree.find(n => n.name === '项目')
    expect(project?.children.length).toBe(2)
    expect(project?.children[0].fullTag).toBe('项目/后端')
  })
})
