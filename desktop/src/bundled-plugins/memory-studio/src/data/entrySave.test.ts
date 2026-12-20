import { describe, expect, it } from 'vitest'
import { deleteEntry } from './entrySave'
import type { MemoryFs } from './memoryFs'

const STORE = 'C:\\ws\\.craft\\memory'

function fakeFs(files: Record<string, string>): MemoryFs & { files: Map<string, string> } {
  const map = new Map(Object.entries(files).map(([name, text]) => [`${STORE}\\${name}`, text]))
  return {
    files: map,
    readText: async (path) => map.get(path) ?? null,
    writeText: async (path, text) => { map.set(path, text) },
    remove: async (path) => { map.delete(path) },
    listFiles: async () => [...map.keys()].map((path) => path.slice(STORE.length + 1)),
    modifiedAt: async () => 0,
    ensureDirectory: async () => undefined
  }
}

describe('memory entry deletion', () => {
  it('deletes the file and its index line', async () => {
    const fs = fakeFs({
      'role.md': '---\nname: role\ndescription: x\nmetadata:\n  type: user\n---\n\nBody\n',
      'MEMORY.md': '- [Role](role.md) — x\n- [B](b.md) — y\n'
    })
    await deleteEntry(fs, STORE, 'role.md')
    expect(fs.files.has(`${STORE}\\role.md`)).toBe(false)
    expect(fs.files.get(`${STORE}\\MEMORY.md`)).toBe('- [B](b.md) — y\n')
  })

  it('deletes the file even when the index does not exist', async () => {
    const fs = fakeFs({ 'role.md': 'Body\n' })
    await deleteEntry(fs, STORE, 'role.md')
    expect(fs.files.has(`${STORE}\\role.md`)).toBe(false)
  })
})
