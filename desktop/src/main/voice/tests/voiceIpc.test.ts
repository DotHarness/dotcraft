import { EventEmitter } from 'node:events'
import { afterEach, describe, expect, it, vi } from 'vitest'

const fake = vi.hoisted(() => ({
  handlers: new Map<string, (...args: any[]) => any>(),
  contexts: [] as any[],
  streams: [] as Array<{ sessionId: string; threadId: string; sampleRate: number; stream: any }>,
  sessionListener: null as ((event: any, ownerId?: number) => void) | null,
  discardOwnerSessions: vi.fn(),
  instances: 0,
  busy: false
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
    beginStream(
      threadId: string,
      sampleRate: number,
      _context: unknown,
      create: (onStop: () => void, onTranscript: (text: string) => void) => unknown
    ) {
      if (fake.busy) return null
      const sessionId = `stream-${fake.streams.length + 1}`
      fake.streams.push({ sessionId, threadId, sampleRate, stream: create(() => {}, () => {}) })
      return sessionId
    }
    async submitTranscription(_input: unknown, context: unknown) { fake.contexts.push(context); return { sessionId: `session-${fake.contexts.length}` } }
    discardOwnerSessions = fake.discardOwnerSessions
    async shutdown() {}
  }
}))

import { createWindowIpcMain } from '../../windowIpc'
import { refreshVoiceAvailability, registerVoiceIpc, shutdownVoiceService, type VoiceCloudScope } from '../voiceIpc'
import { FakeSpeechAppServer } from './fakeSpeechAppServer'

