import { readdir } from 'node:fs/promises'
import { createConnection } from 'node:net'
import { platform } from 'node:os'
import { join } from 'node:path'
import {
  BrowserUseBackendFrameDecoder,
  WINDOWS_PIPE_ROOT,
  browserUsePipeDirectory,
  encodeBrowserUseBackendFrame
} from './browserUseBackendServer'

const WINDOWS_EXTENSION_PREFIX = 'dotcraft-browser-use-extension-'
const UNIX_EXTENSION_PATTERN = /^extension-.+\.sock$/
const REQUEST_TIMEOUT_MS = 2_000

export async function listExtensionBackendPipes(): Promise<string[]> {
  try {
    if (platform() === 'win32') {
      return (await readdir(WINDOWS_PIPE_ROOT))
        .filter((name) => name.toLowerCase().startsWith(WINDOWS_EXTENSION_PREFIX))
        .map((name) => `${WINDOWS_PIPE_ROOT}${name}`)
    }
    const dir = browserUsePipeDirectory()
    return (await readdir(dir)).filter((name) => UNIX_EXTENSION_PATTERN.test(name)).map((name) => join(dir, name))
  } catch {
    return []
  }
}

export function requestExtensionBackend(
  path: string,
  method: string,
  params: Record<string, unknown> = {},
  timeoutMs = REQUEST_TIMEOUT_MS
): Promise<unknown> {
  return new Promise((resolve, reject) => {
    const socket = createConnection(path)
    const decoder = new BrowserUseBackendFrameDecoder()
    let settled = false
    const finish = (error: Error | null, value?: unknown) => {
      if (settled) return
      settled = true
      clearTimeout(timer)
      socket.destroy()
      if (error) reject(error)
      else resolve(value)
    }
    const timer = setTimeout(() => finish(new Error(`Browser extension backend did not answer ${method}.`)), timeoutMs)
    socket.once('error', (error) => finish(error))
    socket.once('close', () => finish(new Error('Browser extension backend closed the connection.')))
    socket.once('connect', () => socket.write(encodeBrowserUseBackendFrame({ jsonrpc: '2.0', id: 1, method, params })))
    socket.on('data', (chunk) => {
      let frames: string[]
      try {
        frames = decoder.push(chunk)
      } catch (error) {
        finish(error as Error)
        return
      }
      for (const frame of frames) {
        let message: { id?: unknown; result?: unknown; error?: { message?: unknown } }
        try {
          message = JSON.parse(frame)
        } catch {
          continue
        }
        if (message.id !== 1) continue
        if (message.error) finish(new Error(String(message.error.message ?? 'Browser extension backend error.')))
        else finish(null, message.result)
      }
    })
  })
}

export async function notifyExtensionTurnEnded(sessionId: string, turnId: string, isSubagent: boolean): Promise<void> {
  const params = { session_id: sessionId, turn_id: turnId, ...(isSubagent ? { isSubagent: true } : {}) }
  const pipes = await listExtensionBackendPipes()
  await Promise.all(pipes.map((path) => requestExtensionBackend(path, 'turnEnded', params).catch(() => undefined)))
}

export interface ExtensionBackendProbe {
  candidateCount: number
  families: string[]
}

export async function probeExtensionBackends(): Promise<ExtensionBackendProbe> {
  const pipes = await listExtensionBackendPipes()
  const infos = await Promise.all(pipes.map((path) => requestExtensionBackend(path, 'getInfo').catch(() => null)))
  const families = infos.flatMap((value) => {
    const info = value && typeof value === 'object' ? value as Record<string, unknown> : null
    return info?.type === 'extension' && typeof info.family === 'string' ? [info.family] : []
  })
  return { candidateCount: pipes.length, families }
}
