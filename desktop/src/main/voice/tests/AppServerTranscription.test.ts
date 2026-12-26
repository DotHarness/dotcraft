import { mkdtemp, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { createInterface } from 'node:readline'
import { PassThrough } from 'node:stream'
import { afterEach, describe, expect, it } from 'vitest'

import type { VoiceProviderPreference } from '../../../shared/voice'
import { DesktopAppServerClient } from '../../DesktopAppServerClient'
import { AppServerVoiceTranscriber, readVoiceCloudAccess, requestTranscript } from '../AppServerTranscription'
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

const key = { id: 'key', displayName: 'Gemini', protocol: 'google-interactions', authMethod: 'apiKey', hasApiKey: true, supportsTranscription: true }
const chatGpt = { id: 'chatgpt', authMethod: 'chatgptOAuth', isAuthenticated: true, supportsTranscription: true }

function server(create: () => unknown, accountId = 'account-a') {
  return new FakeSpeechAppServer({
    'provider/list': () => ({ providers: [key, chatGpt] }),
    'provider/auth/status': () => ({ isAuthenticated: true, accountId }),
    'transcription/create': create
  })
}

const connected = { status: 'connected' as const, capabilities: { transcription: true } }

describe('cloud transcription through AppServer', () => {
  it('selects the preferred provider only when it can transcribe', async () => {
    const client = server(() => ({ text: '' }))
    const select = async (preference?: VoiceProviderPreference) =>
      (await readVoiceCloudAccess(() => client, connected, preference)).account
    const chatGptAccount = { client: expect.any(Function), providerId: 'chatgpt', chatGpt: true, accountId: 'account-a' }

    await expect(select()).resolves.toEqual(chatGptAccount)
    await expect(select({ transcriptionProvider: '' })).resolves.toEqual(chatGptAccount)
    await expect(select({ chatGptTranscription: false })).resolves.toBeNull()
    await expect(select({ transcriptionProvider: 'key', chatGptTranscription: false }))
      .resolves.toEqual({ client: expect.any(Function), providerId: 'key', chatGpt: false })
    await expect(select({ transcriptionProvider: 'removed' })).resolves.toBeNull()

    client.handlers['provider/list'] = () => ({ providers: [{ ...chatGpt, isAuthenticated: false }, key] })
    await expect(select()).resolves.toBeNull()
    client.handlers['provider/list'] = () => ({ providers: [chatGpt, { ...key, hasApiKey: false }] })
    await expect(select({ transcriptionProvider: 'key' })).resolves.toBeNull()
    client.handlers['provider/list'] = () => ({ providers: [{ ...chatGpt, supportsTranscription: false }] })
    await expect(select()).resolves.toBeNull()
  })

  it('offers each provider with its protocol and passes the language with the account', async () => {
    const access = await readVoiceCloudAccess(() => server(() => ({ text: '' })), connected, { transcriptionProvider: 'key' }, 'ja')
    expect(access.providers).toContainEqual({ id: 'key', name: 'Gemini', chatGpt: false, protocol: 'google-interactions' })
    expect(access.account).toMatchObject({ providerId: 'key', language: 'ja' })
  })

  it('needs a connected AppServer that offers transcription', async () => {
    const client = server(() => ({ text: '' }))
    await expect(readVoiceCloudAccess(() => client, { status: 'connected', capabilities: {} })).resolves.toEqual({ providers: [], account: null })
    await expect(readVoiceCloudAccess(() => client, { status: 'disconnected' })).rejects.toMatchObject({ code: 'network-error' })
    await expect(readVoiceCloudAccess(() => client, { status: 'disconnected' }, { chatGptTranscription: false }))
      .resolves.toEqual({ providers: [], account: null })
  })

  it('sends the recording with the account that the session first used', async () => {
    const client = server(() => ({ text: ' hello ' }))
    let accountId = 'account-a'
    const transcriber = new AppServerVoiceTranscriber(async () => ({
      providers: [], account: { client: () => client, providerId: 'chatgpt', chatGpt: true, accountId, language: 'ja' }
    }))
    await expect(transcriber.isAvailable()).resolves.toBe(true)
    await expect(transcriber.transcribe('session', await wavFile())).resolves.toEqual({ transcript: 'hello' })
    expect(client.sent).toEqual([{
      method: 'transcription/create',
      params: { providerId: 'chatgpt', accountId: 'account-a', language: 'ja', data: 'AQID', mimeType: 'audio/wav' }
    }])
    accountId = 'account-b'
    await expect(transcriber.isAvailable()).resolves.toBe(false)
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
    const transcriber = new AppServerVoiceTranscriber(() => readVoiceCloudAccess(() => client, connected))
    await transcriber.isAvailable()
    await expect(transcriber.transcribe('session', await wavFile())).rejects.toMatchObject({ code })
  })

  it('reports a rejected API key apart from an ended sign-in', async () => {
    const client = server(() => { throw rpcFailure('authRequired') })
    const transcriber = new AppServerVoiceTranscriber(() => readVoiceCloudAccess(() => client, connected, { transcriptionProvider: 'key' }))
    await transcriber.isAvailable()
    await expect(transcriber.transcribe('session', await wavFile())).rejects.toMatchObject({ code: 'api-key-rejected' })
  })

  it('reads the failure code from the wire, and treats a closed connection as a network error', async () => {
    const fromServer = new PassThrough()
    const toServer = new PassThrough()
    const requests = createInterface({ input: toServer })[Symbol.asyncIterator]()
    const client = new DesktopAppServerClient(fromServer, toServer)
    const account = { client: () => client, providerId: 'chatgpt', chatGpt: true }
    const refused = requestTranscript(account, 'transcription/stream/finish', { streamId: 'stream-a' })
    const { id } = JSON.parse((await requests.next()).value!) as { id: number }
    fromServer.write(`${JSON.stringify({
      jsonrpc: '2.0', id, error: { code: -32109, message: 'refused', data: { code: 'usageLimit' } }
    })}\n`)
    await expect(refused).rejects.toMatchObject({ code: 'usage-limit' })
    const lost = requestTranscript(account, 'transcription/stream/finish', { streamId: 'stream-a' })
    await requests.next()
    client.dispose()
    await expect(lost).rejects.toMatchObject({ code: 'network-error' })
  })

  it('drops the result of a cancelled recording', async () => {
    const client = server(() => new Promise(() => {}))
    const transcriber = new AppServerVoiceTranscriber(() => readVoiceCloudAccess(() => client, connected))
    await transcriber.isAvailable()
    const transcription = transcriber.transcribe('session', await wavFile())
    await transcriber.cancel()
    await expect(transcription).rejects.toMatchObject({ code: 'cancelled' })
  })
})
