import type { MemoryStoreInfo } from '@dotcraft/sdk/contracts'
import { joinHostPath } from './hostPath'
import { memoryName, parseMemoryFile } from './memoryFile'
import type { MemoryFs } from './memoryFs'
import { saveIndex } from './entrySave'
import { INDEX_FILE, isMemoryFile, syncIndex } from './memoryIndex'
import type { MemoryClient } from './client'

export interface MemoryStore {
  key: string
  kind: 'personal' | 'workspace' | 'scope' | 'attached'
  scope: string | null
  id: string | null
  path: string
  displayName: string
  writable: boolean
}

export interface MemoryEntry {
  storeKey: string
  fileName: string
  name: string
  description: string
  type: string
  body: string
  modifiedAtMs: number
}

export interface StoreContents {
  store: MemoryStore
  entries: MemoryEntry[]
}

export const PERSONAL_STORE_ID = 'personal'

function toStore(info: MemoryStoreInfo): MemoryStore {
  const kind = info.kind === 'personal' || info.kind === 'scope' || info.kind === 'attached' ? info.kind : 'workspace'
  const scope = info.scope ?? null
  const id = info.id ?? null
  return {
    key: kind === 'workspace' || kind === 'personal' ? kind : `${kind}:${scope ?? id ?? ''}`,
    kind,
    scope,
    id,
    path: info.path ?? '',
    displayName: info.displayName ?? scope ?? id ?? '',
    writable: info.writable === true
  }
}

export async function listStores(client: MemoryClient): Promise<MemoryStore[]> {
  const { stores = [] } = await client.request('memory/listStores', {})
  return stores.map(toStore)
}

export async function loadStore(fs: MemoryFs, store: MemoryStore, keepIndex = true): Promise<StoreContents> {
  const listed = await fs.listFiles(store.path)
  const names = (listed ?? []).filter(isMemoryFile)
  const [indexText, entries] = await Promise.all([
    fs.readText(joinHostPath(store.path, INDEX_FILE)),
    Promise.all(names.map(async (fileName): Promise<MemoryEntry | null> => {
      const path = joinHostPath(store.path, fileName)
      const [text, modifiedAtMs] = await Promise.all([fs.readText(path), fs.modifiedAt(path).catch(() => 0)])
      if (text == null) return null
      const parsed = parseMemoryFile(text)
      return {
        storeKey: store.key,
        fileName,
        name: parsed.name || memoryName(fileName),
        description: parsed.description,
        type: parsed.type,
        body: parsed.body,
        modifiedAtMs
      }
    }))
  ])
  const present = entries.filter((entry): entry is MemoryEntry => entry != null)
    .sort((a, b) => b.modifiedAtMs - a.modifiedAtMs || a.fileName.localeCompare(b.fileName))
  if (keepIndex && store.writable && store.kind !== 'personal' && listed != null) await syncStoreIndex(fs, store, indexText, names, present)
  return { store, entries: present }
}

async function syncStoreIndex(fs: MemoryFs, store: MemoryStore, indexText: string | null, files: readonly string[], entries: readonly MemoryEntry[]): Promise<void> {
  const next = syncIndex(indexText, files, new Map(entries.map((entry) => [entry.fileName, entry.description])))
  if (next != null) await saveIndex(fs, store.path, indexText, next).catch(() => undefined)
}

export function matchesSearch(entry: MemoryEntry, query: string): boolean {
  const needle = query.trim().toLowerCase()
  if (!needle) return true
  return [entry.name, entry.fileName, entry.description, entry.body].some((field) => field.toLowerCase().includes(needle))
}
