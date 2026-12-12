import { once } from 'node:events'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { WebSocket, WebSocketServer } from 'ws'
import { ChatGptDictation } from '../ChatGptDictation'

const servers: WebSocketServer[] = []

afterEach(() => {
  for (const server of servers.splice(0)) {
    for (const client of server.clients) client.terminate()
    server.close()
  }
})

async function setup() {
  const server = new WebSocketServer({ host: '127.0.0.1', port: 0 })
  servers.push(server)
  await once(server, 'listening')
  const address = server.address()
  if (typeof address !== 'object' || !address) throw new Error('Expected a local TCP socket')
  const stop = vi.fn()
  const live: string[] = []
  const messages: Array<{ type: string; audio?: string }> = []
  const connected = once(server, 'connection')
  const stream = new ChatGptDictation(48_000,
    async () => new WebSocket(`ws://127.0.0.1:${address.port}`), stop, (text) => live.push(text))
  const [peer] = await connected as [WebSocket]
  peer.on('message', (data) => messages.push(JSON.parse(data.toString())))
  const send = (type: string, fields: Record<string, unknown> = {}) => peer.send(JSON.stringify({ type, ...fields }))
  await vi.waitFor(() => expect(messages).toHaveLength(1), { interval: 2 })
  return { stream, peer, send, messages, stop, live }
}

describe('ChatGPT streaming dictation', () => {
  it('streams before stop, flushes the tail and commits the latest finals in speech order', async () => {
    const { stream, messages, send } = await setup()
    expect(messages[0]).toMatchObject({
      type: 'session.start',
      config: { input_audio_format: 'pcm16', sample_rate_hz: 48_000, transcript_delivery_mode: 'segment' }
    })
    stream.append(new Uint8Array([1, 2]).buffer)
    send('session.started')
    await vi.waitFor(() => expect(messages[1]).toEqual({ type: 'audio.append', audio: 'AQI=' }), { interval: 2 })
    stream.append(new Uint8Array([3, 4]).buffer)
    send('speech.started', { utterance_id: 'a' })
    send('transcript.final', { utterance_id: 'b', revision: 1, text: 'world' })
    send('transcript.final', { utterance_id: 'a', revision: 2, text: 'hello' })
    send('transcript.final', { utterance_id: 'a', revision: 1, text: 'old' })
    const finished = stream.finish()
    await vi.waitFor(() => expect(messages.at(-1)?.type).toBe('session.close'), { interval: 2 })
    expect(messages[2].audio).toBe('AwQ=')
    expect(Buffer.from(messages[3].audio!, 'base64').equals(Buffer.alloc(24_000))).toBe(true)
    send('session.updated', { session: { status: 'closed' } })
    await expect(finished).resolves.toBe('hello world')
  })

  it('publishes live text per utterance in speech order, with finals replacing segments', async () => {
    const { stream, send, live } = await setup()
    send('session.started')
    send('transcript.segment', { utterance_id: 'a', revision: 1, text: 'Polish the' })
    send('transcript.segment', { utterance_id: 'a', revision: 2, text: 'Polish the settings' })
    send('transcript.segment', { utterance_id: 'a', revision: 1, text: 'stale' })
    send('transcript.segment', { utterance_id: 'b', revision: 1, text: 'then add' })
    send('transcript.final', { utterance_id: 'a', revision: 3, text: 'Polish the settings panel,' })
    send('transcript.segment', { utterance_id: 'a', revision: 4, text: 'late segment' })
    send('transcript.final', { utterance_id: 'b', revision: 2, text: 'then add tests.' })
    await vi.waitFor(() => expect(live).toEqual([
      'Polish the',
      'Polish the settings',
      'Polish the settings then add',
      'Polish the settings panel, then add',
      'Polish the settings panel, then add tests.'
    ]), { interval: 2 })
    const finished = stream.finish()
    send('session.updated', { session: { status: 'closed' } })
    await expect(finished).resolves.toBe('Polish the settings panel, then add tests.')
  })

  it('drains the initial audio when stopped before the session is ready', async () => {
    const { stream, messages, send } = await setup()
    stream.append(new Uint8Array([1, 2]).buffer)
    const finished = stream.finish()
    send('session.started')
    await vi.waitFor(() => expect(messages.at(-1)?.type).toBe('session.close'), { interval: 2 })
    expect(messages.map((event) => event.type)).toEqual(['session.start', 'audio.append', 'audio.append', 'session.close'])
    send('session.updated', { session: { status: 'closed' } })
    await expect(finished).resolves.toBe('')
  })

  it('honors server stop and refuses a partial result on close', async () => {
    const { stream, stop, send, messages } = await setup()
    send('session.started')
    send('transcript.segment', { utterance_id: 'a', text: 'partial', revision: 1 })
    send('session.stop_requested')
    await vi.waitFor(() => expect(stop).toHaveBeenCalledOnce(), { interval: 2 })
    const finished = stream.finish()
    await vi.waitFor(() => expect(messages.at(-1)?.type).toBe('session.close'), { interval: 2 })
    send('session.updated', { session: { status: 'closed' } })
    await expect(finished).rejects.toMatchObject({ code: 'transcription-failed' })
  })

  it('does not accept finals from a disconnected session', async () => {
    const { stream, peer, send } = await setup()
    send('session.started')
    send('transcript.final', { utterance_id: 'a', revision: 1, text: 'early' })
    peer.close()
    await expect(stream.finish()).rejects.toMatchObject({ code: 'network-error' })
  })

  it('closes a pending session on cancellation', async () => {
    const { stream, peer } = await setup()
    const closed = once(peer, 'close')
    stream.cancel()
    await expect(stream.finish()).rejects.toMatchObject({ code: 'cancelled' })
    await closed
  })
})
