import { randomUUID } from 'crypto'
import { existsSync } from 'fs'
import { mkdir, rm } from 'fs/promises'
import { join } from 'path'

import {
  VOICE_MAX_DURATION_MS,
  VOICE_MIN_DURATION_MS,
  VOICE_SESSION_CAPACITY,
  isVoiceIntent,
  type VoiceChatGptState,
  type VoiceErrorCode,
  type VoiceRuntimeSnapshot,
  type VoiceSessionEvent,
  type VoiceSessionState,
  type VoiceStreamEnd,
  type VoiceTranscriptionInput
} from '../../shared/voice'
import {
  VoiceWorkerError,
  type VoiceTranscriber
} from './VoiceWorkerClient'
import type { VoiceStream } from './VoiceStreamSession'
import { writeMonoPcm16Wav } from './wav'

export interface VoiceSessionContext {
  ownerId: number
  signal: AbortSignal
  chatGpt?: VoiceChatGptRoute
}

interface SessionRecord extends VoiceSessionState {
  source: { wavPath: string } | { stream: VoiceStream; recording?: VoiceStreamEnd; remainingBytes: number }
  discarded: boolean
  context?: VoiceSessionContext
}

type SnapshotListener = (snapshot: VoiceRuntimeSnapshot) => void
type SessionListener = (event: VoiceSessionEvent, ownerId?: number) => void

export interface VoiceRuntimeServiceOptions {
  voiceRoot: string
  modelManager: VoiceModelController
  localTranscriber: VoiceTranscriber
  chatGpt?: VoiceChatGptRoute
  writeWav?: (path: string, pcm16: Uint8Array) => Promise<void>
}

export interface VoiceChatGptRoute {
  transcriber: VoiceTranscriber
  isSignedIn(): Promise<boolean>
  isEnabled(): boolean
}

export interface VoiceModelController {
  getState(): VoiceRuntimeSnapshot['model']
  subscribe(listener: (state: VoiceRuntimeSnapshot['model']) => void): () => void
  initialize(): Promise<void>
  install(): Promise<void>
  cancelInstall(): Promise<void>
  remove(): Promise<void>
  repair(): Promise<void>
}

export class VoiceRuntimeError extends Error {
  constructor(readonly code: VoiceErrorCode) {
    super(code)
    this.name = 'VoiceRuntimeError'
  }
}

export class VoiceRuntimeService {
  private readonly sessions = new Map<string, SessionRecord>()
  private readonly queue: string[] = []
  private readonly snapshotListeners = new Set<SnapshotListener>()
  private readonly sessionListeners = new Set<SessionListener>()
  private readonly pendingAdmissions = new Set<Promise<void>>()
  private readonly tempRoot: string
  private running: { sessionId: string; transcriber: VoiceTranscriber | null } | null = null
  private admissionGeneration = 0
  private localRouteBlocked = false
  private modelLifecycleGeneration = 0
  private shuttingDown = false
  private chatGptSignedIn = false
  private chatGptRefreshGeneration = 0
  private publishedChatGpt: VoiceChatGptState | null = null

  constructor(private readonly options: VoiceRuntimeServiceOptions) {
    this.tempRoot = join(options.voiceRoot, 'temp')
    options.modelManager.subscribe(() => this.emitSnapshot())
  }

  async initialize(): Promise<void> {
    void this.refreshChatGptAvailability()
    await rm(this.tempRoot, { recursive: true, force: true })
    await mkdir(this.tempRoot, { recursive: true })
    await this.options.modelManager.initialize()
  }

  getSnapshot(ownerId?: number): VoiceRuntimeSnapshot {
    return {
      model: this.options.modelManager.getState(),
      chatGpt: this.chatGptState(),
      sessions: [...this.sessions.values()]
        .filter((session) => ownerId === undefined || session.context?.ownerId === ownerId)
        .map(toPublicSession),
      capacity: VOICE_SESSION_CAPACITY
    }
  }

  async refreshChatGptAvailability(): Promise<void> {
    const generation = ++this.chatGptRefreshGeneration
    const signedIn = await this.options.chatGpt?.isSignedIn().catch(() => false) ?? false
    if (generation !== this.chatGptRefreshGeneration) return
    this.chatGptSignedIn = signedIn
    const state = this.chatGptState()
    if (state.signedIn !== this.publishedChatGpt?.signedIn || state.enabled !== this.publishedChatGpt?.enabled) {
      this.emitSnapshot()
    }
  }

  onSnapshot(listener: SnapshotListener): () => void {
    this.snapshotListeners.add(listener)
    return () => this.snapshotListeners.delete(listener)
  }

  onSessionEvent(listener: SessionListener): () => void {
    this.sessionListeners.add(listener)
    return () => this.sessionListeners.delete(listener)
  }

