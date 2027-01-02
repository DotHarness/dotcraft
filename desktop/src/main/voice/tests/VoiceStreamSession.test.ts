import { describe, expect, it, vi } from 'vitest'

import { VoiceStreamSession } from '../VoiceStreamSession'
import { FakeSpeechAppServer, rpcFailure } from './fakeSpeechAppServer'

const input = {
  sessionId: 'voice', intent: 'insert' as const, durationMs: 1000,
  webm: new Uint8Array([1, 2, 3]).buffer
}
const speech = new Int16Array(256).fill(1024).buffer
const recording = {
  method: 'transcription/create',
  params: { providerId: 'chatgpt', accountId: 'account-a', language: 'ja', data: 'AQID', mimeType: 'audio/webm' }
}

function setup(handlers: ConstructorParameters<typeof FakeSpeechAppServer>[0] = {}) {
  const connect = () => new FakeSpeechAppServer({
    'transcription/stream/start': () => ({ streamId: 'stream-a' }),
    'transcription/stream/finish': () => ({ text: 'final text' }),
    'transcription/stream/cancel': () => ({}),
    'transcription/create': () => ({ text: 'recovered' }),
    ...handlers
  })
  const server = connect()
  let current = server
  const stop = vi.fn()
  const live = vi.fn()
  const stream = new VoiceStreamSession(
    { client: () => current, providerId: 'chatgpt', chatGpt: true, accountId: 'account-a', language: 'ja' }, 48_000, stop, live)
  return { server, stream, stop, live, reconnect: () => (current = connect()) }
}

