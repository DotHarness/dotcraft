import { mkdtemp, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { createInterface } from 'node:readline'
import { PassThrough } from 'node:stream'
import { afterEach, describe, expect, it } from 'vitest'

import { DesktopAppServerClient } from '../../DesktopAppServerClient'
import { AppServerVoiceTranscriber, readVoiceChatGptAccount, requestTranscript } from '../AppServerTranscription'
import { FakeSpeechAppServer, rpcFailure } from './fakeSpeechAppServer'

const roots: string[] = []
afterEach(async () => { await Promise.all(roots.splice(0).map((root) => rm(root, { recursive: true, force: true }))) })

async function wavFile(): Promise<string> {
  const root = await mkdtemp(join(tmpdir(), 'dotcraft-voice-appserver-'))
  roots.push(root)
  const path = join(root, 'session.wav')
  await writeFile(path, new Uint8Array([1, 2, 3]))
  return path
}

const chatGpt = { id: 'chatgpt', authMethod: 'chatgptOAuth', isAuthenticated: true, supportsTranscription: true }

function server(create: () => unknown, accountId = 'account-a') {
  return new FakeSpeechAppServer({
    'provider/list': () => ({ providers: [{ id: 'key', authMethod: 'apiKey', supportsTranscription: false }, chatGpt] }),
    'provider/auth/status': () => ({ isAuthenticated: true, accountId }),
    'transcription/create': create
  })
}

const connected = { status: 'connected' as const, capabilities: { transcription: true } }

describe('ChatGPT transcription through AppServer', () => {
  it('finds the signed-in ChatGPT provider only when AppServer offers transcription', async () => {
    const client = server(() => ({ text: '' }))
    await expect(readVoiceChatGptAccount(client, connected)).resolves.toEqual({ client, providerId: 'chatgpt', accountId: 'account-a' })
    await expect(readVoiceChatGptAccount(client, { status: 'connected', capabilities: {} })).resolves.toBeNull()
    await expect(readVoiceChatGptAccount(client, { status: 'disconnected' })).rejects.toMatchObject({ code: 'network-error' })
    for (const change of [{ isAuthenticated: false }, { supportsTranscription: false }]) {
      client.handlers['provider/list'] = () => ({ providers: [{ ...chatGpt, ...change }] })
      await expect(readVoiceChatGptAccount(client, connected)).resolves.toBeNull()
    }
  })

  it('sends the recording with the account that the session first used', async () => {
    const client = server(() => ({ text: ' hello ' }))
    let accountId = 'account-a'
    const transcriber = new AppServerVoiceTranscriber(async () => ({ client, providerId: 'chatgpt', accountId }))
    await expect(transcriber.isSignedIn()).resolves.toBe(true)
    await expect(transcriber.transcribe('session', await wavFile())).resolves.toEqual({ transcript: 'hello' })
    expect(client.sent).toEqual([{
      method: 'transcription/create',
      params: { providerId: 'chatgpt', accountId: 'account-a', data: 'AQID', mimeType: 'audio/wav' }
    }])
    accountId = 'account-b'
    await expect(transcriber.isSignedIn()).resolves.toBe(false)
  })

  it.each([
    [rpcFailure('authRequired'), 'auth-required'],
    [rpcFailure('usageLimit'), 'usage-limit'],
    [rpcFailure('networkError'), 'network-error'],
    [rpcFailure('transcriptionFailed'), 'transcription-failed'],
    [rpcFailure(), 'transcription-failed'],
    [new Error('Wire client closed'), 'network-error']
  ])('reports %o as %s', async (failure, code) => {
    const client = server(() => { throw failure })
    const transcriber = new AppServerVoiceTranscriber(() => readVoiceChatGptAccount(client, connected))
    await transcriber.isSignedIn()
    await expect(transcriber.transcribe('session', await wavFile())).rejects.toMatchObject({ code })
  })

  it('reads the failure code from the wire, and treats a closed connection as a network error', async () => {
    const fromServer = new PassThrough()
    const toServer = new PassThrough()
    const requests = createInterface({ input: toServer })[Symbol.asyncIterator]()
    const client = new DesktopAppServerClient(fromServer, toServer)
    const refused = requestTranscript(client, 'transcription/stream/finish', { streamId: 'stream-a' })
    const { id } = JSON.parse((await requests.next()).value!) as { id: number }
    fromServer.write(`${JSON.stringify({
      jsonrpc: '2.0', id, error: { code: -32109, message: 'refused', data: { code: 'usageLimit' } }
    })}\n`)
    await expect(refused).rejects.toMatchObject({ code: 'usage-limit' })
    const lost = requestTranscript(client, 'transcription/stream/finish', { streamId: 'stream-a' })
    await requests.next()
    client.dispose()
    await expect(lost).rejects.toMatchObject({ code: 'network-error' })
  })

  it('drops the result of a cancelled recording', async () => {
    const client = server(() => new Promise(() => {}))
    const transcriber = new AppServerVoiceTranscriber(() => readVoiceChatGptAccount(client, connected))
    await transcriber.isSignedIn()
    const transcription = transcriber.transcribe('session', await wavFile())
    await transcriber.cancel()
    await expect(transcription).rejects.toMatchObject({ code: 'cancelled' })
  })
})
