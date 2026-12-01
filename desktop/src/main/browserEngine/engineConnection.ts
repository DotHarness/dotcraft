import { createConnection, type Socket } from 'node:net'
import {
  BrowserUseBackendError,
  BrowserUseBackendFrameDecoder,
  encodeBrowserUseBackendFrame,
  isAllowedBrowserUsePipePath
} from '../browserUseBackendServer'

const BACKEND_DISCONNECTED = 'BridgeDisconnected: the browser backend disconnected.'

export type EngineEventListener = (method: string, params: Record<string, unknown>) => void

export interface EngineBackend {
  request(method: string, params: Record<string, unknown>): Promise<unknown>
  onEvent(listener: EngineEventListener): void
  onClose(listener: () => void): void
}

export async function connectBrowserUsePipe(path: string): Promise<EngineBackend> {
  if (!isAllowedBrowserUsePipePath(path)) throw new Error('Refusing to connect to a non-DotCraft browser-use native pipe.')
  const socket = await new Promise<Socket>((resolve, reject) => {
    const connection = createConnection(path)
    connection.once('error', reject)
    connection.once('connect', () => {
      connection.off('error', reject)
      resolve(connection)
    })
  })
  return new PipeBackend(socket)
}

interface PendingRequest {
  resolve(value: unknown): void
  reject(error: Error): void
}

class PipeBackend implements EngineBackend {
  private nextId = 1
  private closed = false
  private readonly pending = new Map<number, PendingRequest>()
  private readonly listeners: EngineEventListener[] = []
  private readonly closeListeners: Array<() => void> = []
  private readonly decoder = new BrowserUseBackendFrameDecoder()

  constructor(private readonly socket: Socket) {
    socket.on('data', (chunk) => this.receive(chunk))
    socket.on('error', () => socket.destroy())
    socket.once('close', () => this.close())
  }

  request(method: string, params: Record<string, unknown>): Promise<unknown> {
    if (this.closed) return Promise.reject(new Error(BACKEND_DISCONNECTED))
    const id = this.nextId++
    return new Promise((resolve, reject) => {
      this.pending.set(id, { resolve, reject })
      this.socket.write(encodeBrowserUseBackendFrame({ jsonrpc: '2.0', id, method, params }))
    })
  }

  onEvent(listener: EngineEventListener): void {
    this.listeners.push(listener)
  }

  onClose(listener: () => void): void {
    if (this.closed) listener()
    else this.closeListeners.push(listener)
  }

  private receive(chunk: Uint8Array): void {
    let frames: string[]
    try {
      frames = this.decoder.push(chunk)
    } catch {
      this.socket.destroy()
      return
    }
    for (const frame of frames) {
      let message: { id?: unknown; method?: unknown; params?: unknown; result?: unknown; error?: { code?: number; message?: string; data?: unknown } }
      try {
        message = JSON.parse(frame)
      } catch {
        continue
      }
      if (typeof message.id === 'number') {
        const request = this.pending.get(message.id)
        this.pending.delete(message.id)
        if (!request) continue
        if (message.error) {
          request.reject(new BrowserUseBackendError(String(message.error.message ?? 'Browser backend error'), message.error.code, message.error.data))
        } else {
          request.resolve(message.result)
        }
      } else if (typeof message.method === 'string') {
        const params = message.params && typeof message.params === 'object' ? message.params as Record<string, unknown> : {}
        for (const listener of this.listeners) listener(message.method, params)
      }
    }
  }

  private close(): void {
    if (this.closed) return
    this.closed = true
    for (const request of this.pending.values()) request.reject(new Error(BACKEND_DISCONNECTED))
    this.pending.clear()
    for (const listener of this.closeListeners.splice(0)) listener()
  }
}
