import { useComposerDraftStore, type ThreadComposerDraftInput } from '../stores/composerDraftStore'
import type { ComposerDraftSegment } from '../types/composerDraft'
import { dictationRemainder, dictationSpacing } from '../components/conversation/richInputDictation'

export interface ComposerVoiceTarget {
  capture(): ThreadComposerDraftInput
  apply(draft: ThreadComposerDraftInput): void
  submit(draft: ThreadComposerDraftInput): Promise<void>
  live?: ComposerVoiceLive
}

export interface ComposerVoiceLive {
  begin(start: { visible: boolean; reveal: () => void }): void
  setVisible(visible: boolean): void
  hasContent(): boolean
  update(text: string): void
  /** Returns false when nothing was live. */
  finish(text: string): boolean
  cancel(): void
  release(): void
}

const mountedTargets = new Map<string, ComposerVoiceTarget>()
const retainedSubmitters = new Map<string, { threadId: string; submit: ComposerVoiceTarget['submit'] }>()
const detachedDrafts = new Map<string, ThreadComposerDraftInput>()
const pendingDrafts = new Map<string, ThreadComposerDraftInput>()
interface LiveSession {
  sessionId: string
  live: ComposerVoiceLive
  transcript: string
  ended: () => void
}

export interface ComposerVoiceLiveStart {
  alwaysShow: boolean
  reveal: () => void
  ended: () => void
}

const liveSessions = new Map<string, LiveSession>()
/** Live text a Composer kept when it went away. Completion adds only the rest. */
const releasedSessions = new Map<string, { sessionId: string; transcript: string }>()

export function registerComposerVoiceTarget(threadId: string, target: ComposerVoiceTarget): () => void {
  if (!threadId) return () => {}
  mountedTargets.set(threadId, target)
  detachedDrafts.delete(threadId)
  const pending = pendingDrafts.get(threadId)
  if (pending) {
    pendingDrafts.delete(threadId)
    target.apply(pending)
  }
  return () => {
    if (mountedTargets.get(threadId) !== target) return
    mountedTargets.delete(threadId)
    detachedDrafts.set(threadId, target.capture())
    const session = liveSessions.get(threadId)
    if (!session || session.live !== target.live) return
    // A Composer re-registers in the same commit when its callbacks change. One that
    // stays away keeps the live text in its draft, and completion adds only the rest.
    queueMicrotask(() => {
      if (liveSessions.get(threadId) !== session || mountedTargets.get(threadId)?.live === session.live) return
      liveSessions.delete(threadId)
      session.live.release()
      session.ended()
      releasedSessions.set(threadId, { sessionId: session.sessionId, transcript: session.transcript })
    })
  }
}

export function isAvailableComposerVoiceOrigin(threadId: string): boolean {
  return mountedTargets.has(threadId) || detachedDrafts.has(threadId)
}

export function captureComposerVoiceSubmitter(threadId: string): ComposerVoiceTarget['submit'] | null {
  return mountedTargets.get(threadId)?.submit ?? null
}

export function retainComposerVoiceSubmitter(
  sessionId: string,
  threadId: string,
  submit: ComposerVoiceTarget['submit']
): void {
  retainedSubmitters.set(sessionId, { threadId, submit })
}

export function releaseComposerVoiceSubmitter(sessionId: string): void {
  retainedSubmitters.delete(sessionId)
}

export function releaseComposerVoiceSubmittersForOrigin(threadId: string): void {
  for (const [sessionId, retained] of retainedSubmitters) {
    if (retained.threadId === threadId) retainedSubmitters.delete(sessionId)
  }
}

/** Returns whether the transcript starts shown, or null when the origin has no live editor. */
export function beginComposerVoiceLive(threadId: string, sessionId: string, start: ComposerVoiceLiveStart): boolean | null {
  cancelComposerVoiceLive(threadId)
  releasedSessions.delete(threadId)
  const live = mountedTargets.get(threadId)?.live
  if (!live) return null
  const visible = start.alwaysShow || live.hasContent()
  liveSessions.set(threadId, { sessionId, live, transcript: '', ended: start.ended })
  live.begin({ visible, reveal: start.reveal })
  return visible
}

export function setComposerVoiceLiveVisible(threadId: string, sessionId: string, visible: boolean): void {
  const session = liveSessions.get(threadId)
  if (session?.sessionId === sessionId) session.live.setVisible(visible)
}