const releases: Array<() => void | Promise<void>> = []
afterEach(async () => {
  await Promise.all(releases.splice(0).map((release) => release()))
  await shutdownVoiceService()
  fake.contexts.length = 0
  fake.streams.length = 0
  fake.discardOwnerSessions.mockClear()
  fake.instances = 0
  fake.busy = false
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

function deferred<T>() {
  let resolve!: (value: T) => void
  const promise = new Promise<T>((done) => { resolve = done })
  return { promise, resolve }
}

function fakeServer() {
  return new FakeSpeechAppServer({
    'transcription/stream/start': () => ({ streamId: 'remote-stream' }),
    'transcription/stream/finish': () => ({ text: 'ok' }),
    'transcription/stream/cancel': () => ({})
  })
}

function scopedOwner(id: number, initialScope: VoiceCloudScope | null, initialRead: () => Promise<ReturnType<typeof access>>) {
  const sender = Object.assign(new EventEmitter(), { id, isDestroyed: () => false, send: vi.fn() })
  const window = Object.assign(new EventEmitter(), { webContents: sender, isDestroyed: () => false })
  const scope = createWindowIpcMain(window as never)
  let currentScope = initialScope
  let read = initialRead
  const release = registerVoiceIpc({
    webContents: sender as never,
    getCloudAccessScope: () => currentScope,
    captureCloudAccess: () => read
  }, scope)
  releases.push(release, scope.dispose)
  return {
    sender,
    setWorkspace: (nextScope: VoiceCloudScope | null, nextRead: () => Promise<ReturnType<typeof access>>) => {
      currentScope = nextScope
      read = nextRead
    },
    invoke: (channel: string, ...args: unknown[]) => fake.handlers.get(channel)?.({ sender }, ...args)
  }
}

describe('voice IPC workspace switch caching and non-blocking start', () => {
  it('starts streaming immediately after switching workspaces and returning even while revalidation is pending', async () => {
    const serverA = fakeServer()
    const serverB = fakeServer()
    const accessA = { providers: [], account: { client: () => serverA, providerId: 'chatgpt', chatGpt: true, accountId: 'acct-a' } }
    const accessB = { providers: [], account: { client: () => serverB, providerId: 'chatgpt', chatGpt: true, accountId: 'acct-a' } }
    const slowReturnToA = deferred<ReturnType<typeof access>>()

    const win = scopedOwner(31, { key: 'ws-a\0conn-a\0\0cloud\0en' }, async () => accessA)
    await win.invoke('voice:get-snapshot')

    win.setWorkspace({ key: 'ws-b\0conn-b\0\0cloud\0en' }, async () => accessB)
    refreshVoiceAvailability(31)
    await vi.waitFor(() => expect(win.sender.send).toHaveBeenCalled())

    win.setWorkspace({ key: 'ws-a\0conn-a\0\0cloud\0en' }, () => slowReturnToA.promise)
    refreshVoiceAvailability(31)

    const sessionId = await win.invoke('voice:begin-stream', 'thread-a', 48_000)
    expect(sessionId).toBe('stream-1')
    expect(serverA.methods()).toEqual(['transcription/stream/start'])
    expect(serverB.methods()).toEqual([])

    slowReturnToA.resolve(accessA)
    await Promise.resolve()
  })

  it('does not block voice start on background usage refreshes and invalidates cache on provider config changes', async () => {
    const serverA = fakeServer()
    const accessA = { providers: [], account: { client: () => serverA, providerId: 'chatgpt', chatGpt: true, accountId: 'acct-a' } }
    const slowUsageRefresh = deferred<ReturnType<typeof access>>()
    const configRefresh = deferred<ReturnType<typeof access>>()

    const win = scopedOwner(32, { key: 'ws-a\0conn-a\0\0cloud\0en' }, async () => accessA)
    await win.invoke('voice:get-snapshot')

    win.setWorkspace({ key: 'ws-a\0conn-a\0\0cloud\0en' }, () => slowUsageRefresh.promise)
    refreshVoiceAvailability(32)
    await expect(win.invoke('voice:begin-stream', 'thread-a', 48_000)).resolves.toBe('stream-1')

    slowUsageRefresh.resolve(accessA)
    await vi.waitFor(() => expect(serverA.methods()).toEqual(['transcription/stream/start']))

    win.setWorkspace({ key: 'ws-a\0conn-a\0\0cloud\0en' }, () => configRefresh.promise)
    refreshVoiceAvailability(32, { invalidate: true })
    let settled = false
    const afterInvalidation = win.invoke('voice:begin-stream', 'thread-a', 48_000).then(
      () => { settled = true },
      (error: Error) => { settled = true; return error.message }
    )
    await new Promise((resolve) => setTimeout(resolve, 10))
    expect(settled).toBe(false)
    configRefresh.resolve(access(null))
    await expect(afterInvalidation).resolves.toBe('auth-required')
  })

  it('starts streaming immediately on a first-time workspace switch and delivers frames once its account resolves', async () => {
    const serverA = fakeServer()
    const serverB = fakeServer()
    const accessA = { providers: [], account: { client: () => serverA, providerId: 'chatgpt', chatGpt: true, accountId: 'acct-a' } }
    const accessB = { providers: [], account: { client: () => serverB, providerId: 'chatgpt', chatGpt: true, accountId: 'acct-b' } }
    const pendingB = deferred<ReturnType<typeof access>>()

    const win = scopedOwner(33, { key: 'ws-a\0conn-a\0\0cloud\0en' }, async () => accessA)
    await win.invoke('voice:get-snapshot')

    win.setWorkspace({ key: 'ws-b\0conn-b\0\0cloud\0en' }, () => pendingB.promise)
    refreshVoiceAvailability(33)

    const sessionId = await win.invoke('voice:begin-stream', 'thread-b', 48_000)
    expect(sessionId).toBe('stream-1')
    expect(serverA.methods()).toEqual([])
    expect(serverB.methods()).toEqual([])

    const stream = fake.streams[0]!.stream
    stream.append(new Uint8Array([1, 0]).buffer)
    pendingB.resolve(accessB)

    await vi.waitFor(() => expect(serverB.methods()).toEqual([
      'transcription/stream/start',
      'transcription/stream/append'
    ]), { interval: 1 })
    expect(serverA.methods()).toEqual([])
    expect(fake.discardOwnerSessions).toHaveBeenCalledWith(33, 'streams', 'stream-1')
  })

  it('discards a deferred first-time stream when the new workspace has no cloud transcription route', async () => {
    const serverA = fakeServer()
    const accessA = { providers: [], account: { client: () => serverA, providerId: 'chatgpt', chatGpt: true, accountId: 'acct-a' } }
    const pendingB = deferred<ReturnType<typeof access>>()

    const win = scopedOwner(34, { key: 'ws-a\0conn-a\0\0cloud\0en' }, async () => accessA)
    await win.invoke('voice:get-snapshot')

    win.setWorkspace({ key: 'ws-b\0conn-b\0\0cloud\0en' }, () => pendingB.promise)
    refreshVoiceAvailability(34)

    await expect(win.invoke('voice:begin-stream', 'thread-b', 48_000)).resolves.toBe('stream-1')
    pendingB.resolve(access(null))

    await vi.waitFor(() => expect(fake.discardOwnerSessions).toHaveBeenCalledExactlyOnceWith(34, 'streams'))
    expect(serverA.methods()).toEqual([])
  })

  it('returns cached voice snapshot without re-reading provider/list when the scope is unchanged', async () => {
    const serverA = fakeServer()
    const accessA = { providers: [], account: { client: () => serverA, providerId: 'chatgpt', chatGpt: true, accountId: 'acct-a' } }
    const read = vi.fn(async () => accessA)

    const win = scopedOwner(35, { key: 'ws-a\0conn-a\0\0cloud\0en' }, read)
    await win.invoke('voice:get-snapshot')
    await win.invoke('voice:get-snapshot')
    expect(read).toHaveBeenCalledTimes(1)

    win.setWorkspace({ key: 'ws-a\0conn-a\0openai\0cloud\0en' }, read)
    await win.invoke('voice:get-snapshot')
    expect(read).toHaveBeenCalledTimes(2)
  })

  it('retries a deferred workspace stream through the original workspace route after a transient lookup failure', async () => {
    const serverA = fakeServer()
    const serverB = new FakeSpeechAppServer({ 'transcription/create': () => ({ text: 'recovered on b' }) })
    const accessA = { providers: [], account: { client: () => serverA, providerId: 'chatgpt', chatGpt: true, accountId: 'acct-a' } }
    const accessB = { providers: [], account: { client: () => serverB, providerId: 'chatgpt', chatGpt: true, accountId: 'acct-b' } }
    let rejectFirstLookupB!: (error: Error) => void
    const firstLookupB = new Promise<ReturnType<typeof access>>((_resolve, reject) => { rejectFirstLookupB = reject })
    let attemptsB = 0

    const win = scopedOwner(36, { key: 'ws-a\0conn-a\0\0cloud\0en' }, async () => accessA)
    await win.invoke('voice:get-snapshot')

    win.setWorkspace({ key: 'ws-b\0conn-b\0\0cloud\0en' }, () => {
      attemptsB += 1
      return attemptsB === 1 ? firstLookupB : Promise.resolve(accessB)
    })
    refreshVoiceAvailability(36)

    await expect(win.invoke('voice:begin-stream', 'thread-b', 48_000)).resolves.toBe('stream-1')
    const stream = fake.streams[0]!.stream
    stream.append(new Int16Array(256).fill(1024).buffer)
    rejectFirstLookupB(new Error('transient offline'))

    const endInput = { sessionId: 'stream-1', intent: 'insert' as const, durationMs: 1000, webm: new Uint8Array([1, 2, 3]).buffer }
    await expect(stream.transcribe(endInput)).rejects.toMatchObject({ code: 'network-error' })
    await expect(stream.transcribe(endInput)).resolves.toEqual({ transcript: 'recovered on b' })
    expect(serverA.methods()).toEqual([])
    expect(serverB.methods()).toEqual(['transcription/create'])
  })

  it('does not leave an unhandled deferred account rejection when beginStream declines a busy stream', async () => {
    const serverA = fakeServer()
    const accessA = { providers: [], account: { client: () => serverA, providerId: 'chatgpt', chatGpt: true, accountId: 'acct-a' } }
    const pendingB = deferred<ReturnType<typeof access>>()
    const unhandled: unknown[] = []
    const onUnhandled = (reason: unknown): void => { unhandled.push(reason) }
    process.on('unhandledRejection', onUnhandled)

    try {
      const win = scopedOwner(37, { key: 'ws-a\0conn-a\0\0cloud\0en' }, async () => accessA)
      await win.invoke('voice:get-snapshot')

      win.setWorkspace({ key: 'ws-b\0conn-b\0\0cloud\0en' }, () => pendingB.promise)
      refreshVoiceAvailability(37)

      fake.busy = true
      await expect(win.invoke('voice:begin-stream', 'thread-b', 48_000)).resolves.toBeNull()
      pendingB.resolve(access(null))
      await new Promise((resolve) => setTimeout(resolve, 10))
      expect(unhandled).toEqual([])
    } finally {
      process.off('unhandledRejection', onUnhandled)
    }
  })
})
