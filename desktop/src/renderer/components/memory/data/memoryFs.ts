import type { AppServerRejection } from '../../../../shared/appServerError'
import type { MemoryClient } from './client'

export interface MemoryFs {
  readText(path: string): Promise<string | null>
  writeText(path: string, text: string): Promise<void>
  remove(path: string): Promise<void>
  listFiles(directory: string): Promise<string[] | null>
  modifiedAt(path: string): Promise<number>
  ensureDirectory(directory: string): Promise<void>
}

function isMissing(error: unknown): boolean {
  const code = (error as AppServerRejection).data?.code
  return code === 'FileNotFound' || code === 'DirectoryNotFound'
}

function decodeUtf8(base64: string): string {
  const binary = atob(base64)
  const bytes = new Uint8Array(binary.length)
  for (let i = 0; i < binary.length; i++) bytes[i] = binary.charCodeAt(i)
  return new TextDecoder().decode(bytes)
}

function encodeUtf8(text: string): string {
  const bytes = new TextEncoder().encode(text)
  let binary = ''
  for (let i = 0; i < bytes.length; i += 0x8000) binary += String.fromCharCode(...bytes.subarray(i, i + 0x8000))
  return btoa(binary)
}

export function appServerFs(client: MemoryClient): MemoryFs {
  return {
    async readText(path) {
      try {
        const { dataBase64 } = await client.request('fs/readFile', { path })
        return decodeUtf8(dataBase64)
      } catch (error) {
        if (isMissing(error)) return null
        throw error
      }
    },
    async writeText(path, text) {
      await client.request('fs/writeFile', { path, dataBase64: encodeUtf8(text) })
    },
    async remove(path) {
      await client.request('fs/remove', { path, recursive: false, force: true })
    },
    async listFiles(directory) {
      try {
        const { entries } = await client.request('fs/readDirectory', { path: directory })
        return entries.filter((entry) => entry.isFile).map((entry) => entry.fileName)
      } catch (error) {
        if (isMissing(error)) return null
        throw error
      }
    },
    async modifiedAt(path) {
      const metadata = await client.request('fs/getMetadata', { path })
      return metadata.modifiedAtMs
    },
    async ensureDirectory(directory) {
      await client.request('fs/createDirectory', { path: directory, recursive: true })
    }
  }
}