  async installModel(): Promise<void> {
    const lifecycleGeneration = ++this.modelLifecycleGeneration
    await this.options.modelManager.install()
    if (
      lifecycleGeneration === this.modelLifecycleGeneration
      && this.options.modelManager.getState().phase === 'installed'
    ) this.localRouteBlocked = false
  }

  async cancelModelInstall(): Promise<void> {
    await this.options.modelManager.cancelInstall()
  }

  async removeModel(): Promise<void> {
    this.modelLifecycleGeneration += 1
    await this.invalidatePendingAdmissions()
    await this.discardAllSessions()
    await this.options.localTranscriber.shutdown()
    await this.options.modelManager.remove()
  }

  async repairModel(): Promise<void> {
    const lifecycleGeneration = ++this.modelLifecycleGeneration
    await this.invalidatePendingAdmissions()
    await this.discardAllSessions()
    await this.options.localTranscriber.shutdown()
    await this.options.modelManager.repair()
    if (
      lifecycleGeneration === this.modelLifecycleGeneration
      && this.options.modelManager.getState().phase === 'installed'
    ) this.localRouteBlocked = false
  }

  beginStream(
    threadId: string,
    sampleRate: number,
    context: VoiceSessionContext,
    create: (id: string, onStop: () => void, onTranscript: (text: string) => void) => VoiceStream
  ): string | null {
    context.signal.throwIfAborted()
    if (typeof threadId !== 'string' || !threadId.trim() || threadId.length > 256 ||
      !Number.isInteger(sampleRate) || sampleRate < 8_000 || sampleRate > 192_000) {
      throw new VoiceRuntimeError('invalid-audio')
    }
    if (this.sessions.size + this.pendingAdmissions.size >= VOICE_SESSION_CAPACITY) {
      throw new VoiceRuntimeError('queue-full')
    }
    if (this.shuttingDown || this.running || this.queue.length || this.pendingAdmissions.size || this.isStreaming()) {
      return null
    }
    const sessionId = randomUUID()
    const stream = create(sessionId, () => {
      const current = this.sessions.get(sessionId)
      if (current?.phase === 'recording') {
        this.emitSession({ ...toPublicSession(current), type: 'stop-requested' }, context.ownerId)
      }
    }, (transcript) => {
      const current = this.sessions.get(sessionId)
      if (current && !current.discarded && current.phase !== 'retryable') {
        this.emitSession({ ...toPublicSession(current), type: 'transcript', transcript }, context.ownerId)
      }
    })
    this.sessions.set(sessionId, {
      sessionId, threadId: threadId.trim(), intent: 'insert', phase: 'recording', durationMs: 0,
      source: { stream, remainingBytes: 2 * sampleRate * VOICE_MAX_DURATION_MS / 1000 },
      discarded: false, context
    })
    this.emitSnapshot()
    return sessionId
  }

  appendStream(sessionId: string, pcm: ArrayBuffer, ownerId: number): void {
    const session = this.sessions.get(sessionId)
    if (session?.context?.ownerId !== ownerId || session.phase !== 'recording' || !('stream' in session.source)) return
    if (!(pcm instanceof ArrayBuffer) || !pcm.byteLength || pcm.byteLength % 2) return
    const source = session.source
    const frame = pcm.byteLength > source.remainingBytes ? pcm.slice(0, source.remainingBytes) : pcm
    if (frame.byteLength === 0) return
    source.remainingBytes -= frame.byteLength
    source.stream.append(frame)
  }

  finishStream(input: VoiceStreamEnd, ownerId: number): void {
    const session = this.sessions.get(input.sessionId)
    if (session?.context?.ownerId !== ownerId || session.phase !== 'recording' || !('stream' in session.source) ||
      !isVoiceIntent(input.intent) || !Number.isFinite(input.durationMs) ||
      input.durationMs < VOICE_MIN_DURATION_MS || input.durationMs > VOICE_MAX_DURATION_MS ||
      !(input.webm instanceof ArrayBuffer) || !input.webm.byteLength || input.webm.byteLength > 10_000_000) {
      throw new VoiceRuntimeError('invalid-audio')
    }
    session.source.recording = input
    session.intent = input.intent
    session.durationMs = input.durationMs
    session.phase = 'queued'
    this.queue.unshift(session.sessionId)
    void this.drainQueue()
  }

  private isStreaming(): boolean {
    return [...this.sessions.values()].some((session) => session.phase === 'recording')
  }

