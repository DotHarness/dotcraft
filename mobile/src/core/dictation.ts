import { JsonRpcError, type DotCraftWireClient } from '@dotcraft/sdk/wire'
import { soundLevel, toBase64, wavFile } from './audio'
import type { Transcriber } from './transcribers'

export interface Recorder {
  /** Delivers the audio still being captured before it resolves. */
  stop(): Promise<void>
}

export interface Microphone {
  requestAccess(): Promise<'granted' | 'denied' | 'blocked'>
  record(onAudio: (pcm: Uint8Array, sampleRate: number) => void): Promise<Recorder>
}

export type DictationError = 'signIn' | 'apiKey' | 'usageLimit' | 'network' | 'failed' | 'blocked' | 'microphone'

export interface DictationState {
  phase: 'idle' | 'starting' | 'recording' | 'transcribing' | 'failed' | 'done'
  at: number
  text: string
  send: boolean
  seconds: number
  levels: number[]
  error: DictationError | null
}

interface Take {
  transcriber: Transcriber
  language: string
  accountId: Promise<string | undefined> | null
  recorder: Recorder | null
  chunks: Uint8Array[]
  bytes: number
  sampleRate: number
  heard: boolean
  live: Promise<{ client: DotCraftWireClient; streamId: string }> | null
  liveFailed: boolean
  append: ((pcm: Uint8Array) => void) | null
  unsubscribe: (() => void)[]
}

export const MAX_RECORDING_BYTES = 9_600_000
export const LEVEL_COUNT = 48
const MIN_SECONDS = 0.25
const SPEECH_LEVEL = 0.003
const REQUEST_TIMEOUT_MS = 120_000

const IDLE: DictationState = { phase: 'idle', at: 0, text: '', send: false, seconds: 0, levels: [], error: null }

function errorOf(error: unknown, transcriber: Transcriber): DictationError {
  if (!(error instanceof JsonRpcError)) return 'network'
  switch ((error.data as { code?: string } | undefined)?.code) {
    case 'authRequired':
      return transcriber.chatGpt ? 'signIn' : 'apiKey'
    case 'usageLimit':
      return 'usageLimit'
    case 'networkError':
      return 'network'
    default:
      return 'failed'
  }
}

export class Dictation {
  private state = IDLE
  private take: Take | null = null
  private readonly listeners = new Set<() => void>()

  constructor(
    private readonly microphone: Microphone,
    private readonly client: () => DotCraftWireClient,
  ) {}

  readonly getState = (): DictationState => this.state

  readonly subscribe = (listener: () => void): (() => void) => {
    this.listeners.add(listener)
    return () => this.listeners.delete(listener)
  }

  async start(transcriber: Transcriber, language: string, at: number): Promise<void> {
    this.cancel()
    const take: Take = {
      transcriber,
      language,
      accountId: null,
      recorder: null,
      chunks: [],
      bytes: 0,
      sampleRate: 0,
      heard: false,
      live: null,
      liveFailed: false,
      append: null,
      unsubscribe: [],
    }
    this.take = take
    this.set({ ...IDLE, phase: 'starting', at })
    try {
      const access = await this.microphone.requestAccess()
      if (this.take !== take) return
      if (access !== 'granted') return this.end(access === 'blocked' ? 'blocked' : null)
      take.recorder = await this.microphone.record((pcm, sampleRate) => this.hear(take, pcm, sampleRate))
    } catch {
      if (this.take === take) this.end('microphone')
      return
    }
    if (this.take === take) this.set({ ...this.state, phase: 'recording' })
    else void take.recorder.stop()
  }

  /** Ends the recording and keeps its text. Without `send`, also withdraws an earlier request to send. */
  async finish(send = false): Promise<void> {
    const { take } = this
    if (!take) return
    if (this.state.phase === 'starting') return this.cancel()
    if (this.state.phase !== 'recording') {
      if (this.state.send && !send) this.set({ ...this.state, send })
      return
    }
    this.set({ ...this.state, phase: 'transcribing', send })
    const { recorder } = take
    take.recorder = null
    await recorder?.stop()
    if (this.take !== take) return
    if (!take.live || take.bytes < take.sampleRate * 2 * MIN_SECONDS) return this.cancel()
    try {
      const { client, streamId } = await take.live
      this.complete(take, await client.request('transcription/stream/finish', { streamId }, REQUEST_TIMEOUT_MS))
    } catch (error) {
      const kind = errorOf(error, take.transcriber)
      if (this.take !== take) return
      if (kind !== 'network' && kind !== 'failed') this.fail(kind)
      else if (take.heard) await this.sendWhole(take)
      else this.complete(take, { text: '' })
    }
  }

