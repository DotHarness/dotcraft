import type { VoiceStreamEnd } from '../../shared/voice'
import {
  requestTranscript,
  toBase64,
  toVoiceError,
  transcribeRecording,
  type VoiceAccount,
  type VoiceAppServerClient
} from './AppServerTranscription'
import { VoiceRuntimeError } from './VoiceRuntimeService'
import type { VoiceTranscriptionResult } from './VoiceWorkerClient'

export interface VoiceStream {
  append(pcm: ArrayBuffer): void
  transcribe(input: VoiceStreamEnd): Promise<VoiceTranscriptionResult>
  cancel(): void
}

export class VoiceStreamSession implements VoiceStream {
  private client: VoiceAppServerClient | null = null
  private account: VoiceAccount | null = null
  private accountError: VoiceRuntimeError | null = null
  private readonly started: Promise<{ client: VoiceAppServerClient; account: VoiceAccount; streamId: string }>
  private readonly cancellation = rejection()
  private stopListening: (() => void) | null = null
  private readonly early: ArrayBuffer[] = []
  private streamId: string | null = null
  private streaming = true
  private finished = false
  private hasSignal = false

  constructor(
    account: VoiceAccount | Promise<VoiceAccount>,
    sampleRate: number,
    onStop: () => void,
    onTranscript: (text: string) => void,
    private readonly retryAccount?: () => Promise<VoiceAccount>
  ) {
    if (account instanceof Promise) {
      this.started = this.startDeferred(account, sampleRate, onStop, onTranscript)
    } else {
      const client = this.bindAccount(account, onStop, onTranscript)
      this.started = this.start(client, account, sampleRate)
    }
    this.started.catch((error) => {
      if (!this.account) {
        this.accountError = error instanceof VoiceRuntimeError ? error : new VoiceRuntimeError('network-error')
      }
      this.release()
    })
  }

  append(pcm: ArrayBuffer): void {
    if (!this.hasSignal) {
      const samples = new Int16Array(pcm)
      let energy = 0
      for (const sample of samples) energy += sample * sample
      this.hasSignal = Math.sqrt(energy / samples.length) >= 0.003 * 32768
    }
    if (!this.streaming) return
    if (this.streamId && this.client) this.send(this.client, this.streamId, pcm)
    else this.early.push(pcm)
  }

  async transcribe(input: VoiceStreamEnd): Promise<VoiceTranscriptionResult> {
    if (!this.finished) {
      this.finished = true
      try {
        return await Promise.race([this.finish(), this.cancellation.promise])
      } catch (error) {
        if (!this.account) {
          const failure = error instanceof VoiceRuntimeError ? error : new VoiceRuntimeError('network-error')
          this.accountError = failure
          throw failure
        }
        const failure = toVoiceError(error, this.account)
        if (failure.code !== 'network-error' && failure.code !== 'transcription-failed') throw failure
        if (!this.hasSignal) return { transcript: '' }
      } finally {
        this.release()
      }
    }
    if (!this.account) {
      if (!this.retryAccount) throw this.accountError ?? new VoiceRuntimeError('auth-required')
      try {
        this.account = await Promise.race([this.retryAccount(), this.cancellation.promise])
        this.accountError = null
      } catch (error) {
        const failure = error instanceof VoiceRuntimeError ? error : new VoiceRuntimeError('network-error')
        this.accountError = failure
        throw failure
      }
    }
    return Promise.race([
      transcribeRecording(this.account, new Uint8Array(input.webm), 'audio/webm'),
      this.cancellation.promise
    ])
  }

  cancel(): void {
    this.cancellation.reject(new VoiceRuntimeError('cancelled'))
    if (!this.streaming) return
    this.release()
    void this.started
      .then(({ client, streamId }) => client.sendRequest('transcription/stream/cancel', { streamId }))
      .catch(() => {})
  }

  private bindAccount(
    account: VoiceAccount,
    onStop: () => void,
    onTranscript: (text: string) => void
  ): VoiceAppServerClient {
    const client = account.client()
    this.account = account
    this.client = client
    const unsubscribe = client.onNotification((method, params) => {
      if (!method.startsWith('transcription/stream/')) return
      const { streamId, text } = params as { streamId: string; text: string }
      if (!this.streaming || streamId !== this.streamId) return
      if (method === 'transcription/stream/updated') onTranscript(text)
      else if (method === 'transcription/stream/stopRequested') onStop()
    })
    const lose = (): void => this.release()
    client.once('close', lose)
    client.once('disposed', lose)
    this.stopListening = () => {
      unsubscribe()
      client.off('close', lose)
      client.off('disposed', lose)
    }
    return client
  }

  private async startDeferred(
    pendingAccount: Promise<VoiceAccount>,
    sampleRate: number,
    onStop: () => void,
    onTranscript: (text: string) => void
  ): Promise<{ client: VoiceAppServerClient; account: VoiceAccount; streamId: string }> {
    const account = await Promise.race([pendingAccount, this.cancellation.promise])
    if (!this.streaming) throw new VoiceRuntimeError('cancelled')
    const client = this.bindAccount(account, onStop, onTranscript)
    return this.start(client, account, sampleRate)
  }

  private async start(
    client: VoiceAppServerClient,
    account: VoiceAccount,
    sampleRate: number
  ): Promise<{ client: VoiceAppServerClient; account: VoiceAccount; streamId: string }> {
    const { providerId, accountId, language } = account
    const { streamId } = await client.sendRequest<{ streamId: string }>(
      'transcription/stream/start', { providerId, accountId, language, sampleRate })
    this.streamId = streamId
    if (this.streaming) {
      for (const pcm of this.early.splice(0)) this.send(client, streamId, pcm)
    }
    return { client, account, streamId }
  }

  private async finish(): Promise<VoiceTranscriptionResult> {
    const { account, streamId } = await this.started
    if (!this.streaming) throw new VoiceRuntimeError('network-error')
    return requestTranscript(account, 'transcription/stream/finish', { streamId })
  }

  private send(client: VoiceAppServerClient, streamId: string, pcm: ArrayBuffer): void {
    void client
      .sendNotification('transcription/stream/append', { streamId, data: toBase64(new Uint8Array(pcm)) })
      .catch(() => {})
  }

  private release(): void {
    this.streaming = false
    this.early.length = 0
    this.stopListening?.()
    this.stopListening = null
  }
}

function rejection(): { promise: Promise<never>; reject: (error: Error) => void } {
  let reject!: (error: Error) => void
  const promise = new Promise<never>((_resolve, fail) => { reject = fail })
  promise.catch(() => {})
  return { promise, reject }
}
