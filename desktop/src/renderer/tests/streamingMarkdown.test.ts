import { describe, it, expect } from 'vitest'
import { findTrailingOpenFenceLine, repairStreamingMarkdown, streamingMarkdownBlocks } from '../components/conversation/streamingMarkdown'

describe('streamingMarkdownBlocks', () => {
  it('keeps context-dependent Markdown in one document', () => {
    for (const content of [
      '- first\n\n- second',
      '1. first\n\n2. second',
      '> quoted\n\n> again',
      '    indented\n\n    code',
      '```ts\na\n\nb\n```',
      '~~~\na\n\nb\n~~~',
      'a[^1]\n\n[^1]: note',
      '| a | b |\n|---|---|',
      '$$\na\n\nb\n$$',
      '\\[\na\n\nb\n\\]',
      '<pre>one\n\ntwo</pre>'
    ]) {
      const source = 'Before\n\n' + content + '\n\nAfter'
      expect(streamingMarkdownBlocks(source)).toEqual(['Before', content + '\n\nAfter'])
    }
  })

  it('bounds retained paragraphs without losing the rest or repairing earlier text', () => {
    const prefix = 'Unmatched `tick\n\n' + 'Paragraph\n\n'.repeat(150)
    const blocks = streamingMarkdownBlocks(prefix + 'Last **word')
    expect(blocks.length).toBeLessThanOrEqual(100)
    expect(blocks.join('\n\n')).toBe(prefix + 'Last **word**')
  })
})

describe('repairStreamingMarkdown', () => {
  it('closes an open code span and drops a lone opening backtick', () => {
    expect(repairStreamingMarkdown('使用 `config-lo')).toBe('使用 `config-lo`')
    expect(repairStreamingMarkdown('run ``a`b')).toBe('run ``a`b``')
    expect(repairStreamingMarkdown('使用 `')).toBe('使用 ')
    expect(repairStreamingMarkdown('done `a` and `b`')).toBe('done `a` and `b`')
    expect(repairStreamingMarkdown('escaped \\`tick')).toBe('escaped \\`tick')
  })

  it('leaves an open fenced block and its content alone', () => {
    const open = 'intro\n\n```ts\nconst a = `x\n'
    expect(repairStreamingMarkdown(open)).toBe(open)
    expect(repairStreamingMarkdown('```\n`a\n```\n\nnow `b')).toBe('```\n`a\n```\n\nnow `b`')
  })

  it('only repairs the last paragraph', () => {
    expect(repairStreamingMarkdown('stray ` tick\n\nnext `co')).toBe('stray ` tick\n\nnext `co`')
  })

  it('closes emphasis and drops a bare trailing marker', () => {
    expect(repairStreamingMarkdown('this is **bol')).toBe('this is **bol**')
    expect(repairStreamingMarkdown('this is *ita')).toBe('this is *ita*')
    expect(repairStreamingMarkdown('this is **')).toBe('this is ')
    expect(repairStreamingMarkdown('**bold `co')).toBe('**bold `co`**')
    expect(repairStreamingMarkdown('a * b')).toBe('a * b')
    expect(repairStreamingMarkdown('* item one')).toBe('* item one')
    expect(repairStreamingMarkdown('`a*b` and *c')).toBe('`a*b` and *c*')
  })

  it('holds back partial links and images until they complete', () => {
    expect(repairStreamingMarkdown('see [the do')).toBe('see ')
    expect(repairStreamingMarkdown('see [the docs](https://exa')).toBe('see ')
    expect(repairStreamingMarkdown('see [the docs](https://example.com) now')).toBe('see [the docs](https://example.com) now')
    expect(repairStreamingMarkdown('- [ ] task')).toBe('- [ ] task')
    expect(repairStreamingMarkdown('text\n![alt](http')).toBe('text\n')
    expect(repairStreamingMarkdown('`arr[0` is')).toBe('`arr[0` is')
  })
})

describe('findTrailingOpenFenceLine', () => {
  it('returns the opening line for an unclosed fence and null once closed', () => {
    expect(findTrailingOpenFenceLine('Intro\n\n```mermaid\nflowchart LR\n  A --> B')).toBe(3)
    expect(findTrailingOpenFenceLine('```me')).toBe(1)
    expect(findTrailingOpenFenceLine('```mermaid\nflowchart LR\n``')).toBe(1)
    expect(findTrailingOpenFenceLine('```mermaid\nflowchart LR\n  A --> B\n```')).toBeNull()
    expect(
      findTrailingOpenFenceLine([
        '```mermaid',
        'flowchart LR',
        '  A --> B',
        '```',
        '',
        '```mermaid',
        'sequenceDiagram',
        '  A->>B'
      ].join('\n'))
    ).toBe(6)
  })
})
