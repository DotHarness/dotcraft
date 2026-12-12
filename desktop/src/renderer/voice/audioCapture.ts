import { VOICE_SAMPLE_RATE, type VoiceApi } from '../../shared/voice'
import workletUrl from './voiceCapture.worklet.js?url&no-inline'

export type CapturedVoiceAudio = { durationMs: number } & (
  | { pcm16: ArrayBuffer }
  | { streamId: string; webm: ArrayBuffer }
)

export type CaptureErrorCode =
  | 'permission-denied'
  | 'device-missing'
  | 'device-unavailable'
  | 'invalid-audio'

export class VoiceCaptureError extends Error {
  constructor(readonly code: CaptureErrorCode, options?: ErrorOptions) {
    super(code, options)
    this.name = 'VoiceCaptureError'
  }
}

export class VoiceAudioCapture {
  private readonly chunks: Float32Array[] = []
  private closed = false
  private sampleCount = 0
  private onFrame?: (frame: ArrayBuffer) => void
  private drained?: () => void
  private recorder?: MediaRecorder
  private readonly parts: Blob[] = []
  streamId?: string

  private constructor(
    private readonly stream: MediaStream,
    private readonly context: AudioContext,
    private readonly source: MediaStreamAudioSourceNode,
    private readonly processor: AudioWorkletNode,
    private readonly silentGain: GainNode,
    private readonly onLevel: (level: number) => void
  ) {}

  static async start(
    deviceId: string | undefined,
    onLevel: (level: number) => void,
    onDefaultDeviceFallback?: () => void
  ): Promise<VoiceAudioCapture> {
    if (!navigator.mediaDevices?.getUserMedia) throw new VoiceCaptureError('device-missing')
    let stream: MediaStream
    try {
      stream = await requestStream(deviceId)
    } catch (error) {
      if (!deviceId || !isMissingSelectedDeviceError(error)) {
        throw new VoiceCaptureError(mapMediaError(error))
      }
      try {
        stream = await requestStream(undefined)
        onDefaultDeviceFallback?.()
      } catch (fallbackError) {
        throw new VoiceCaptureError(mapMediaError(fallbackError))
      }
    }

    let context: AudioContext | null = null
    try {
      context = new AudioContext({ latencyHint: 'interactive' })
      const source = context.createMediaStreamSource(stream)
      const silentGain = context.createGain()
      silentGain.gain.value = 0
      await context.audioWorklet.addModule(workletUrl)
      const processor = new AudioWorkletNode(context, 'dotcraft-voice-capture', { outputChannelCount: [1] })
      source.connect(processor).connect(silentGain).connect(context.destination)
      if (context.state === 'suspended') await context.resume().catch(() => {})
      const capture = new VoiceAudioCapture(stream, context, source, processor, silentGain, onLevel)
      processor.port.onmessage = ({ data }: MessageEvent<Float32Array | 'stopped'>) => {
        if (data === 'stopped') capture.drained?.()
        else capture.accept(data)
      }
      return capture
    } catch (error) {
      for (const track of stream.getTracks()) track.stop()
      await context?.close().catch(() => {})
      throw new VoiceCaptureError('device-unavailable', { cause: error })
    }
  }

  async beginStream(threadId: string, voice: VoiceApi): Promise<void> {
    const recorder = new MediaRecorder(this.stream, { mimeType: 'audio/webm' })
    recorder.ondataavailable = ({ data }) => {
      if (data.size) this.parts.push(data)
    }
    recorder.start(1_000)
    const id = await voice.beginStream(threadId, this.context.sampleRate)
    if (!id) {
      recorder.stop()
      return
    }
    this.streamId = id
    this.recorder = recorder
    this.onFrame = (frame) => voice.appendStream(id, frame)
    for (const chunk of this.chunks) this.onFrame(floatToPcm16(chunk).buffer)
    this.chunks.length = 0
  }

  private flush(): Promise<void> {
    return new Promise<void>((resolve) => {
      const timer = setTimeout(resolve, 250)
      this.drained = () => {
        clearTimeout(timer)
        resolve()
      }
      this.processor.port.postMessage('stop')
    })
  }

