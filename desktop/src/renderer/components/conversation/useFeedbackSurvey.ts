import { useCallback, useEffect, useRef, useState } from 'react'
import { isOwnedThreadId } from '../../../shared/ownedThreads'
import { useConversationStore } from '../../stores/conversationStore'
import { useThreadStore } from '../../stores/threadStore'
import { isHiddenThread } from '../../../shared/hiddenThreads'
import { getSpawnedFromThreadId } from '../../utils/subAgentThreads'
import { turnNextStep } from '../../utils/threadToolDisplay'

const DAY_MS = 24 * 60 * 60 * 1000
const MIN_TURNS_SINCE_OPEN = 3
const MIN_MS_SINCE_OPEN = 5 * 60 * 1000
const SURVEY_PROBABILITY = 0.25
export const FEEDBACK_UNANSWERED_COOLDOWN_MS = 2 * DAY_MS
export const FEEDBACK_DISMISSED_COOLDOWN_MS = 14 * DAY_MS
export const FEEDBACK_POSITIVE_COOLDOWN_MS = 30 * DAY_MS

export type FeedbackRating = 'bad' | 'fine' | 'good'
export type FeedbackSurveyState = { phase: 'ask' } | { phase: 'thanks'; rating: FeedbackRating }

export interface FeedbackSurvey {
  state: FeedbackSurveyState | null
  markSeen: () => void
  rate: (rating: FeedbackRating) => void
  dismiss: () => void
}

export interface FeedbackSurveyOptions {
  random?: () => number
}

function isOrdinaryDesktopChat(threadId: string): boolean {
  const { activeThread, threadList } = useThreadStore.getState()
  const thread = activeThread?.id === threadId ? activeThread : threadList.find((entry) => entry.id === threadId)
  return thread != null
    && thread.originChannel?.toLowerCase() === 'dotcraft-desktop'
    && !isHiddenThread(thread)
    && !isOwnedThreadId(thread.id)
    && getSpawnedFromThreadId(thread) === null
}

export function useFeedbackSurvey(threadId: string | null, options?: FeedbackSurveyOptions): FeedbackSurvey {
  const turnStatus = useConversationStore((s) => s.turnStatus)
  const activeTurnId = useConversationStore((s) => s.activeTurnId)
  const latestTurn = useConversationStore((s) => s.turns.at(-1))
  const lastTurnStatus = latestTurn?.status
  const hasNextStep = latestTurn?.status === 'completed' && turnNextStep(latestTurn.items) !== null
  const hasBackgroundWork = useThreadStore((s) => threadId !== null && s.runtimeSnapshots.get(threadId)?.hasBackgroundWork === true)
  const [state, setState] = useState<FeedbackSurveyState | null>(null)
  const [startedTurns] = useState(() => new Set<string>())
  const [startedTurnCount, setStartedTurnCount] = useState(0)
  const openedAt = useRef(Date.now())
  const shownInThread = useRef(false)
  const evaluatedTurnCount = useRef(0)
  const cooldownUntilRef = useRef<number | null>(null)
  const seenRecorded = useRef(false)
  const phaseRef = useRef<FeedbackSurveyState['phase'] | null>(null)
  phaseRef.current = state?.phase ?? null
  const randomRef = useRef(options?.random)
  randomRef.current = options?.random

  useEffect(() => {
    if (threadId === null || activeTurnId === null || startedTurns.has(activeTurnId)) return
    startedTurns.add(activeTurnId)
    setStartedTurnCount(startedTurns.size)
  }, [activeTurnId, startedTurns, threadId])

  useEffect(() => {
    if (
      threadId === null
      || shownInThread.current
      || turnStatus !== 'idle'
      || lastTurnStatus !== 'completed'
      || hasNextStep
      || hasBackgroundWork
      || startedTurnCount < MIN_TURNS_SINCE_OPEN
      || startedTurnCount <= evaluatedTurnCount.current
      || Date.now() - openedAt.current < MIN_MS_SINCE_OPEN
      || !isOrdinaryDesktopChat(threadId)
    ) return undefined

    if (cooldownUntilRef.current !== null && Date.now() < cooldownUntilRef.current) {
      evaluatedTurnCount.current = startedTurnCount
      return undefined
    }

    let cancelled = false
    void window.api.settings.get().then((settings) => {
      if (cancelled || shownInThread.current || startedTurnCount <= evaluatedTurnCount.current) return
      evaluatedTurnCount.current = startedTurnCount
      const now = Date.now()
      const persistedUntil = settings.feedbackSurveyCooldownUntil
      if (typeof persistedUntil === 'number' && now < persistedUntil) {
        cooldownUntilRef.current = persistedUntil
        return
      }
      const draw = (randomRef.current ?? Math.random)()
      if (draw >= SURVEY_PROBABILITY) return
      shownInThread.current = true
      setState({ phase: 'ask' })
    }).catch(() => {})

    return () => {
      cancelled = true
    }
  }, [hasBackgroundWork, hasNextStep, lastTurnStatus, startedTurnCount, threadId, turnStatus])

  useEffect(() => {
    if (turnStatus !== 'idle') setState((current) => current?.phase === 'thanks' ? null : current)
  }, [turnStatus])

  const persistCooldown = useCallback((durationMs: number) => {
    const until = Date.now() + durationMs
    if (cooldownUntilRef.current !== null && until <= cooldownUntilRef.current) return
    cooldownUntilRef.current = until
    void window.api.settings.set({ feedbackSurveyCooldownUntil: until }).catch(() => {})
  }, [])

  const markSeen = useCallback(() => {
    if (seenRecorded.current || phaseRef.current !== 'ask') return
    seenRecorded.current = true
    persistCooldown(FEEDBACK_UNANSWERED_COOLDOWN_MS)
  }, [persistCooldown])

  const rate = useCallback((rating: FeedbackRating) => {
    seenRecorded.current = true
    persistCooldown(rating === 'good' ? FEEDBACK_POSITIVE_COOLDOWN_MS : FEEDBACK_DISMISSED_COOLDOWN_MS)
    setState({ phase: 'thanks', rating })
  }, [persistCooldown])

  const dismiss = useCallback(() => {
    if (phaseRef.current === 'ask') {
      seenRecorded.current = true
      persistCooldown(FEEDBACK_DISMISSED_COOLDOWN_MS)
    }
    setState(null)
  }, [persistCooldown])

  return {
    state: threadId !== null && turnStatus === 'idle' && lastTurnStatus === 'completed' && !hasNextStep && !hasBackgroundWork
      ? state
      : null,
    markSeen,
    rate,
    dismiss,
  }
}
