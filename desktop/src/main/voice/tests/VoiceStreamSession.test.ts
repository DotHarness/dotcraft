import { beforeEach, describe, expect, it, vi } from 'vitest'
import { VoiceStreamSession } from '../VoiceStreamSession'
import { VoiceRuntimeError } from '../VoiceRuntimeService'

const { fetch, connect } = vi.hoisted(() => ({ fetch: vi.fn(), connect: vi.fn() }))
vi.mock('electron', () => ({ net: { fetch } }))
vi.mock('../ChatGptDictation', async (load) => ({
  ...await load<typeof import('../ChatGptDictation')>(),
  openDictationSocket: connect
}))

const input = {
  sessionId: 'voice', intent: 'insert' as const, durationMs: 1000,
  webm: new Uint8Array([1, 2, 3]).buffer
}
const readAuth = async () => ({ authToken: 'test' })
const speech = new Int16Array(256).fill(1024).buffer

beforeEach(() => {
  fetch.mockReset()
  connect.mockReset().mockRejectedValue(new Error('disconnected'))
})

describe('live recording recovery', () => {
  it('uploads one complete WebM on network failure and reuses it on manual retry', async () => {
    fetch.mockResolvedValueOnce(new Response(null, { status: 503 }))
      .mockResolvedValueOnce(Response.json({ text: 'done' }))
    const stream = new VoiceStreamSession('voice', 48_000, readAuth, vi.fn(), vi.fn())
    stream.append(speech)
    await expect(stream.transcribe(input)).rejects.toMatchObject({ code: 'transcription-failed' })
    expect(fetch).toHaveBeenCalledOnce()
    const file = fetch.mock.calls[0][1].body.get('file') as File
    expect(file.type).toBe('audio/webm')
    expect(await file.arrayBuffer()).toEqual(input.webm)
    await expect(stream.transcribe(input)).resolves.toEqual({ transcript: 'done' })
    expect(connect).toHaveBeenCalledOnce()
    expect(fetch).toHaveBeenCalledTimes(2)
  })

  it.each(['auth-required', 'usage-limit'] as const)('never reuploads after %s', async (code) => {
    connect.mockRejectedValueOnce(new VoiceRuntimeError(code))
    const stream = new VoiceStreamSession('voice', 48_000, readAuth, vi.fn(), vi.fn())
    stream.append(speech)
    await expect(stream.transcribe(input)).rejects.toMatchObject({ code })
    expect(fetch).not.toHaveBeenCalled()
  })

  it('does not recover silence or a cancelled recording', async () => {
    const silent = new VoiceStreamSession('voice', 16_000, readAuth, vi.fn(), vi.fn())
    silent.append(new ArrayBuffer(32))
    await expect(silent.transcribe(input)).resolves.toEqual({ transcript: '' })
    const cancelled = new VoiceStreamSession('voice', 16_000, readAuth, vi.fn(), vi.fn())
    cancelled.append(speech)
    cancelled.cancel()
    await expect(cancelled.transcribe(input)).rejects.toMatchObject({ code: 'cancelled' })
    expect(fetch).not.toHaveBeenCalled()
  })
})
