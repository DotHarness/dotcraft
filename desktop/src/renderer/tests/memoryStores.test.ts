import { describe, expect, it } from 'vitest'
import type { MemoryFs } from '../components/memory/data/memoryFs'
import { deleteEntry } from '../components/memory/data/entrySave'
import { loadStore, type MemoryStore } from '../components/memory/data/stores'

const STORE = 'C:\\ws\\.craft\\memory'

function fakeFs(files: Record<string, string>, onRead?: (path: string, map: Map<string, string>) => void): MemoryFs & { files: Map<string, string> } {
  const map = new Map(Object.entries(files).map(([name, text]) => [`${STORE}\\${name}`, text]))
  return {
    files: map,
    readText: async (path) => {
      onRead?.(path, map)
      return map.get(path) ?? null
    },
    writeText: async (path, text) => { map.set(path, text) },
    remove: async (path) => { map.delete(path) },
    listFiles: async () => [...map.keys()].map((path) => path.slice(STORE.length + 1)),
    modifiedAt: async () => 0,
    ensureDirectory: async () => undefined
  }
}

const store = (writable: boolean): MemoryStore => ({ key: 'workspace', kind: 'workspace', scope: null, id: null, path: STORE, displayName: '', writable })
const memory = '---\nname: role\ndescription: what the user does\nmetadata:\n  type: user\n---\n\nBody\n'

describe('loading a store', () => {
  it('writes the synced index for a writable store', async () => {
    const fs = fakeFs({ 'role.md': memory, 'MEMORY.md': '- [Gone](gone.md) — x\n' })
    await loadStore(fs, store(true))
    expect(fs.files.get(`${STORE}\\MEMORY.md`)).toBe('- [Role](role.md) — what the user does\n')
  })

  it('leaves a read-only store untouched', async () => {
    const fs = fakeFs({ 'role.md': memory })
    await loadStore(fs, store(false))
    expect(fs.files.has(`${STORE}\\MEMORY.md`)).toBe(false)
  })

  it('keeps pointers to files that fail to read', async () => {
    const fs = fakeFs({ 'role.md': memory, 'MEMORY.md': '- [Role](role.md) — mine\n' })
    fs.readText = async (path) => path.endsWith('role.md') ? null : fs.files.get(path) ?? null
    const contents = await loadStore(fs, store(true))
    expect(fs.files.get(`${STORE}\\MEMORY.md`)).toBe('- [Role](role.md) — mine\n')
    expect(contents.entries).toEqual([])
  })

  it('skips the sync when the store directory is not listed', async () => {
    const fs = fakeFs({ 'MEMORY.md': '- [Role](role.md) — mine\n' })
    fs.listFiles = async () => null
    await loadStore(fs, store(true))
    expect(fs.files.get(`${STORE}\\MEMORY.md`)).toBe('- [Role](role.md) — mine\n')
  })

  it('does not rewrite the index while loading the shared personal store', async () => {
    const fs = fakeFs({ 'role.md': memory, 'MEMORY.md': '- [Other](other.md) — concurrent\n' })
    const personalStore: MemoryStore = { ...store(true), key: 'personal', kind: 'personal' }
    await loadStore(fs, personalStore)
    expect(fs.files.get(`${STORE}\\MEMORY.md`)).toBe('- [Other](other.md) — concurrent\n')
  })

  it('leaves the index alone when browsing a project that is not in the foreground', async () => {
    const fs = fakeFs({ 'role.md': memory })
    await loadStore(fs, store(true), false)
    expect(fs.files.has(`${STORE}\\MEMORY.md`)).toBe(false)
  })

  it('skips the write when the index changed after it was read', async () => {
    let reads = 0
    const fs = fakeFs({ 'role.md': memory, 'MEMORY.md': '' }, (path, map) => {
      if (path.endsWith('MEMORY.md') && ++reads === 2) map.set(path, '- [Other](other.md)\n')
    })
    await loadStore(fs, store(true))
    expect(fs.files.get(`${STORE}\\MEMORY.md`)).toBe('- [Other](other.md)\n')
  })
})

describe('deleting a memory', () => {
  it('removes the file and its index line', async () => {
    const fs = fakeFs({ 'role.md': memory, 'MEMORY.md': '- [Role](role.md) — x\n- [B](b.md) — y\n' })
    await deleteEntry(fs, STORE, 'role.md')
    expect([...fs.files]).toEqual([[`${STORE}\\MEMORY.md`, '- [B](b.md) — y\n']])
  })
})
