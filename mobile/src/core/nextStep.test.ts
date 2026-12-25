import { answerWrapUp } from '@dotcraft/sdk/wrap-up'
import { describe, expect, it } from 'vitest'
import { emptyHistory, type ChatHistory, type HistoryItem, type HistoryTurn } from './history'
import type { NextStep } from './nextStep'
import { buildTranscript } from './transcript'
import type { TranscriptEntry, TranscriptOptions } from './transcriptTypes'

const ASK = { recap: 'Fixed the parser.', ask: 'Commit the fix?', actions: [{ label: 'Commit' }, { label: 'Not yet' }] }

let next = 0

function item(turnId: string, type: string, payload: Record<string, unknown>): HistoryItem {
  next += 1
  return { id: `i${next}`, turnId, type, status: 'completed', payload, createdAt: '2026-12-25T08:00:00Z', completedAt: null, partial: false }
}

function wrapUp(turnId: string, callId: string, args: Record<string, unknown>): HistoryItem {
  return item(turnId, 'dynamicToolCall', { toolName: 'WrapUp', namespace: 'desktop_conversation', callId, arguments: args, ...answerWrapUp(args).result })
}

const said = (turnId: string) => item(turnId, 'userMessage', { text: 'Fix it' })
const reply = (turnId: string) => item(turnId, 'agentMessage', { text: 'Done.', phase: 'final' })
const turn = (id: string, status = 'completed'): HistoryTurn => ({ id, status, error: null, startedAt: '2026-12-25T08:00:00Z', completedAt: '2026-12-25T08:01:00Z' })

function history(items: HistoryItem[], turns: HistoryTurn[] = [turn('t1')]): ChatHistory {
  return { ...emptyHistory(), items, turns }
}

function everything(entries: TranscriptEntry[]): TranscriptEntry[] {
  return entries.flatMap((entry) => (entry.kind === 'activity' ? [entry, ...everything(entry.children)] : [entry]))
}

function box(chat: ChatHistory, options: TranscriptOptions = {}): NextStep | null {
  const entries = everything(buildTranscript(chat, null, options))
  expect(entries.some((entry) => entry.kind === 'tool' || entry.kind === 'toolGroup')).toBe(false)
  const steps = entries.flatMap((entry) => entry.kind === 'nextStep' ? [entry.step] : entry.kind === 'assistant' && entry.nextStep ? [entry.nextStep] : [])
  expect(steps.length).toBeLessThan(2)
  return steps[0] ?? null
}

describe('next-step box', () => {
  it('joins the final reply, or ends a turn that has none', () => {
    const answered = buildTranscript(history([said('t1'), wrapUp('t1', 'c1', ASK), reply('t1')]))
    expect(answered.at(-1)).toMatchObject({ kind: 'assistant', copy: true, nextStep: { callId: 'c1', recap: ASK.recap, ask: ASK.ask, actions: ['Commit', 'Not yet'], blocked: false } })
    const silent = buildTranscript(history([said('t1'), wrapUp('t1', 'c1', ASK)]))
    expect(silent.at(-1)).toMatchObject({ kind: 'nextStep', step: { callId: 'c1' } })
  })

  it('takes the last successful call of the turn', () => {
    expect(box(history([said('t1'), wrapUp('t1', 'c1', { ...ASK, ask: 'Push it?' }), wrapUp('t1', 'c2', ASK), wrapUp('t1', 'c3', { ask: 'No recap' }), reply('t1')]))?.callId).toBe('c2')
    expect(box(history([said('t1'), wrapUp('t1', 'c1', ASK), wrapUp('t1', 'c2', { recap: 'Nothing left.' }), reply('t1')]))).toBeNull()
  })

  it('shows only for the latest turn, once it completed', () => {
    const first = [said('t1'), wrapUp('t1', 'c1', ASK), reply('t1')]
    expect(box(history([...first, said('t2')], [turn('t1'), turn('t2', 'inProgress')]))).toBeNull()
    for (const status of ['inProgress', 'cancelled', 'failed']) expect(box(history(first, [turn('t1', status)]))).toBeNull()
    expect(box({ ...history(first), echoes: [{ clientId: 'e1', text: 'Commit', added: false }] })).toBeNull()
  })

  it('stays under the reply while background work runs', () => {
    expect(box(history([said('t1'), wrapUp('t1', 'c1', ASK), reply('t1')]), { hasBackgroundWork: true })?.callId).toBe('c1')
  })

  it('hides a closed box but never a blocked one', () => {
    const chat = (blocked: boolean) => history([said('t1'), wrapUp('t1', 'c1', { ...ASK, blocked }), reply('t1')])
    expect(box(chat(false), { closedNextStep: 'c1' })).toBeNull()
    expect(box(chat(false), { closedNextStep: 'c0' })).not.toBeNull()
    expect(box(chat(true), { closedNextStep: 'c1' })?.blocked).toBe(true)
  })
})