export function updateComposerVoiceLive(threadId: string, sessionId: string, text: string): void {
  const session = liveSessions.get(threadId)
  if (session?.sessionId !== sessionId) return
  session.transcript = text
  session.live.update(text)
}

export function cancelComposerVoiceLive(threadId: string, sessionId?: string): void {
  const session = liveSessions.get(threadId)
  if (!session || (sessionId && session.sessionId !== sessionId)) return
  liveSessions.delete(threadId)
  session.live.cancel()
  session.ended()
}

export function forgetComposerVoiceOrigin(threadId: string): void {
  cancelComposerVoiceLive(threadId)
  releasedSessions.delete(threadId)
  releaseComposerVoiceSubmittersForOrigin(threadId)
  detachedDrafts.delete(threadId)
  pendingDrafts.delete(threadId)
}

export async function appendVoiceTranscript(
  threadId: string,
  transcript: string,
  send: boolean,
  sessionId?: string
): Promise<boolean> {
  let trimmed = transcript.trim()
  let continuation = false
  const target = mountedTargets.get(threadId)
  const released = releasedSessions.get(threadId)
  if (released && (!sessionId || released.sessionId === sessionId)) {
    releasedSessions.delete(threadId)
    trimmed = dictationRemainder(released.transcript, trimmed).trim()
    continuation = true
  }
  const session = liveSessions.get(threadId)
  if (session && (!sessionId || session.sessionId === sessionId)) {
    liveSessions.delete(threadId)
    if (target?.live === session.live && session.live.finish(trimmed)) {
      session.ended()
      if (!trimmed) return false
      const next = target.capture()
      useComposerDraftStore.getState().saveDraft(threadId, next)
      if (send) await target.submit(next)
      return true
    }
    session.live.cancel()
    session.ended()
  }
  if (!trimmed && !(continuation && send)) return false
  const stored = useComposerDraftStore.getState().getDraft(threadId)
  const current = target?.capture() ?? (stored ? {
    text: stored.text,
    segments: [...stored.segments],
    images: [...stored.images],
    files: [...stored.files]
  } : detachedDrafts.get(threadId) ?? emptyDraft())
  const next = appendTranscriptToDraft(current, trimmed, continuation)
  useComposerDraftStore.getState().saveDraft(threadId, next)
  const submit = send
    ? target?.submit ?? (sessionId ? retainedSubmitters.get(sessionId)?.submit : undefined)
    : undefined
  if (target) target.apply(next)
  else if (!submit) pendingDrafts.set(threadId, next)
  await submit?.(next)
  return true
}

export function appendTranscriptToDraft(
  draft: ThreadComposerDraftInput,
  transcript: string,
  continuation = false
): ThreadComposerDraftInput {
  const trimmed = transcript.trim()
  if (!trimmed) return cloneDraft(draft)
  if (!draft.text.trim()) {
    return { ...cloneDraft(draft), text: trimmed, segments: [{ type: 'text', value: trimmed }] }
  }
  const separator = continuation
    ? dictationSpacing(draft.text, trimmed, '').leading
    : draft.text.length > 0 && !/\s$/.test(draft.text) ? ' ' : ''
  const suffix = `${separator}${trimmed}`
  const segments = appendTextSegment(draft.segments, suffix, draft.text)
  return {
    text: `${draft.text}${suffix}`,
    segments,
    images: [...draft.images],
    files: [...draft.files]
  }
}

function appendTextSegment(
  source: ComposerDraftSegment[],
  suffix: string,
  fallbackText: string
): ComposerDraftSegment[] {
  const segments = source.length > 0
    ? source.map((segment) => ({ ...segment }))
    : fallbackText
      ? [{ type: 'text' as const, value: fallbackText }]
      : []
  const last = segments.at(-1)
  if (last?.type === 'text') last.value += suffix
  else segments.push({ type: 'text', value: suffix })
  return segments
}

function cloneDraft(draft: ThreadComposerDraftInput): ThreadComposerDraftInput {
  return {
    text: draft.text,
    segments: draft.segments.map((segment) => ({ ...segment })),
    images: [...draft.images],
    files: [...draft.files]
  }
}

function emptyDraft(): ThreadComposerDraftInput {
  return { text: '', segments: [], images: [], files: [] }
}