describe('live recording through AppServer', () => {
  it('keeps capture order across the start of the stream and returns the finished text', async () => {
    let start!: (result: unknown) => void
    const { server, stream } = setup({ 'transcription/stream/start': () => new Promise((resolve) => { start = resolve }) })
    stream.append(new Uint8Array([1, 0]).buffer)
    stream.append(new Uint8Array([2, 0]).buffer)
    expect(server.methods()).toEqual(['transcription/stream/start'])
    start({ streamId: 'stream-a' })
    await vi.waitFor(() => expect(server.sent).toHaveLength(3), { interval: 1 })
    stream.append(new Uint8Array([3, 0]).buffer)
    await expect(stream.transcribe(input)).resolves.toEqual({ transcript: 'final text' })
    expect(server.sent).toEqual([
      { method: 'transcription/stream/start', params: { providerId: 'chatgpt', accountId: 'account-a', language: 'ja', sampleRate: 48_000 } },
      ...['AQA=', 'AgA=', 'AwA='].map((data) => (
        { method: 'transcription/stream/append', params: { streamId: 'stream-a', data } })),
      { method: 'transcription/stream/finish', params: { streamId: 'stream-a' } }
    ])
  })

  it('forwards live text and the stop request of its own stream only', async () => {
    const { server, stream, stop, live } = setup()
    await vi.waitFor(() => {
      server.push('transcription/stream/updated', { streamId: 'stream-a', text: 'hello' })
      expect(live).toHaveBeenCalledWith('hello')
    }, { interval: 1 })
    live.mockClear()
    server.push('transcription/stream/updated', { streamId: 'other', text: 'other' })
    server.push('transcription/stream/stopRequested', { streamId: 'other' })
    expect(live).not.toHaveBeenCalled()
    expect(stop).not.toHaveBeenCalled()
    server.push('transcription/stream/stopRequested', { streamId: 'stream-a' })
    expect(stop).toHaveBeenCalledOnce()
    await stream.transcribe(input)
    server.push('transcription/stream/updated', { streamId: 'stream-a', text: 'late' })
    expect(live).not.toHaveBeenCalled()
  })

  it.each(['networkError', 'transcriptionFailed'])('sends the whole recording after %s and again on retry', async (code) => {
    const create = vi.fn().mockRejectedValueOnce(rpcFailure('transcriptionFailed')).mockResolvedValueOnce({ text: 'done' })
    const { server, stream } = setup({
      'transcription/stream/finish': () => { throw rpcFailure(code) }, 'transcription/create': create
    })
    stream.append(speech)
    await expect(stream.transcribe(input)).rejects.toMatchObject({ code: 'transcription-failed' })
    await expect(stream.transcribe(input)).resolves.toEqual({ transcript: 'done' })
    expect(server.sent.slice(-2)).toEqual([recording, recording])
    expect(server.methods().filter((method) => method === 'transcription/stream/finish')).toHaveLength(1)
  })

  it('recovers a recording through the new connection after the old one is lost', async () => {
    const { server, stream, reconnect } = setup()
    stream.append(speech)
    await vi.waitFor(() => expect(server.sent).toHaveLength(2), { interval: 1 })
    server.emit('close')
    stream.append(speech)
    const replacement = reconnect()
    await expect(stream.transcribe(input)).resolves.toEqual({ transcript: 'recovered' })
    expect(server.methods()).toEqual(['transcription/stream/start', 'transcription/stream/append'])
    expect(replacement.sent).toEqual([recording])
  })

  it.each([['authRequired', 'auth-required'], ['usageLimit', 'usage-limit']])('never sends the recording again after %s', async (failure, code) => {
    const { server, stream } = setup({ 'transcription/stream/start': () => { throw rpcFailure(failure) } })
    stream.append(speech)
    await expect(stream.transcribe(input)).rejects.toMatchObject({ code })
    expect(server.methods()).toEqual(['transcription/stream/start'])
  })

  it('does not recover silence', async () => {
    const { server, stream } = setup({ 'transcription/stream/finish': () => { throw rpcFailure('networkError') } })
    stream.append(new ArrayBuffer(32))
    await expect(stream.transcribe(input)).resolves.toEqual({ transcript: '' })
    expect(server.methods()).not.toContain('transcription/create')
  })

  it('cancels the stream even when it was still starting', async () => {
    const { server, stream } = setup()
    stream.append(speech)
    stream.cancel()
    await expect(stream.transcribe(input)).rejects.toMatchObject({ code: 'cancelled' })
    await vi.waitFor(() => expect(server.methods()).toEqual(['transcription/stream/start', 'transcription/stream/cancel']), { interval: 1 })
  })

  it('drops a recovery that is cancelled while it runs', async () => {
    const { server, stream } = setup({
      'transcription/stream/finish': () => { throw rpcFailure('networkError') },
      'transcription/create': () => new Promise(() => {})
    })
    stream.append(speech)
    const transcription = stream.transcribe(input)
    await vi.waitFor(() => expect(server.methods()).toContain('transcription/create'), { interval: 1 })
    stream.cancel()
    await expect(transcription).rejects.toMatchObject({ code: 'cancelled' })
  })

  it('buffers early audio while a deferred account resolves and never sends recovery audio when account lookup fails', async () => {
    const server = new FakeSpeechAppServer({
      'transcription/stream/start': () => ({ streamId: 'stream-deferred' }),
      'transcription/stream/finish': () => ({ text: 'deferred ok' }),
      'transcription/stream/cancel': () => ({}),
      'transcription/create': () => ({ text: 'unexpected' })
    })
    let resolveAccount!: (account: {
      client: () => FakeSpeechAppServer
      providerId: string
      chatGpt: boolean
      accountId: string
      language: string
    }) => void
    const pending = new Promise<{
      client: () => FakeSpeechAppServer
      providerId: string
      chatGpt: boolean
      accountId: string
      language: string
    }>((resolve) => { resolveAccount = resolve })
    const stream = new VoiceStreamSession(pending, 48_000, vi.fn(), vi.fn())
    stream.append(new Uint8Array([1, 0]).buffer)
    stream.append(new Uint8Array([2, 0]).buffer)
    expect(server.methods()).toEqual([])

    resolveAccount({ client: () => server, providerId: 'chatgpt', chatGpt: true, accountId: 'account-a', language: 'ja' })
    await expect(stream.transcribe(input)).resolves.toEqual({ transcript: 'deferred ok' })
    expect(server.sent).toEqual([
      { method: 'transcription/stream/start', params: { providerId: 'chatgpt', accountId: 'account-a', language: 'ja', sampleRate: 48_000 } },
      { method: 'transcription/stream/append', params: { streamId: 'stream-deferred', data: 'AQA=' } },
      { method: 'transcription/stream/append', params: { streamId: 'stream-deferred', data: 'AgA=' } },
      { method: 'transcription/stream/finish', params: { streamId: 'stream-deferred' } }
    ])

    const failing = new VoiceStreamSession(Promise.reject(new Error('offline')), 48_000, vi.fn(), vi.fn())
    failing.append(speech)
    await expect(failing.transcribe(input)).rejects.toMatchObject({ code: 'network-error' })
    await expect(failing.transcribe(input)).rejects.toMatchObject({ code: 'network-error' })
    expect(server.methods()).not.toContain('transcription/create')
  })

  it('never starts a stream on AppServer if cancelled before a deferred account resolves', async () => {
    const server = new FakeSpeechAppServer({
      'transcription/stream/start': () => ({ streamId: 'stream-never' })
    })
    let resolveAccount!: (account: { client: () => FakeSpeechAppServer; providerId: string; chatGpt: boolean }) => void
    const pending = new Promise<{ client: () => FakeSpeechAppServer; providerId: string; chatGpt: boolean }>((resolve) => {
      resolveAccount = resolve
    })
    const stream = new VoiceStreamSession(pending, 48_000, vi.fn(), vi.fn())
    stream.append(speech)
    stream.cancel()
    resolveAccount({ client: () => server, providerId: 'chatgpt', chatGpt: true })
    await expect(stream.transcribe(input)).rejects.toMatchObject({ code: 'cancelled' })
    expect(server.methods()).toEqual([])
  })

  it('re-resolves the original route on explicit retry after a deferred lookup failure and locks onto that account', async () => {
    const create = vi.fn().mockRejectedValueOnce(rpcFailure('networkError')).mockResolvedValueOnce({ text: 'retried ok' })
    const server = new FakeSpeechAppServer({ 'transcription/create': create })
    const account = { client: () => server, providerId: 'chatgpt', chatGpt: true, accountId: 'account-b', language: 'ja' }
    const retryAccount = vi.fn()
      .mockRejectedValueOnce(new Error('still offline'))
      .mockResolvedValueOnce(account)
    const stream = new VoiceStreamSession(Promise.reject(new Error('offline')), 48_000, vi.fn(), vi.fn(), retryAccount)
    stream.append(speech)

    await expect(stream.transcribe(input)).rejects.toMatchObject({ code: 'network-error' })
    await expect(stream.transcribe(input)).rejects.toMatchObject({ code: 'network-error' })
    await expect(stream.transcribe(input)).rejects.toMatchObject({ code: 'network-error' })
    await expect(stream.transcribe(input)).resolves.toEqual({ transcript: 'retried ok' })
    expect(retryAccount).toHaveBeenCalledTimes(2)
    expect(server.sent).toEqual([
      { method: 'transcription/create', params: { providerId: 'chatgpt', accountId: 'account-b', language: 'ja', data: 'AQID', mimeType: 'audio/webm' } },
      { method: 'transcription/create', params: { providerId: 'chatgpt', accountId: 'account-b', language: 'ja', data: 'AQID', mimeType: 'audio/webm' } }
    ])
  })
})
