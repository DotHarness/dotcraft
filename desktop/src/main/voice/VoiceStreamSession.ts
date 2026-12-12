import { ChatGptDictation, openDictationSocket } from './ChatGptDictation'
import { ChatGptVoiceTranscriber, type ReadVoiceChatGptAuth } from './VoiceChatGptTranscriber'
import { VoiceRuntimeError } from './VoiceRuntimeService'
import type { VoiceTranscriptionResult } from './VoiceWorkerClient'
import type { VoiceStreamEnd } from '../../shared/voice'

export interface VoiceStream {
  append(pcm: ArrayBuffer): void
  transcribe(input: VoiceStreamEnd): Promise<VoiceTranscriptionResult>
  cancel(): void
}

export class VoiceStreamSession implements VoiceStream {
  private readonly upload: ChatGptVoiceTranscriber
  private dictation?: ChatGptDictation
  private cancelled = false
  private hasSignal = false

  constructor(
    private readonly sessionId: string,
    sampleRate: number,
    readAuth: ReadVoiceChatGptAuth,
    onStop: () => void,
    onTranscript: (text: string) => void
  ) {
    this.upload = new ChatGptVoiceTranscriber(readAuth)
    this.dictation = new ChatGptDictation(sampleRate, async () => {
      const auth = await readAuth(false)
      if (!auth) throw new VoiceRuntimeError('auth-required')
      if (this.cancelled) throw new VoiceRuntimeError('cancelled')
      return openDictationSocket(auth)
    }, onStop, onTranscript)
  }

  append(pcm: ArrayBuffer): void {
    if (!this.hasSignal) {
      const samples = new Int16Array(pcm)
      let energy = 0
      for (const sample of samples) energy += sample * sample
      this.hasSignal = Math.sqrt(energy / samples.length) >= 0.003 * 32768
    }
    this.dictation?.append(pcm)
  }

  async transcribe(input: VoiceStreamEnd): Promise<VoiceTranscriptionResult> {
    if (this.dictation) {
      try {
        return { transcript: await this.dictation.finish() }
      } catch (error) {
        if (!(error instanceof VoiceRuntimeError) ||
          (error.code !== 'network-error' && error.code !== 'transcription-failed')) throw error
        if (!this.hasSignal) return { transcript: '' }
      } finally {
        this.dictation = undefined
      }
    }
    if (this.cancelled) throw new VoiceRuntimeError('cancelled')
    const audio = new Blob([input.webm], { type: 'audio/webm' })
    return this.upload.transcribe(this.sessionId, audio)
  }

  cancel(): void {
    this.cancelled = true
    this.dictation?.cancel()
    void this.upload.cancel(this.sessionId)
  }
}
