import type { ProviderAuthStatusResult, ProviderListResult } from '@dotcraft/sdk/contracts'
import { readFile } from 'fs/promises'

import type { ConnectionStatusPayload } from '../../shared/connectionStatus'
import type { VoiceCloudProvider, VoiceProviderPreference } from '../../shared/voice'
import { VoiceRuntimeError, type VoiceCloudTranscriber } from './VoiceRuntimeService'
import type { VoiceTranscriptionResult } from './VoiceWorkerClient'

const REQUEST_TIMEOUT_MS = 120_000

export interface VoiceAppServerClient {
  sendRequest<T = unknown>(method: string, params?: unknown, timeoutMs?: number | null): Promise<T>
  sendNotification(method: string, params?: unknown): Promise<void>
  onNotification(callback: (method: string, params: unknown) => void): () => void
  once(event: 'close' | 'disposed', listener: () => void): unknown
  off(event: 'close' | 'disposed', listener: () => void): unknown
}

export interface VoiceAccount {
  /** The project's client now, since reconnecting replaces it. */
  client: () => VoiceAppServerClient
  providerId: string
  chatGpt: boolean
  accountId?: string
  language?: string
}

export interface VoiceCloudAccess {
  providers: VoiceCloudProvider[]
  account: VoiceAccount | null
}

export type ReadVoiceCloudAccess = () => Promise<VoiceCloudAccess>

export async function readVoiceCloudAccess(
  client: (() => VoiceAppServerClient) | null,
  connection: Pick<ConnectionStatusPayload, 'status' | 'capabilities'>,
  preference: VoiceProviderPreference = {},
  language?: string
): Promise<VoiceCloudAccess> {
  const { transcriptionProvider, chatGptTranscription } = preference
  const localOnly = !transcriptionProvider && chatGptTranscription === false
  if (!client || connection.status !== 'connected') {
    if (localOnly) return { providers: [], account: null }
    throw new VoiceRuntimeError('network-error')
  }
  if (connection.capabilities?.transcription !== true) return { providers: [], account: null }
  const listed = await client().sendRequest<ProviderListResult>('provider/list', {})
  const providers = (listed.providers ?? []).flatMap((entry): VoiceCloudProvider[] => {
    const chatGpt = entry.authMethod === 'chatgptOAuth'
    const ready = chatGpt ? entry.isAuthenticated : entry.hasApiKey
    if (!entry.id || !entry.supportsTranscription || !ready) return []
    return [{ id: entry.id, name: entry.displayName ?? entry.id, chatGpt, protocol: entry.protocol }]
  })
  const selected = localOnly ? undefined : providers.find((provider) =>
    transcriptionProvider ? provider.id === transcriptionProvider : provider.chatGpt)
  if (!selected) return { providers, account: null }
  const { id: providerId, chatGpt } = selected
  if (!chatGpt) return { providers, account: { client, providerId, chatGpt, language } }
  const { accountId } = await client().sendRequest<ProviderAuthStatusResult>('provider/auth/status', { providerId })
  return { providers, account: { client, providerId, chatGpt, accountId: accountId ?? undefined, language } }
}

export function isSameVoiceAccount(left: VoiceAccount, right: VoiceAccount | null): boolean {
  return left.providerId === right?.providerId && left.accountId === right.accountId
}

export function changesVoiceAvailability(method: string, params: unknown): boolean {
  if (method === 'provider/auth/usage/updated') return true
  return method === 'config/changed' && (params as { regions?: string[] }).regions?.includes('providers') === true
}

export async function transcribeRecording(
  account: VoiceAccount,
  audio: Uint8Array,
  mimeType: 'audio/wav' | 'audio/webm'
): Promise<VoiceTranscriptionResult> {
  return requestTranscript(account, 'transcription/create', {
    providerId: account.providerId,
    accountId: account.accountId,
    language: account.language,
    data: toBase64(audio),
    mimeType
  })
}

export async function requestTranscript(
  account: VoiceAccount,
  method: string,
  params: unknown
): Promise<VoiceTranscriptionResult> {
  try {
    const { text } = await account.client().sendRequest<{ text: string }>(method, params, REQUEST_TIMEOUT_MS)
    return { transcript: text.trim() }
  } catch (error) {
    throw toVoiceError(error, account)
  }
}

export function toBase64(audio: Uint8Array): string {
  return Buffer.from(audio.buffer, audio.byteOffset, audio.byteLength).toString('base64')
}

export function toVoiceError(error: unknown, account: VoiceAccount): VoiceRuntimeError {
  if (error instanceof VoiceRuntimeError) return error
  const { rpcCode, data } = error as { rpcCode?: number; data?: { code?: unknown } }
  // Without a JSON-RPC answer the connection itself failed.
  if (rpcCode === undefined) return new VoiceRuntimeError('network-error')
  switch (data?.code) {
    case 'authRequired': return new VoiceRuntimeError(account.chatGpt ? 'auth-required' : 'api-key-rejected')
    case 'usageLimit': return new VoiceRuntimeError('usage-limit')
    case 'networkError': return new VoiceRuntimeError('network-error')
    default: return new VoiceRuntimeError('transcription-failed')
  }
}

export class AppServerVoiceTranscriber implements VoiceCloudTranscriber {
  private account: VoiceAccount | null = null
  private interrupt: ((error: Error) => void) | null = null

  constructor(private readonly readAccess: ReadVoiceCloudAccess) {}

  async isAvailable(): Promise<boolean> {
    const { account } = await this.readAccess()
    this.account ??= account
    return this.account !== null && isSameVoiceAccount(this.account, account)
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
