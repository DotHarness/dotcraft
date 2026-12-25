import { EventEmitter } from 'node:events'
import { afterEach, describe, expect, it, vi } from 'vitest'

const fake = vi.hoisted(() => ({
  handlers: new Map<string, (...args: any[]) => any>(),
  contexts: [] as any[],
  sessionListener: null as ((event: any, ownerId?: number) => void) | null,
  discardOwnerSessions: vi.fn(),
  instances: 0
}))
vi.mock('electron', () => ({ ipcMain: {
  handle: (channel: string, listener: (...args: any[]) => any) => fake.handlers.set(channel, listener),
  removeHandler: (channel: string) => fake.handlers.delete(channel),
  on: vi.fn(), removeListener: vi.fn()
} }))
vi.mock('../VoiceMicrophonePermissions', () => ({ voiceMicrophonePermissions: { getStatus: vi.fn(), request: vi.fn(), openSettings: vi.fn() } }))
vi.mock('../VoiceModelManager', () => ({ VoiceModelManager: class { modelPath = '/model' } }))
vi.mock('../VoiceWorkerClient', () => ({ UtilityVoiceWorkerClient: class {} }))
vi.mock('../voicePaths', () => ({ resolveVoiceRoot: () => '/voice' }))
vi.mock('../VoiceRuntimeService', () => ({
  VoiceRuntimeError: class extends Error { constructor(readonly code: string) { super(code) } },
  VoiceRuntimeService: class {
    constructor() { fake.instances += 1 }
    async initialize() {}
    onSnapshot() {}
    onSessionEvent(listener: (event: unknown, ownerId?: number) => void) { fake.sessionListener = listener }
    getSnapshot() { return { sessions: [], capacity: 2 } }
    async submitTranscription(_input: unknown, context: unknown) { fake.contexts.push(context); return { sessionId: `session-${fake.contexts.length}` } }
    discardOwnerSessions = fake.discardOwnerSessions
    async shutdown() {}
  }
}))

import { createWindowIpcMain } from '../../windowIpc'
import { registerVoiceIpc, shutdownVoiceService } from '../voiceIpc'

const releases: Array<() => void | Promise<void>> = []
afterEach(async () => {
  await Promise.all(releases.splice(0).map((release) => release()))
  await shutdownVoiceService()
  fake.contexts.length = 0
  fake.discardOwnerSessions.mockClear()
  fake.instances = 0
})

const access = (providerId: string | null, accountId?: string) => ({
  providers: [],
  account: providerId ? { client: {} as never, providerId, chatGpt: accountId !== undefined, accountId } : null
})

function owner(id: number, accountId: string) {
  const sender = Object.assign(new EventEmitter(), { id, isDestroyed: () => false, send: vi.fn() })
  const window = Object.assign(new EventEmitter(), { webContents: sender, isDestroyed: () => false })
  const scope = createWindowIpcMain(window as never)
  let read = async () => access('chatgpt', accountId)
  const release = registerVoiceIpc({ webContents: sender as never, captureCloudAccess: () => read }, scope)
  releases.push(release, scope.dispose)
  return {
    sender, scope, release,
    select: (providerId: string | null, next?: string) => { read = async () => access(providerId, next) },
    disconnect: () => { read = () => Promise.reject(new Error('no connection')) },
    invoke: (channel: string, ...args: unknown[]) => fake.handlers.get(channel)?.({ sender }, ...args)
  }
}

describe('voice IPC window routing', () => {
  it('discards only the affected window streams on a change of account or provider', async () => {
    const a = owner(11, 'a')
    const b = owner(22, 'b')
    await a.invoke('voice:get-snapshot')
    await b.invoke('voice:get-snapshot')
    await a.invoke('voice:get-snapshot')
    expect(fake.discardOwnerSessions).not.toHaveBeenCalled()
    a.select('chatgpt', 'other')
    await a.invoke('voice:get-snapshot')
    expect(fake.discardOwnerSessions).toHaveBeenCalledExactlyOnceWith(11, 'streams')
    b.select('key')
    await b.invoke('voice:get-snapshot')
    expect(fake.discardOwnerSessions).toHaveBeenLastCalledWith(22, 'streams')
    b.select(null)
    await b.invoke('voice:get-snapshot')
    expect(fake.discardOwnerSessions).toHaveBeenLastCalledWith(22, 'streams')
    await expect(b.invoke('voice:begin-stream', 'thread', 48000)).rejects.toThrow('auth-required')
  })

  it('keeps a live stream through a lost connection but not through a sign-out', async () => {
    const a = owner(11, 'a')
    await a.invoke('voice:get-snapshot')
    a.disconnect()
    await expect(a.invoke('voice:get-snapshot')).resolves.toMatchObject({ cloud: { selectedId: null } })
    a.select('chatgpt', 'a')
    await a.invoke('voice:get-snapshot')
    expect(fake.discardOwnerSessions).not.toHaveBeenCalled()
    a.select(null)
    await a.invoke('voice:get-snapshot')
    expect(fake.discardOwnerSessions).toHaveBeenCalledExactlyOnceWith(11, 'streams')
  })

  it('routes each sender to its own AppServer and sends session events only to that owner', async () => {
    const a = owner(11, 'account-a')
    const b = owner(22, 'account-b')
    await Promise.all([a.invoke('voice:submit-transcription', {}), b.invoke('voice:submit-transcription', {})])
    expect(fake.instances).toBe(1)
    const first = fake.contexts.find((context) => context.ownerId === 11)
    const second = fake.contexts.find((context) => context.ownerId === 22)
    a.select(null)
    await expect(first.cloud.isAvailable()).resolves.toBe(true)
    await a.invoke('voice:submit-transcription', {})
    await expect(fake.contexts.at(-1).cloud.isAvailable()).resolves.toBe(false)
    fake.sessionListener?.({ type: 'completed', transcript: 'second' }, 22)
    expect(a.sender.send).not.toHaveBeenCalled()
    expect(b.sender.send).toHaveBeenCalledWith('voice:session-event', { type: 'completed', transcript: 'second' })
    await a.release()
    a.scope.dispose()
    expect(first.signal.aborted).toBe(true)
    expect(second.signal.aborted).toBe(false)
    expect(fake.discardOwnerSessions).toHaveBeenCalledExactlyOnceWith(11)
    await b.invoke('voice:submit-transcription', {})
    expect(fake.contexts.at(-1).ownerId).toBe(22)
  })
})
