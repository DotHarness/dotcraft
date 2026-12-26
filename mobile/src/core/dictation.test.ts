import { afterEach, describe, expect, it } from 'vitest'
import type { FakeComputer } from '../demo/fakeComputer'
import { createStudio } from '../demo/seed'
import { createHarness, waitFor, type Harness } from '../test/harness'
import { Dictation, MAX_RECORDING_BYTES, type Microphone } from './dictation'
import { EMPTY_DRAFT, insertSpeech } from './draft'
import { chosenTranscriber } from './transcribers'

const RATE = 16_000
const CHATGPT = { id: 'studio', name: 'ChatGPT', chatGpt: true }
const API_KEY = { id: 'local', name: 'Local runtime', chatGpt: false }

function audio(bytes: number, sample = 4_000): Uint8Array {
  return new Uint8Array(new Int16Array(bytes / 2).fill(sample).buffer)
}

class TestMicrophone implements Microphone {
  access: 'granted' | 'denied' | 'blocked' = 'granted'
  recording = false
  last: Uint8Array | null = null
  stops = 0
  hear: (pcm: Uint8Array) => void = () => undefined

  async requestAccess() {
    return this.access
  }

  async record(onAudio: (pcm: Uint8Array, sampleRate: number) => void) {
    this.recording = true
    this.hear = (pcm) => onAudio(pcm, RATE)
    return {
      stop: async () => {
        if (this.last) onAudio(this.last, RATE)
        this.recording = false
        this.stops += 1
      },
    }
  }
}

const harnesses: Harness[] = []

afterEach(() => {
  for (const harness of harnesses.splice(0)) harness.session.dispose()
})

interface Bench {
  dictation: Dictation
  microphone: TestMicrophone
  studio: FakeComputer
  harness: Harness
  projectId: string
  phase(): string
  sent(method: string): Record<string, unknown>[]
}

async function bench(): Promise<Bench> {
  const studio = createStudio(new Date())
  const harness = createHarness([studio])
  harnesses.push(harness)
  await harness.session.boot()
  const projectId = studio.projects.find((project) => project.name === 'dotcraft')!.id
  await waitFor(() => (harness.computerState().models[projectId]?.transcribers.length ?? 0) > 0)
  const microphone = new TestMicrophone()
  const dictation = new Dictation(microphone, () => harness.link().wire(projectId))
  return {
    dictation,
    microphone,
    studio,
    harness,
    projectId,
    phase: () => dictation.getState().phase,
    sent: (method) => studio.calls.filter((call) => call.method === method).map((call) => call.params),
  }
}

function bytesOf(data: unknown): number {
  return atob(data as string).length
}

