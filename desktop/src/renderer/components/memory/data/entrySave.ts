import { joinHostPath } from './hostPath'
import type { MemoryFs } from './memoryFs'
import { INDEX_FILE, removeIndexEntry } from './memoryIndex'

export async function deleteEntry(fs: MemoryFs, storePath: string, fileName: string): Promise<void> {
  await fs.remove(joinHostPath(storePath, fileName))
  const indexText = await fs.readText(joinHostPath(storePath, INDEX_FILE))
  if (indexText == null) return
  const next = removeIndexEntry(indexText, fileName)
  if (next !== indexText) await fs.writeText(joinHostPath(storePath, INDEX_FILE), next)
}

/** Skipped when the index changed since it was read. The next load syncs it. */
export async function saveIndex(fs: MemoryFs, storePath: string, expected: string | null, next: string): Promise<void> {
  const path = joinHostPath(storePath, INDEX_FILE)
  if (await fs.readText(path) !== expected) return
  if (expected == null) await fs.ensureDirectory(storePath)
  await fs.writeText(path, next)
}
