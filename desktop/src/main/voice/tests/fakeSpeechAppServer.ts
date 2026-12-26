import { EventEmitter } from 'node:events'

type Handler = (params: Record<string, unknown>) => unknown

export class FakeSpeechAppServer extends EventEmitter {
  readonly sent: Array<{ method: string; params: Record<string, unknown> }> = []
  private readonly subscribers = new Set<(method: string, params: unknown) => void>()

  constructor(readonly handlers: Record<string, Handler>) { super() }

  sendRequest = async <T>(method: string, params?: unknown): Promise<T> => {
    this.sent.push({ method, params: params as Record<string, unknown> })
    const handler = this.handlers[method]
    if (!handler) throw new Error(`Unexpected request ${method}`)
    return await handler(params as Record<string, unknown>) as T
  }

  sendNotification = async (method: string, params?: unknown): Promise<void> => {
    this.sent.push({ method, params: params as Record<string, unknown> })
  }

  onNotification = (callback: (method: string, params: unknown) => void): (() => void) => {
    this.subscribers.add(callback)
    return () => { this.subscribers.delete(callback) }
  }

  push(method: string, params: unknown): void {
    for (const listener of [...this.subscribers]) listener(method, params)
  }

  methods(): string[] { return this.sent.map(({ method }) => method) }
}

export function rpcFailure(code?: string): Error {
  return Object.assign(new Error('failed'), { rpcCode: code ? -32109 : -32602, data: code ? { code } : undefined })
}
