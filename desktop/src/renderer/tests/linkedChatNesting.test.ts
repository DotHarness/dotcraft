import { describe, expect, it } from 'vitest'
import { foldNestedEntries, nestStartedChats, nestedRootCount, previewNestedEntries } from '../components/sidebar/linkedChatNesting'

const id = (value: string): string => value

describe('nestStartedChats', () => {
  it('places started chats under their starter in list order and leaves others in place', () => {
    const parents = new Map([['b', 'a'], ['c', 'b'], ['d', 'missing'], ['e', 'a']])
    const entries = nestStartedChats(['b', 'x', 'a', 'd', 'c', 'e'], id, (value) => parents.get(value))

    expect(entries.map(({ item, depth }) => [item, depth])).toEqual([
      ['x', 0], ['a', 0], ['b', 1], ['c', 2], ['e', 1], ['d', 0]
    ])
    expect(nestedRootCount(entries)).toBe(3)
  })
})

describe('previewNestedEntries', () => {
  it('counts only top-level chats and keeps the open chat with its family', () => {
    const parents = new Map([['a1', 'a'], ['c1', 'c']])
    const entries = nestStartedChats(['a', 'a1', 'b', 'c', 'c1'], id, (value) => parents.get(value))

    expect(previewNestedEntries(entries, 1, id, null).map(({ item }) => item)).toEqual(['a', 'a1'])
    expect(previewNestedEntries(entries, 1, id, 'c1').map(({ item }) => item)).toEqual(['a', 'a1', 'c', 'c1'])
  })
})

describe('foldNestedEntries', () => {
  const parents = new Map([['a1', 'a'], ['a2', 'a1'], ['b1', 'b']])
  const entries = nestStartedChats(['a', 'a1', 'a2', 'b', 'b1', 'c'], id, (value) => parents.get(value))

  it('hides every chat under a folded head and reports what it hid', () => {
    const { visible, families } = foldNestedEntries(entries, id, (value) => value === 'a', null)

    expect(visible.map(({ item }) => item)).toEqual(['a', 'b', 'b1', 'c'])
    expect(families.get('a')).toEqual({ folded: true, hidden: ['a1', 'a2'] })
    expect(families.get('b')).toEqual({ folded: false, hidden: [] })
    expect(families.has('c')).toBe(false)
  })

  it('keeps the family of the open chat unfolded', () => {
    const { visible, families } = foldNestedEntries(entries, id, () => true, 'a2')

    expect(visible.map(({ item }) => item)).toEqual(['a', 'a1', 'a2', 'b', 'c'])
    expect(families.get('a')?.folded).toBe(false)
    expect(families.get('b')?.folded).toBe(true)
  })
})
