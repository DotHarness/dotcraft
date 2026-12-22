import { describe, expect, it } from 'vitest'
import { removeIndexEntry, syncIndex } from '../components/memory/data/memoryIndex'

describe('memory index maintenance', () => {
  it('removes only the entry line, matching the target case-insensitively when no line matches exactly', () => {
    expect(removeIndexEntry('- [A](a.md) — x\n- [B](./B.md) — y\n', 'b.md')).toBe('- [A](a.md) — x\n')
  })

  it('keeps case-distinct pointers separate when both files exist', () => {
    const index = '- [Upper](Role.md) — x\n- [Lower](role.md) — y\n'
    expect(removeIndexEntry(index, 'role.md')).toBe('- [Upper](Role.md) — x\n')
  })

  it('links unindexed files and drops pointers to missing files, leaving other lines alone', () => {
    const index = ['# Notes', '- Promo: [A](a.md), [B](b.md)', '- [Gone](gone.md) — y', '- [Site](https://example.com) — z', '- [Nested](sub/x.md)'].join('\n')
    const descriptions = new Map([['new-one.md', 'fresh']])
    expect(syncIndex(index, ['a.md', 'b.md', 'new-one.md'], descriptions)).toBe([
      '# Notes', '- Promo: [A](a.md), [B](b.md)', '- [Site](https://example.com) — z', '- [Nested](sub/x.md)', '- [New one](new-one.md) — fresh'
    ].join('\n') + '\n')
    expect(syncIndex(null, ['a.md'], new Map([['a.md', 'x']]))).toBe('- [A](a.md) — x\n')
  })

  it('reports no change when every file is linked and every pointer resolves', () => {
    expect(syncIndex('- [A](./A.md) — x\r\n', ['a.md'], new Map())).toBeNull()
    expect(syncIndex('- [Notes](my%20notes.md) — x\n', ['my notes.md'], new Map())).toBeNull()
    expect(syncIndex(null, [], new Map())).toBeNull()
  })

  it('skips files a pointer cannot name and clips long hooks to the pointer limit', () => {
    expect(syncIndex(null, ['my notes.md', 'a(1).md'], new Map())).toBeNull()
    const synced = syncIndex(null, ['long.md'], new Map([['long.md', 'x'.repeat(400)]]))!
    expect(synced.trimEnd().length).toBeLessThanOrEqual(200)
    expect(synced.trimEnd().endsWith('…')).toBe(true)
    expect(syncIndex(synced, ['long.md'], new Map())).toBeNull()
  })
})
