import { lstat, mkdir, readdir, readFile, rm, rmdir, stat, writeFile } from 'node:fs/promises'
import { homedir } from 'node:os'
import { dirname, join } from 'node:path'
import {
  isConductorRecord,
  MEMORY_INDEX_FILE,
  spaceSharedMemory,
  type OwnedThreadMemoryFile,
  type OwnedThreadRecord,
  type OwnedThreadRequest
} from '../../shared/ownedThreads'

const INDEX_POINTER = /^\s*[-*+]\s+\[[^\]]*\]\((?:\.\/)?([^)\s]+)\)/

async function storeDirectory(
  record: Pick<OwnedThreadRecord, 'pluginId' | 'key'>,
  ownerId?: string
): Promise<string | null> {
  if (!isConductorRecord(record)) return null
  const id = spaceSharedMemory(record.key, true)?.id
  if (!id || (ownerId !== undefined && id !== ownerId)) return null
  const root = join(homedir(), '.craft', 'shared-memory')
  const store = join(root, id)
  const directory = join(store, 'memory')
  for (const path of [root, store, directory]) {
    const entry = await lstat(path).catch(missingAs(null))
    if (!entry) return ownerId ? directory : null
    if (!entry.isDirectory()) return null
  }
  return directory
}

export async function ensureOwnedThreadMemory(request: OwnedThreadRequest): Promise<void> {
  const binding = request.config.sharedMemory
  if (!binding?.own) return
  const directory = await storeDirectory(request, binding.id)
  if (!directory) throw new Error('Invalid Space memory binding.')
  await mkdir(directory, { recursive: true })
}

async function listFileNames(directory: string): Promise<string[]> {
  const entries = await readdir(directory, { withFileTypes: true }).catch(missingAs([]))
  return entries
    .filter((entry) => entry.isFile() && /\.md$/i.test(entry.name))
    .map((entry) => entry.name)
}

export async function listOwnedThreadMemory(record: OwnedThreadRecord): Promise<OwnedThreadMemoryFile[]> {
  const directory = await storeDirectory(record)
  if (!directory) return []
  const files = await Promise.all((await listFileNames(directory)).map(async (fileName) => {
    const path = join(directory, fileName)
    const [text, { mtime }] = await Promise.all([readFile(path, 'utf8'), stat(path)])
    return { fileName, text, modifiedAt: mtime.toISOString() }
  }))
  return files.sort((a, b) => b.modifiedAt.localeCompare(a.modifiedAt))
}

export async function deleteOwnedThreadMemoryFile(record: OwnedThreadRecord, fileName: string): Promise<void> {
  const directory = await storeDirectory(record)
  if (!directory || fileName.toLowerCase() === MEMORY_INDEX_FILE.toLowerCase()) return
  const files = await listFileNames(directory)
  if (!files.includes(fileName)) return
  await rm(join(directory, fileName), { force: true })
  if (!files.includes(MEMORY_INDEX_FILE)) return
  const indexPath = join(directory, MEMORY_INDEX_FILE)
  const index = await readFile(indexPath, 'utf8').catch(missingAs(''))
  const kept = index.split('\n').filter((line) => INDEX_POINTER.exec(line)?.[1] !== fileName).join('\n')
  if (kept !== index) await writeFile(indexPath, kept, 'utf8')
}

export async function deleteOwnedThreadMemory(record: OwnedThreadRecord): Promise<void> {
  const directory = await storeDirectory(record)
  if (!directory) return
  await rm(directory, { recursive: true, force: true })
  await rmdir(dirname(directory)).catch((error: NodeJS.ErrnoException) => {
    if (error.code !== 'ENOENT' && error.code !== 'ENOTEMPTY') throw error
  })
}

function missingAs<T>(value: T): (error: NodeJS.ErrnoException) => T {
  return (error) => {
    if (error.code === 'ENOENT') return value
    throw error
  }
}