  async retry(): Promise<void> {
    if (!this.take || this.state.phase !== 'failed') return
    this.set({ ...this.state, phase: 'transcribing', error: null })
    await this.sendWhole(this.take)
  }

  reconnected(): void {
    const { take } = this
    if (this.state.phase === 'failed' && this.state.error === 'network') void this.retry()
    else if (this.state.phase === 'recording' && take?.liveFailed) this.openLive(take)
  }

  cancel(): void {
    const { take } = this
    this.end(null)
    if (!take) return
    void take.recorder?.stop()
    this.closeLive(take)
    take.live
      ?.then(({ client, streamId }) => client.request('transcription/stream/cancel', { streamId }))
      .catch(() => undefined)
  }

  private hear(take: Take, pcm: Uint8Array, sampleRate: number): void {
    if (this.take !== take) return
    take.sampleRate = sampleRate
    take.chunks.push(pcm)
    take.bytes += pcm.length
    if (!take.live) this.openLive(take)
    take.append?.(pcm)
    const level = soundLevel(pcm)
    if (level >= SPEECH_LEVEL) take.heard = true
    if (this.state.phase === 'transcribing') return
    this.set({
      ...this.state,
      seconds: Math.floor(take.bytes / (sampleRate * 2)),
      levels: [...this.state.levels, level].slice(-LEVEL_COUNT),
    })
    if (take.bytes >= MAX_RECORDING_BYTES) void this.finish()
  }

  private openLive(take: Take): void {
    take.liveFailed = false
    take.live = this.connectLive(take)
    take.live.catch(() => {
      take.liveFailed = true
    })
  }

  private async connectLive(take: Take) {
    const client = this.client()
    const { streamId } = await client.request('transcription/stream/start', { ...(await this.account(take)), language: take.language, sampleRate: take.sampleRate })
    const showing = (id: string) => id === streamId && this.take === take && this.state.phase === 'recording'
    take.unsubscribe = [
      client.on('transcription/stream/updated', (update) => {
        if (showing(update.streamId)) this.set({ ...this.state, text: update.text.trim() })
      }),
      client.on('transcription/stream/stopRequested', (request) => {
        if (showing(request.streamId)) void this.finish()
      }),
    ]
    take.append = (pcm: Uint8Array) => {
      void client.notify('transcription/stream/append', { streamId, data: toBase64(pcm) }).catch(() => undefined)
    }
    if (this.take === take) take.chunks.forEach(take.append)
    else this.closeLive(take)
    return { client, streamId }
  }

  private closeLive(take: Take): void {
    take.append = null
    for (const unsubscribe of take.unsubscribe.splice(0)) unsubscribe()
  }

  private async account(take: Take): Promise<{ providerId: string; accountId?: string }> {
    const { id: providerId, chatGpt } = take.transcriber
    if (!chatGpt) return { providerId }
    take.accountId ??= this.client()
      .request('provider/auth/status', { providerId })
      .then(({ accountId }) => accountId ?? undefined)
    try {
      return { providerId, accountId: await take.accountId }
    } catch (error) {
      take.accountId = null
      throw error
    }
  }

  private async sendWhole(take: Take): Promise<void> {
    try {
      const target = await this.account(take)
      if (this.take !== take) return
      const data = toBase64(wavFile(take.chunks, take.sampleRate))
      this.complete(take, await this.client().request('transcription/create', { ...target, language: take.language, data, mimeType: 'audio/wav' }, REQUEST_TIMEOUT_MS))
    } catch (error) {
      if (this.take === take) this.fail(errorOf(error, take.transcriber))
    }
  }

  private complete(take: Take, { text }: { text: string }): void {
    if (this.take !== take) return
    this.closeLive(take)
    this.take = null
    this.set({ ...this.state, phase: 'done', text: text.trim() })
  }

  private fail(error: DictationError): void {
    if (this.take) this.closeLive(this.take)
    this.set({ ...this.state, phase: 'failed', error })
  }

  private end(error: DictationError | null): void {
    this.take = null
    this.set({ ...IDLE, error })
  }

  private set(state: DictationState): void {
    this.state = state
    for (const listener of [...this.listeners]) listener()
  }
}