  async stop(): Promise<CapturedVoiceAudio> {
    if (this.closed) throw new VoiceCaptureError('invalid-audio')
    const recorder = this.recorder
    const saved = recorder?.state === 'recording' ? new Promise<void>((resolve) => {
      recorder.onstop = () => resolve()
      recorder.stop()
    }) : undefined
    const sourceSampleRate = this.context.sampleRate
    try {
      await this.flush()
    } finally {
      this.closed = true
      await this.disposeGraph()
    }
    if (!this.sampleCount) throw new VoiceCaptureError('invalid-audio')
    if (this.streamId) {
      await saved
      return {
        streamId: this.streamId,
        webm: await new Blob(this.parts).arrayBuffer(),
        durationMs: Math.round(this.sampleCount * 1_000 / sourceSampleRate)
      }
    }
    const source = merge(this.chunks)
    const resampled = resampleLinear(source, sourceSampleRate, VOICE_SAMPLE_RATE)
    const pcm16 = floatToPcm16(resampled)
    return {
      pcm16: pcm16.buffer,
      durationMs: Math.round((resampled.length / VOICE_SAMPLE_RATE) * 1_000)
    }
  }

  async abort(): Promise<void> {
    if (this.closed) return
    this.closed = true
    await this.disposeGraph()
    this.chunks.length = 0
  }

  private accept(chunk: Float32Array): void {
    if (this.closed || !(chunk instanceof Float32Array) || chunk.length === 0) return
    this.sampleCount += chunk.length
    if (!this.recorder) this.chunks.push(chunk)
    this.onFrame?.(floatToPcm16(chunk).buffer)
    let energy = 0
    for (let index = 0; index < chunk.length; index += 1) energy += chunk[index] * chunk[index]
    const rms = Math.sqrt(energy / chunk.length)
    const normalized = Math.max(0, Math.min(1, (rms - 0.008) / 0.18))
    this.onLevel(Math.pow(normalized, 0.65))
  }

  private async disposeGraph(): Promise<void> {
    this.processor.port.close()
    if (this.recorder?.state === 'recording') this.recorder.stop()
    this.source.disconnect()
    this.processor.disconnect()
    this.silentGain.disconnect()
    for (const track of this.stream.getTracks()) track.stop()
    await this.context.close().catch(() => {})
  }
}

function merge(chunks: Float32Array[]): Float32Array {
  const total = chunks.reduce((sum, chunk) => sum + chunk.length, 0)
  const merged = new Float32Array(total)
  let offset = 0
  for (const chunk of chunks) {
    merged.set(chunk, offset)
    offset += chunk.length
  }
  return merged
}

export function resampleLinear(input: Float32Array, sourceRate: number, targetRate: number): Float32Array {
  if (input.length === 0 || sourceRate <= 0 || targetRate <= 0) return new Float32Array()
  if (sourceRate === targetRate) return input.slice()
  const outputLength = Math.max(1, Math.round(input.length * targetRate / sourceRate))
  const output = new Float32Array(outputLength)
  const ratio = sourceRate / targetRate
  for (let index = 0; index < outputLength; index += 1) {
    const position = index * ratio
    const left = Math.min(input.length - 1, Math.floor(position))
    const right = Math.min(input.length - 1, left + 1)
    const mix = position - left
    output[index] = input[left] * (1 - mix) + input[right] * mix
  }
  return output
}

export function floatToPcm16(input: Float32Array): Int16Array<ArrayBuffer> {
  const output = new Int16Array(input.length)
  for (let index = 0; index < input.length; index += 1) {
    const sample = Math.max(-1, Math.min(1, input[index]))
    output[index] = sample < 0 ? Math.round(sample * 0x8000) : Math.round(sample * 0x7fff)
  }
  return output
}

async function requestStream(deviceId: string | undefined): Promise<MediaStream> {
  return navigator.mediaDevices.getUserMedia({
    audio: {
      channelCount: 1,
      ...(deviceId ? { deviceId: { exact: deviceId } } : {})
    },
    video: false
  })
}

function isMissingSelectedDeviceError(error: unknown): boolean {
  const name = mediaErrorName(error)
  return name === 'NotFoundError' || name === 'OverconstrainedError'
}

export function mapMediaError(error: unknown): CaptureErrorCode {
  const name = mediaErrorName(error)
  if (name === 'NotAllowedError' || name === 'SecurityError') return 'permission-denied'
  if (name === 'NotFoundError' || name === 'OverconstrainedError') return 'device-missing'
  if (name === 'NotReadableError' || name === 'TrackStartError') return 'device-unavailable'
  return 'device-missing'
}

function mediaErrorName(error: unknown): string {
  if (typeof error !== 'object' || error == null || !('name' in error)) return ''
  return typeof error.name === 'string' ? error.name : ''
}
