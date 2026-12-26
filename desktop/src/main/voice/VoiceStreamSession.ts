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
  private readonly client: VoiceAppServerClient
  private readonly started: Promise<string>
  private readonly cancellation = rejection()
  private readonly stopListening: () => void
  private readonly early: ArrayBuffer[] = []
  private streamId: string | null = null
  private streaming = true
  private finished = false
  private hasSignal = false

  constructor(
    private readonly account: VoiceAccount,
    sampleRate: number,
    onStop: () => void,
    onTranscript: (text: string) => void
  ) {
    const client = this.client = account.client()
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
    this.started = this.start(sampleRate)
    this.started.catch(() => this.release())
  }

  append(pcm: ArrayBuffer): void {
    if (!this.hasSignal) {
      const samples = new Int16Array(pcm)
      let energy = 0
      for (const sample of samples) energy += sample * sample
      this.hasSignal = Math.sqrt(energy / samples.length) >= 0.003 * 32768
    }
    if (!this.streaming) return
    if (this.streamId) this.send(this.streamId, pcm)
    else this.early.push(pcm)
  }

  async transcribe(input: VoiceStreamEnd): Promise<VoiceTranscriptionResult> {
    if (!this.finished) {
      this.finished = true
      try {
        return await Promise.race([this.finish(), this.cancellation.promise])
      } catch (error) {
        const failure = toVoiceError(error, this.account)
        if (failure.code !== 'network-error' && failure.code !== 'transcription-failed') throw failure
        if (!this.hasSignal) return { transcript: '' }
      } finally {
        this.release()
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
      .then((streamId) => this.client.sendRequest('transcription/stream/cancel', { streamId }))
      .catch(() => {})
  }

  private async start(sampleRate: number): Promise<string> {
    const { providerId, accountId, language } = this.account
    const { streamId } = await this.client.sendRequest<{ streamId: string }>(
      'transcription/stream/start', { providerId, accountId, language, sampleRate })
    this.streamId = streamId
    for (const pcm of this.early.splice(0)) this.send(streamId, pcm)
    return streamId
  }

  private async finish(): Promise<VoiceTranscriptionResult> {
    const streamId = await this.started
    if (!this.streaming) throw new VoiceRuntimeError('network-error')
    return requestTranscript(this.account, 'transcription/stream/finish', { streamId })
  }

  private send(streamId: string, pcm: ArrayBuffer): void {
    void this.client
      .sendNotification('transcription/stream/append', { streamId, data: toBase64(new Uint8Array(pcm)) })
      .catch(() => {})
  }

  private release(): void {
    this.streaming = false
    this.early.length = 0
    this.stopListening()
  }
}

function rejection(): { promise: Promise<never>; reject: (error: Error) => void } {
  let reject!: (error: Error) => void
  const promise = new Promise<never>((_resolve, fail) => { reject = fail })
  promise.catch(() => {})
  return { promise, reject }
}
