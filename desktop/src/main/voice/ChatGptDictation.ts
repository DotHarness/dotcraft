import { session } from 'electron'
import { HttpsProxyAgent } from 'https-proxy-agent'
import { WebSocket } from 'ws'

import type { VoiceErrorCode } from '../../shared/voice'
import type { VoiceChatGptAuth } from './VoiceChatGptTranscriber'
import { VoiceRuntimeError } from './VoiceRuntimeService'

const DICTATION_URL = 'wss://chatgpt.com/backend-api/dictation/stream?dictation_surface=composer&client_type=desktop'

export async function openDictationSocket(auth: VoiceChatGptAuth): Promise<WebSocket> {
  const proxy = await session.defaultSession.resolveProxy(DICTATION_URL)
  const match = /^(PROXY|HTTPS) ([^;]+)/.exec(proxy)
  if (!match && !proxy.startsWith('DIRECT')) throw new VoiceRuntimeError('network-error')
  const headers: Record<string, string> = { Authorization: `Bearer ${auth.authToken}` }
  if (auth.accountId) headers['ChatGPT-Account-Id'] = auth.accountId
  return new WebSocket(DICTATION_URL, 'chatgpt-dictation', {
    headers,
    agent: match ? new HttpsProxyAgent(`${match[1] === 'HTTPS' ? 'https' : 'http'}://${match[2]}`) : undefined,
    followRedirects: false
  })
}

type Outcome = { transcript: string } | { error: VoiceErrorCode }

interface Utterance {
  final?: { revision: number; text: string }
  segment?: { revision: number; text: string }
}

export class ChatGptDictation {
  private socket?: WebSocket
  private readonly result = Promise.withResolvers<Outcome>()
  private readonly utterances = new Map<string, Utterance>()
  private liveText = ''
  private pending: Buffer[] | null = []
  private timer?: NodeJS.Timeout
  private stopping = false
  private closeSent = false
  private ended = false
  private receivedAudio = false

  constructor(
    private readonly sampleRate: number,
    connect: () => Promise<WebSocket>,
    private readonly onStop: () => void,
    private readonly onTranscript: (text: string) => void
  ) {
    this.timeout(10_000)
    void connect().then((socket) => {
      socket.on('error', () => this.fail('network-error'))
      if (this.ended) {
        socket.terminate()
        return
      }
      this.socket = socket
      socket.once('unexpected-response', (request, response) => {
        response.resume()
        request.destroy()
        const status = response.statusCode
        this.fail(status === 401 || status === 403 ? 'auth-required' : status === 429 ? 'usage-limit' : 'network-error')
      })
      socket.once('close', () => this.fail('network-error'))
      socket.once('open', () => this.send({
        type: 'session.start',
        client_capabilities: ['server_stop_requested'],
        config: {
          input_audio_format: 'pcm16',
          sample_rate_hz: sampleRate,
          num_channels: 1,
          max_buffer_size_bytes: 4_194_304,
          max_utterance_duration_ms: 30_000,
          session_ttl_ms: 300_000,
          provider_mode: 'streaming_sse',
          transcript_delivery_mode: 'segment',
          vad: { type: 'server_vad', threshold: 0.5, prefix_padding_ms: 300, silence_duration_ms: 500 }
        }
      }))
      socket.on('message', (data) => {
        if (this.ended) return
        try {
          this.receive(JSON.parse(data.toString()))
        } catch {
          this.fail('transcription-failed')
        }
      })
    }).catch((error) => this.fail(error instanceof VoiceRuntimeError ? error.code : 'network-error'))
  }

  append(pcm: ArrayBuffer): void {
    if (this.ended || this.stopping) return
    this.receivedAudio = true
    const frame = Buffer.from(pcm)
    if (this.pending) this.pending.push(frame)
    else this.sendFrame(frame)
  }

  async finish(): Promise<string> {
    this.stopping = true
    if (!this.pending && !this.ended) this.closeStream()
    const outcome = await this.result.promise
    if ('error' in outcome) throw new VoiceRuntimeError(outcome.error)
    return outcome.transcript
  }

  cancel(): void {
    this.fail('cancelled')
  }

  private receive(event: Record<string, unknown>): void {
    const { type, utterance_id: id, revision, text } = event
    if (typeof id === 'string' && !this.utterances.has(id)) this.utterances.set(id, {})
    switch (type) {
      case 'session.started':
        if (!this.pending) return
        performance.mark('voice.stream-ready')
        clearTimeout(this.timer)
        for (const frame of this.pending) this.sendFrame(frame)
        this.pending = null
        if (this.stopping) this.closeStream()
        break
      case 'session.stop_requested':
        if (!this.stopping) this.onStop()
        break
      case 'transcript.segment':
      case 'transcript.final': {
        if (typeof id !== 'string' || typeof text !== 'string' || typeof revision !== 'number') {
          if (type === 'transcript.segment') return
          return this.fail('transcription-failed')
        }
        const current = this.utterances.get(id)!
        if (type === 'transcript.final') {
          if (revision < (current.final?.revision ?? -1)) return
          current.final = { revision, text }
        } else {
          if (current.final || revision < (current.segment?.revision ?? -1)) return
          current.segment = { revision, text }
        }
        this.publishLiveText()
        break
      }
      case 'session.updated': {
        if ((event.session as { status?: string })?.status !== 'closed') return
        const ordered = [...this.utterances.values()]
        if (!this.closeSent || ordered.some((item) => item.segment && !item.final)) return this.fail('transcription-failed')
        this.complete({ transcript: joinUtterances(ordered.map((item) => item.final?.text)) })
        break
      }
      case 'session.error':
        if (!event.fatal) break
        this.fail('transcription-failed')
        break
      case 'transcript.failed':
        this.fail('transcription-failed')
        break
    }
  }

  private publishLiveText(): void {
    const text = joinUtterances([...this.utterances.values()].map((item) => (item.final ?? item.segment)?.text))
    if (text === this.liveText) return
    this.liveText = text
    this.onTranscript(text)
  }

  private sendFrame(frame: Buffer): void {
    this.send({ type: 'audio.append', audio: frame.toString('base64') })
  }

  private closeStream(): void {
    if (this.closeSent) return
    this.closeSent = true
    const tailSilenceSamples = Math.ceil(this.sampleRate * 0.25)
    if (this.receivedAudio) this.sendFrame(Buffer.alloc(tailSilenceSamples * Int16Array.BYTES_PER_ELEMENT))
    this.send({ type: 'session.close' })
    this.timeout(8_000)
  }

  private send(message: object): void {
    if (this.socket?.readyState === WebSocket.OPEN) this.socket.send(JSON.stringify(message))
  }

  private timeout(ms: number): void {
    this.timer = setTimeout(() => this.fail('network-error'), ms)
  }

  private fail(error: VoiceErrorCode): void {
    this.complete({ error })
  }

  private complete(outcome: Outcome): void {
    if (this.ended) return
    this.ended = true
    clearTimeout(this.timer)
    this.pending = null
    this.result.resolve(outcome)
    this.socket?.close()
    this.socket = undefined
  }
}

function joinUtterances(texts: Array<string | undefined>): string {
  return texts.map((text) => text?.trim()).filter(Boolean).join(' ')
}
