const TRANSCRIPT = 'Check why the nightly build failed and summarize what changed since yesterday.'
const WORDS = TRANSCRIPT.split(' ')
const BASE64_CHARS_PER_WORD = 12_800

type Notify = (method: string, params: Record<string, unknown>) => void
type Outcome = { result?: unknown; error?: { code: number; message: string; data?: unknown } }

export class FakeTranscription {
  failure: string | null = null
  text = TRANSCRIPT
  private streams = 0
  private readonly heard = new Map<string, number>()

  handle(method: string, params: Record<string, unknown>, notify: Notify): Outcome | null {
    const streamId = params.streamId as string
    switch (method) {
      case 'transcription/stream/start': {
        const id = `stream_${(this.streams += 1)}`
        this.heard.set(id, 0)
        return { result: { streamId: id } }
      }
      case 'transcription/stream/append': {
        const heard = (this.heard.get(streamId) ?? 0) + (params.data as string).length
        this.heard.set(streamId, heard)
        const words = Math.floor(heard / BASE64_CHARS_PER_WORD)
        if (words > 0) notify('transcription/stream/updated', { streamId, text: WORDS.slice(0, words).join(' ') })
        return {}
      }
      case 'transcription/stream/cancel':
        this.heard.delete(streamId)
        return { result: {} }
      case 'transcription/stream/finish':
      case 'transcription/create':
        this.heard.delete(streamId)
        return this.failure
          ? { error: { code: -32109, message: 'Transcription failed.', data: { code: this.failure } } }
          : { result: { text: this.text } }
      default:
        return null
    }
  }
}
