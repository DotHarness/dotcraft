import { readWrapUpCall, type WrapUpQuestion } from '@dotcraft/sdk/wrap-up'
import type { HistoryItem, HistoryTurn } from './history'
import { isWrapUp } from './timelineMarkers'
import type { TranscriptEntry } from './transcriptTypes'

export const NEXT_STEP_TRIGGER = 'nextStep'

export interface NextStep extends WrapUpQuestion {
  callId: string
  recap: string
}

export function nextStep(turn: HistoryTurn | undefined, items: readonly HistoryItem[], closed: string | null | undefined): NextStep | null {
  if (turn?.status !== 'completed') return null
  const call = items.findLast((item) => isWrapUp(item) && item.payload.success === true)
  if (!call) return null
  const { recap, question } = readWrapUpCall(call.payload.arguments, call.payload.structuredContent)
  const callId = String(call.payload.callId)
  return question && (question.blocked || callId !== closed) ? { callId, recap, ...question } : null
}

export function withNextStep(lines: TranscriptEntry[], step: NextStep | null): TranscriptEntry[] {
  if (!step) return lines
  const opened = lines.findLastIndex((entry) => entry.kind === 'user')
  const reply = lines.findLastIndex((entry, index) => index > opened && entry.kind === 'assistant' && entry.copy)
  if (reply < 0) return [...lines, { kind: 'nextStep', id: 'next-step', step }]
  return lines.map((entry, index) => (index === reply && entry.kind === 'assistant' ? { ...entry, nextStep: step } : entry))
}