describe('dictation', () => {
  it('streams everything heard, shows live text, and ends with the final text', async () => {
    const { dictation, microphone, studio, sent } = await bench()
    await dictation.start(CHATGPT, 'en', 3)
    for (let index = 0; index < 5; index += 1) microphone.hear(audio(RATE))
    await waitFor(() => dictation.getState().text !== '')
    const live = dictation.getState().text
    microphone.last = audio(3_200)
    await dictation.finish(true)
    expect(dictation.getState()).toMatchObject({ phase: 'done', at: 3, send: true })
    expect(studio.transcription.text).toBe(dictation.getState().text)
    expect(studio.transcription.text.startsWith(live)).toBe(true)
    expect(sent('transcription/stream/start')).toEqual([{ providerId: 'studio', accountId: 'demo-account', language: 'en', sampleRate: RATE }])
    expect(sent('transcription/stream/append').reduce((total, { data }) => total + bytesOf(data), 0)).toBe(5 * RATE + 3_200)
    expect(sent('transcription/create')).toEqual([])
  })

  it('sends the whole recording once the computer is back after the connection drops', async () => {
    const { dictation, microphone, studio, harness, projectId, phase, sent } = await bench()
    await dictation.start(CHATGPT, 'en', 0)
    microphone.hear(audio(RATE))
    await waitFor(() => sent('transcription/stream/append').length > 0)
    studio.dropConnections()
    microphone.hear(audio(RATE))
    await dictation.finish()
    expect(dictation.getState()).toMatchObject({ phase: 'failed', error: 'network' })
    await waitFor(() => {
      harness.timers.runAll()
      return harness.computerState().phases[projectId] === 'ready'
    })
    dictation.reconnected()
    await waitFor(() => phase() === 'done')
    const [request] = sent('transcription/create')
    expect(request).toMatchObject({ providerId: 'studio', accountId: 'demo-account', language: 'en', mimeType: 'audio/wav' })
    expect(bytesOf(request.data)).toBe(44 + 2 * RATE)
  })

  it('opens the stream on reconnecting when the computer was away as recording began', async () => {
    const { dictation, microphone, studio, harness, projectId, sent } = await bench()
    studio.dropConnections()
    await waitFor(() => harness.computerState().phases[projectId] !== 'ready')
    await dictation.start(CHATGPT, 'en', 0)
    microphone.hear(audio(RATE))
    await waitFor(() => {
      harness.timers.runAll()
      return harness.computerState().phases[projectId] === 'ready'
    })
    dictation.reconnected()
    microphone.hear(audio(RATE))
    await dictation.finish()
    expect(dictation.getState().phase).toBe('done')
    expect(sent('transcription/stream/append').reduce((total, { data }) => total + bytesOf(data), 0)).toBe(2 * RATE)
  })

  it.each([
    { code: 'authRequired', transcriber: CHATGPT, error: 'signIn' },
    { code: 'authRequired', transcriber: API_KEY, error: 'apiKey' },
    { code: 'usageLimit', transcriber: CHATGPT, error: 'usageLimit' },
  ])('waits for Retry after $code from $transcriber.name', async ({ code, transcriber, error }) => {
    const { dictation, microphone, studio, sent } = await bench()
    studio.transcription.failure = code
    await dictation.start(transcriber, 'en', 0)
    microphone.hear(audio(RATE))
    await dictation.finish()
    expect(dictation.getState()).toMatchObject({ phase: 'failed', error })
    dictation.reconnected()
    expect(sent('transcription/create')).toEqual([])
    studio.transcription.failure = null
    await dictation.retry()
    expect(dictation.getState().phase).toBe('done')
  })

  it('does not upload a silent recording when its stream fails', async () => {
    const { dictation, microphone, studio, sent } = await bench()
    studio.transcription.failure = 'transcriptionFailed'
    await dictation.start(CHATGPT, 'en', 0)
    microphone.hear(audio(RATE, 0))
    await dictation.finish()
    expect(dictation.getState()).toMatchObject({ phase: 'done', text: '' })
    expect(sent('transcription/create')).toEqual([])
  })

  it('uploads nothing when the recording is cancelled while the stream starts', async () => {
    const { dictation, microphone, sent } = await bench()
    await dictation.start(API_KEY, 'en', 0)
    microphone.hear(audio(RATE))
    dictation.cancel()
    await waitFor(() => sent('transcription/stream/cancel').length > 0)
    expect(sent('transcription/stream/append')).toEqual([])
  })

  it('uploads nothing when a retry is cancelled before the recording is sent', async () => {
    const { dictation, microphone, studio, phase, sent } = await bench()
    studio.transcription.failure = 'usageLimit'
    await dictation.start(CHATGPT, 'en', 0)
    microphone.hear(audio(RATE))
    await dictation.finish()
    expect(phase()).toBe('failed')
    const retrying = dictation.retry()
    dictation.cancel()
    await retrying
    expect(sent('transcription/create')).toEqual([])
  })

  it('stops the microphone once and the stream on cancel, and ignores a late result', async () => {
    const { dictation, microphone, phase, sent } = await bench()
    await dictation.start(CHATGPT, 'en', 0)
    microphone.hear(audio(RATE))
    const finishing = dictation.finish()
    dictation.cancel()
    await finishing
    await waitFor(() => sent('transcription/stream/cancel').length > 0)
    expect(microphone.stops).toBe(1)
    expect(phase()).toBe('idle')
  })

  it('ends at the size a whole recording may have', async () => {
    const { dictation, microphone, phase } = await bench()
    await dictation.start(CHATGPT, 'en', 0)
    microphone.hear(audio(MAX_RECORDING_BYTES))
    await waitFor(() => phase() === 'done')
    expect(microphone.recording).toBe(false)
  })

  it('does not record without the microphone permission', async () => {
    const { dictation, microphone } = await bench()
    microphone.access = 'denied'
    await dictation.start(CHATGPT, 'en', 0)
    expect(dictation.getState()).toMatchObject({ phase: 'idle', error: null })
    microphone.access = 'blocked'
    await dictation.start(CHATGPT, 'en', 0)
    expect(dictation.getState()).toMatchObject({ phase: 'idle', error: 'blocked' })
    expect(microphone.recording).toBe(false)
  })
})

describe('choosing a transcriber', () => {
  it('uses an API key only after the user picks it, and never replaces an unavailable choice', () => {
    expect(chosenTranscriber([API_KEY, CHATGPT], undefined)).toBe(CHATGPT)
    expect(chosenTranscriber([API_KEY], undefined)).toBeNull()
    expect(chosenTranscriber([API_KEY, CHATGPT], 'local')).toBe(API_KEY)
    expect(chosenTranscriber([CHATGPT], 'local')).toBeNull()
  })

  it('keeps the choice for the computer across restarts', async () => {
    const { harness } = await bench()
    harness.link().chooseTranscriber('local')
    harness.session.dispose()
    const restarted = createHarness([createStudio(new Date())], { storage: harness.storage })
    harnesses.push(restarted)
    await restarted.session.boot()
    expect(restarted.computerState().computer.transcriberId).toBe('local')
  })
})

describe('inserting speech', () => {
  it.each([
    ['', 0, 'Hello', 'Hello'],
    ['Please', 6, 'check it', 'Please check it'],
    ['Please now', 6, 'check', 'Please check now'],
    ['Please, now', 6, 'check', 'Please check, now'],
    ['请', 1, '看一下', '请看一下'],
    ['运行', 2, 'npm test', '运行 npm test'],
  ])('puts speech into "%s" at %i', (text, at, speech, expected) => {
    expect(insertSpeech({ ...EMPTY_DRAFT, text }, at, speech).draft.text).toBe(expected)
  })

  it('keeps skill references whole and in place', () => {
    const draft = { ...EMPTY_DRAFT, text: 'use $browser now', references: [{ kind: 'skill' as const, name: 'browser', start: 4 }] }
    expect(insertSpeech(draft, 0, 'Please').draft).toMatchObject({ text: 'Please use $browser now', references: [{ start: 11 }] })
    expect(insertSpeech(draft, 7, 'right').draft).toMatchObject({ text: 'use $browser right now', references: [{ start: 4 }] })
  })
})