  async submitTranscription(input: VoiceTranscriptionInput, context?: VoiceSessionContext): Promise<{ sessionId: string }> {
    this.validateInput(input)
    context?.signal.throwIfAborted()
    if (!context?.chatGpt && !this.isChatGptAvailable()) {
      const modelState = this.options.modelManager.getState()
      if (modelState.phase !== 'installed') {
        throw new VoiceRuntimeError(modelState.phase === 'damaged' ? 'model-damaged' : 'model-missing')
      }
      if (this.localRouteBlocked) throw new VoiceRuntimeError('model-missing')
    }
    if (this.sessions.size + this.pendingAdmissions.size >= VOICE_SESSION_CAPACITY) {
      throw new VoiceRuntimeError('queue-full')
    }

    const sessionId = randomUUID()
    const wavPath = join(this.tempRoot, `${sessionId}.wav`)
    const admissionGeneration = this.admissionGeneration
    let completeAdmission!: () => void
    const admission = new Promise<void>((resolve) => { completeAdmission = resolve })
    this.pendingAdmissions.add(admission)
    try {
      await mkdir(this.tempRoot, { recursive: true })
      await (this.options.writeWav ?? writeMonoPcm16Wav)(wavPath, new Uint8Array(input.pcm16))
      if (admissionGeneration !== this.admissionGeneration) throw new VoiceRuntimeError('model-missing')
      context?.signal.throwIfAborted()
      const session: SessionRecord = {
        sessionId,
        threadId: input.threadId.trim(),
        intent: input.intent,
        phase: 'queued',
        durationMs: Math.round(input.durationMs),
        source: { wavPath },
        discarded: false,
        context
      }
      this.sessions.set(sessionId, session)
      this.queue.push(sessionId)
      this.emitSession({ ...toPublicSession(session), type: 'changed' }, session.context?.ownerId)
      this.emitSnapshot()
      void this.drainQueue()
      return { sessionId }
    } catch (error) {
      await rm(wavPath, { force: true }).catch(() => {})
      throw error
    } finally {
      this.pendingAdmissions.delete(admission)
      completeAdmission()
    }
  }

  async retryTranscription(sessionId: string, ownerId?: number): Promise<void> {
    const session = this.sessions.get(sessionId)
    if (!session || (ownerId !== undefined && session.context?.ownerId !== ownerId) ||
      session.phase !== 'retryable' || ('wavPath' in session.source && !existsSync(session.source.wavPath))) {
      throw new VoiceRuntimeError('invalid-audio')
    }
    session.phase = 'queued'
    delete session.errorCode
    if (!this.queue.includes(sessionId)) this.queue.push(sessionId)
    this.emitSession({ ...toPublicSession(session), type: 'changed' }, session.context?.ownerId)
    this.emitSnapshot()
    void this.drainQueue()
  }

  async discardSession(sessionId: string, ownerId?: number): Promise<void> {
    const session = this.sessions.get(sessionId)
    if (!session) return
    if (ownerId !== undefined && session.context?.ownerId !== ownerId) throw new VoiceRuntimeError('invalid-audio')
    session.discarded = true
    this.removeFromQueue(sessionId)
    if ('stream' in session.source) session.source.stream.cancel()
    if (this.running?.sessionId === sessionId) await this.running.transcriber?.cancel(sessionId)
    this.sessions.delete(sessionId)
    if ('wavPath' in session.source) await rm(session.source.wavPath, { force: true })
    this.emitSession({ ...toPublicSession(session), type: 'discarded' }, session.context?.ownerId)
    this.emitSnapshot()
    if (session.phase === 'recording') void this.drainQueue()
  }

  async discardOwnerSessions(ownerId: number, scope: 'all' | 'streams' = 'all'): Promise<void> {
    await Promise.all([...this.sessions.values()]
      .filter((session) => session.context?.ownerId === ownerId && (scope === 'all' || 'stream' in session.source))
      .map((session) => this.discardSession(session.sessionId, ownerId)))
  }

  async shutdown(): Promise<void> {
    if (this.shuttingDown) return
    this.shuttingDown = true
    this.modelLifecycleGeneration += 1
    try {
      await this.invalidatePendingAdmissions()
      await this.discardAllSessions()
      await this.options.localTranscriber.shutdown()
      await this.options.chatGpt?.transcriber.shutdown()
      await rm(this.tempRoot, { recursive: true, force: true })
    } finally {
      this.shuttingDown = false
    }
  }

