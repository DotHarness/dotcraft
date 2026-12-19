import { describe, expect, it } from 'vitest'
import { parseComposerTrigger } from './richInputQueries'

describe('composer queries at the caret', () => {
  it.each([
    ['see /old /设计 tools', '/设计 tools'],
    ['use ($tools\\build', '$tools\\build'],
    ['/old\uFFFC/test/path', '/test/path'],
    ['/old @file', '@file'],
    ['```ts\ncode\n```\n/test', '/test']
  ])('limits replacement to the active trigger in %s', (before, expected) => {
    const match = parseComposerTrigger(before)!
    expect(match.trigger + match.query).toBe(expected)
    expect(before.slice(match.start, match.end)).toBe(expected)
  })

  it.each(['text/abc', 'price $1,200.00', '/done。', '```\n$test', 'code `run /test', '/old\nnext'])(
    'leaves %s as plain text', (before) => {
      expect(parseComposerTrigger(before)).toBeNull()
    }
  )
})
