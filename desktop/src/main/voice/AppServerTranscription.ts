import type { ProviderAuthStatusResult, ProviderListResult } from '@dotcraft/sdk/contracts'
import { readFile } from 'fs/promises'

import type { ConnectionStatusPayload } from '../../shared/connectionStatus'
import { VoiceRuntimeError } from './VoiceRuntimeService'
import type { VoiceTranscriber, VoiceTranscriptionResult } from './VoiceWorkerClient'

const REQUEST_TIMEOUT_MS = 120_000

export interface VoiceAppServerClient {
  sendRequest<T = unknown>(method: string, params?: unknown, timeoutMs?: number | null): Promise<T>
  sendNotification(method: string, params?: unknown): Promise<void>
  onNotification(callback: (method: string, params: unknown) => void): () => void
  once(event: 'close' | 'disposed', listener: () => void): unknown
  off(event: 'close' | 'disposed', listener: () => void): unknown
}

export interface VoiceChatGptAccount {
  client: VoiceAppServerClient
  providerId: string
  accountId?: string
}

export type ReadVoiceChatGptAccount = () => Promise<VoiceChatGptAccount | null>

/** Answers null when the AppServer offers no signed-in ChatGPT transcription, and throws without a connection. */
export async function readVoiceChatGptAccount(
  client: VoiceAppServerClient | null,
  connection: Pick<ConnectionStatusPayload, 'status' | 'capabilities'>
): Promise<VoiceChatGptAccount | null> {
  if (!client || connection.status !== 'connected') throw new VoiceRuntimeError('network-error')
  if (connection.capabilities?.transcription !== true) return null
  const { providers } = await client.sendRequest<ProviderListResult>('provider/list', {})
  const provider = providers?.find((entry) =>
    entry.authMethod === 'chatgptOAuth' && entry.supportsTranscription && entry.isAuthenticated)
  if (!provider?.id) return null
  const { accountId } = await client.sendRequest<ProviderAuthStatusResult>(
    'provider/auth/status', { providerId: provider.id })
  return { client, providerId: provider.id, accountId: accountId ?? undefined }
}

export async function transcribeRecording(
  account: VoiceChatGptAccount,
  audio: Uint8Array,
  mimeType: 'audio/wav' | 'audio/webm'
): Promise<VoiceTranscriptionResult> {
  return requestTranscript(account.client, 'transcription/create', {
    providerId: account.providerId,
    accountId: account.accountId,
    data: toBase64(audio),
    mimeType
  })
}

export async function requestTranscript(
  client: VoiceAppServerClient,
  method: string,
  params: unknown
): Promise<VoiceTranscriptionResult> {
  try {
    const { text } = await client.sendRequest<{ text: string }>(method, params, REQUEST_TIMEOUT_MS)
    return { transcript: text.trim() }
  } catch (error) {
    throw toVoiceError(error)
  }
}

export function toBase64(audio: Uint8Array): string {
  return Buffer.from(audio.buffer, audio.byteOffset, audio.byteLength).toString('base64')
}

export function toVoiceError(error: unknown): VoiceRuntimeError {
  if (error instanceof VoiceRuntimeError) return error
  const { rpcCode, data } = error as { rpcCode?: number; data?: { code?: unknown } }
  // Without a JSON-RPC answer the connection itself failed.
  if (rpcCode === undefined) return new VoiceRuntimeError('network-error')
  switch (data?.code) {
    case 'authRequired': return new VoiceRuntimeError('auth-required')
    case 'usageLimit': return new VoiceRuntimeError('usage-limit')
    case 'networkError': return new VoiceRuntimeError('network-error')
    default: return new VoiceRuntimeError('transcription-failed')
  }
}

export class AppServerVoiceTranscriber implements VoiceTranscriber {
  private account: VoiceChatGptAccount | null = null
  private interrupt: ((error: Error) => void) | null = null

  constructor(private readonly readAccount: ReadVoiceChatGptAccount) {}

  async isSignedIn(): Promise<boolean> {
    const current = await this.readAccount()
    if (!current) return false
    this.account ??= current
    return current.accountId === this.account.accountId
  }

  async transcribe(_sessionId: string, wavPath: string): Promise<VoiceTranscriptionResult> {
    const account = this.account!
    const interrupted = new Promise<never>((_resolve, reject) => { this.interrupt = reject })
    const upload = readFile(wavPath).then((audio) => transcribeRecording(account, audio, 'audio/wav'))
    return Promise.race([upload, interrupted])
  }

  async cancel(): Promise<void> {
    this.interrupt?.(new VoiceRuntimeError('cancelled'))
  }

  shutdown(): Promise<void> {
    return this.cancel()
  }
}