  private async drainQueue(): Promise<void> {
    if (this.running || this.shuttingDown || this.isStreaming()) return
    while (this.queue.length > 0 && !this.running && !this.shuttingDown) {
      const sessionId = this.queue.shift()!
      const session = this.sessions.get(sessionId)
      if (!session || session.discarded) continue
      this.running = { sessionId, transcriber: null }
      try {
        const source = session.source
        if ('wavPath' in source) {
          this.running.transcriber = await this.chooseTranscriber(session)
          if (session.discarded || this.shuttingDown) continue
          if (!this.running.transcriber) throw new VoiceRuntimeError('model-missing')
        }
        session.phase = 'transcribing'
        this.emitSession({ ...toPublicSession(session), type: 'changed' }, session.context?.ownerId)
        this.emitSnapshot()
        const result = 'stream' in source
          ? await source.stream.transcribe(source.recording!)
          : await this.running.transcriber!.transcribe(sessionId, source.wavPath)
        if (session.discarded || !this.sessions.has(sessionId)) continue
        this.sessions.delete(sessionId)
        this.emitSession({
          ...toPublicSession(session),
          type: 'completed',
          transcript: result.transcript.trim()
        }, session.context?.ownerId)
        if ('wavPath' in session.source) await rm(session.source.wavPath, { force: true })
      } catch (error) {
        if (session.discarded || !this.sessions.has(sessionId)) continue
        session.phase = 'retryable'
        session.errorCode = mapTranscriptionError(error)
        this.emitSession({ ...toPublicSession(session), type: 'changed' }, session.context?.ownerId)
      } finally {
        if (this.running?.sessionId === sessionId) this.running = null
        this.emitSnapshot()
      }
    }
  }

  private async chooseTranscriber(session: SessionRecord): Promise<VoiceTranscriber | null> {
    const chatGpt = session.context?.chatGpt ?? this.options.chatGpt
    if (chatGpt?.isEnabled() && await chatGpt.isSignedIn().catch(() => false)) return chatGpt.transcriber
    const localReady = this.options.modelManager.getState().phase === 'installed' && !this.localRouteBlocked
    return localReady ? this.options.localTranscriber : null
  }

  private isChatGptAvailable(): boolean {
    return this.chatGptSignedIn && this.options.chatGpt?.isEnabled() === true
  }

  private chatGptState(): VoiceChatGptState {
    return { signedIn: this.chatGptSignedIn, enabled: this.options.chatGpt?.isEnabled() === true }
  }

  private validateInput(input: VoiceTranscriptionInput): void {
    if (!input || typeof input !== 'object') throw new VoiceRuntimeError('invalid-audio')
    if (typeof input.threadId !== 'string' || input.threadId.trim().length === 0 || input.threadId.length > 256) {
      throw new VoiceRuntimeError('invalid-audio')
    }
    if (!isVoiceIntent(input.intent)) throw new VoiceRuntimeError('invalid-audio')
    if (!Number.isFinite(input.durationMs)
      || input.durationMs < VOICE_MIN_DURATION_MS
      || input.durationMs > VOICE_MAX_DURATION_MS) {
      throw new VoiceRuntimeError('invalid-audio')
    }
    if (!(input.pcm16 instanceof ArrayBuffer)
      || input.pcm16.byteLength === 0
      || input.pcm16.byteLength % 2 !== 0
      || input.pcm16.byteLength > 10_000_000) {
      throw new VoiceRuntimeError('invalid-audio')
    }
  }

  private async discardAllSessions(): Promise<void> {
    this.queue.length = 0
    for (const sessionId of [...this.sessions.keys()]) await this.discardSession(sessionId)
  }

  private async invalidatePendingAdmissions(): Promise<void> {
    this.localRouteBlocked = true
    this.admissionGeneration += 1
    await Promise.all([...this.pendingAdmissions])
  }

  private removeFromQueue(sessionId: string): void {
    let index = this.queue.indexOf(sessionId)
    while (index >= 0) {
      this.queue.splice(index, 1)
      index = this.queue.indexOf(sessionId)
    }
  }

  private emitSnapshot(): void {
    const snapshot = this.getSnapshot()
    this.publishedChatGpt = snapshot.chatGpt
    for (const listener of this.snapshotListeners) listener(snapshot)
  }

  private emitSession(event: VoiceSessionEvent, ownerId?: number): void {
    for (const listener of this.sessionListeners) listener(event, ownerId)
  }
}

function toPublicSession(session: SessionRecord): VoiceSessionState {
  return {
    sessionId: session.sessionId,
    threadId: session.threadId,
    intent: session.intent,
    phase: session.phase,
    durationMs: session.durationMs,
    errorCode: session.errorCode
  }
}

function mapTranscriptionError(error: unknown): VoiceErrorCode {
  if (error instanceof VoiceRuntimeError) return error.code
  if (error instanceof VoiceWorkerError) {
    if (error.code === 'worker-crashed') return 'worker-crashed'
    if (error.code === 'worker-unavailable') return 'worker-unavailable'
    if (error.code === 'invalid-audio') return 'invalid-audio'
    if (error.code === 'cancelled') return 'cancelled'
  }
  return 'transcription-failed'
}
