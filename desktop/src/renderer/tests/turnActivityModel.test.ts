import { describe, expect, it } from 'vitest'
import { formatPullRequestEvent } from '../../shared/pullRequestEvent'
import type { ConversationItem, ConversationTurn } from '../types/conversation'
import { getActivityElapsedMs, getProvisionalReplyIndex, getTaskWake, getTurnActivityState } from '../components/conversation/turnActivityModel'

const start = '2026-01-01T12:00:00Z'
const finalStart = '2026-01-01T12:00:12Z'
const end = '2026-01-01T12:00:20Z'
const commentary: ConversationItem = { id: 'progress', type: 'agentMessage', status: 'completed', phase: 'commentary', text: 'Progress', createdAt: start }
const final: ConversationItem = { id: 'answer', type: 'agentMessage', status: 'streaming', phase: 'final', text: 'Partial answer', createdAt: finalStart }
const turn: ConversationTurn = { id: 'turn', threadId: 'thread', status: 'running', startedAt: start, items: [] }

describe('turn activity lifecycle', () => {
  it('waits for explicit final phase while running and freezes work time when it begins', () => {
    expect(getTurnActivityState(turn, [commentary], true)).toMatchObject({ status: 'working', finalIndex: -1 })
    const state = getTurnActivityState(turn, [commentary, final], true)
    expect(state).toMatchObject({ status: 'worked', finalIndex: 1, completedAt: finalStart })
    expect(getActivityElapsedMs(start, state.completedAt)).toBe(12000)
  })

  it('uses the full stop timestamp while retaining the final answer boundary', () => {
    const state = getTurnActivityState({ ...turn, status: 'cancelled', completedAt: end }, [commentary, final], false)
    expect(state).toMatchObject({ status: 'stopped', finalIndex: 1, completedAt: end })
    expect(getActivityElapsedMs(start, state.completedAt)).toBe(20000)
  })

  it('supports completed providers without phase metadata but never treats live unphased text as final', () => {
    const unphased = { ...final, phase: undefined }
    expect(getTurnActivityState(turn, [unphased], true).finalIndex).toBe(-1)
    expect(getTurnActivityState({ ...turn, status: 'completed' }, [unphased], false).finalIndex).toBe(0)
    expect(getTurnActivityState({ ...turn, status: 'failed' }, [final], false).status).toBeNull()
  })

  it('does not take an unphased message followed by work as the reply of a completed turn', () => {
    const progress = { ...commentary, phase: undefined }
    const tool: ConversationItem = { id: 'read', type: 'toolCall', status: 'completed', toolName: 'ReadFile', createdAt: finalStart }
    const notice: ConversationItem = { id: 'notice', type: 'userMessage', status: 'completed', deliveryMode: 'guidance', createdAt: end }
    const completed = { ...turn, status: 'completed' as const, completedAt: end }

    expect(getTurnActivityState(completed, [progress, tool], false)).toMatchObject({ status: 'worked', finalIndex: -1, completedAt: end })
    expect(getTurnActivityState(completed, [tool, progress, notice], false).finalIndex).toBe(1)
  })

  it('finds a trailing unphased reply while running without matching commentary or work-followed text', () => {
    const unphased = { ...final, phase: undefined }
    const tool: ConversationItem = { id: 'read', type: 'toolCall', status: 'completed', toolName: 'ReadFile', createdAt: finalStart }
    const notice: ConversationItem = { id: 'notice', type: 'userMessage', status: 'completed', deliveryMode: 'guidance', createdAt: end }

    expect(getProvisionalReplyIndex([unphased])).toBe(0)
    expect(getProvisionalReplyIndex([tool, unphased, notice])).toBe(1)
    expect(getProvisionalReplyIndex([unphased, tool])).toBe(-1)
    expect(getProvisionalReplyIndex([commentary])).toBe(-1)
  })

  it('does not invent elapsed time for missing, invalid or reversed timestamps', () => {
    expect(getActivityElapsedMs(undefined, end)).toBeUndefined()
    expect(getActivityElapsedMs(start, undefined)).toBeUndefined()
    expect(getActivityElapsedMs('invalid', end)).toBeUndefined()
    expect(getActivityElapsedMs(end, start)).toBeUndefined()
    expect(getActivityElapsedMs(start, start)).toBe(0)
  })

  it('reads the background task and its outcome only for a turn its notification started', () => {
    const notice: ConversationItem = { id: 'notice', type: 'userMessage', status: 'completed', deliveryMode: 'queued', triggerKind: 'terminal', triggerLabel: 'npm run build', triggerRefId: 'term_1', triggerStatus: 'failed', text: 'Background command finished (exit code 2): npm run build', createdAt: start }
    const prompt: ConversationItem = { id: 'prompt', type: 'userMessage', status: 'completed', text: 'Run the build', createdAt: start }
    expect(getTaskWake({ ...turn, items: [notice, commentary] })).toEqual({ kind: 'terminal', label: 'npm run build', status: 'failed', taskId: 'term_1' })
    expect(getTaskWake({ ...turn, items: [{ ...notice, triggerLabel: undefined, triggerStatus: undefined }] })).toMatchObject({ kind: 'terminal', label: '', status: undefined })
    expect(getTaskWake({ ...turn, items: [prompt, { ...notice, deliveryMode: 'guidance' }] })).toBeNull()
    expect(getTaskWake({ ...turn, items: [{ ...notice, deliveryMode: 'guidance' }] })).toBeNull()
    expect(getTaskWake({ ...turn, items: [commentary] })).toBeNull()
  })

  it('reads subagent and workflow notifications, but not other workflow inputs', () => {
    const subagent: ConversationItem = { id: 'agent', type: 'userMessage', status: 'completed', deliveryMode: 'queued', triggerKind: 'subagent', triggerLabel: 'reviewer', triggerRefId: '/root/reviewer', triggerStatus: 'completed', text: 'Subagent reviewer finished', createdAt: start }
    const workflow: ConversationItem = { id: 'workflow', type: 'userMessage', status: 'completed', deliveryMode: 'queued', triggerKind: 'workflow', triggerLabel: 'review-change', triggerRefId: 'run_1', triggerStatus: 'stopped', text: 'Workflow review-change was stopped', createdAt: start }
    expect(getTaskWake({ ...turn, items: [subagent] })).toEqual({ kind: 'subagent', label: 'reviewer', status: 'completed', taskId: '/root/reviewer' })
    expect(getTaskWake({ ...turn, items: [workflow] })).toEqual({ kind: 'workflow', label: 'review-change', status: 'stopped', taskId: 'run_1' })
    expect(getTaskWake({ ...turn, items: [{ ...workflow, triggerStatus: undefined }] })).toBeNull()
  })

  it('reads a report about another chat, but not the first message of a spawned chat', () => {
    const report: ConversationItem = { id: 'report', type: 'userMessage', status: 'completed', deliveryMode: 'queued', triggerKind: 'thread', triggerLabel: 'Fix the build', triggerRefId: 'thread-child', triggerStatus: 'waitingForInput', text: 'Chat Fix the build needs you', createdAt: start }
    expect(getTaskWake({ ...turn, items: [report] })).toEqual({ kind: 'thread', label: 'Fix the build', status: 'waitingForInput', taskId: 'thread-child' })
    expect(getTaskWake({ ...turn, items: [{ ...report, triggerStatus: undefined }] })).toBeNull()
  })

  it('reads plugin background task notifications with triggerStatus and preserves display text', () => {
    const notice: ConversationItem = {
      id: 'job', type: 'userMessage', status: 'completed', deliveryMode: 'queued',
      triggerKind: 'task:job', triggerLabel: 'Build bundle', triggerRefId: 'job_123',
      triggerStatus: 'completed', text: 'Build job finished', createdAt: start
    }
    expect(getTaskWake({ ...turn, items: [notice] })).toEqual({
      kind: 'task:job', label: 'Build bundle', status: 'completed', taskId: 'job_123',
      displayText: 'Build job finished'
    })
    expect(getTaskWake({ ...turn, items: [{ ...notice, triggerStatus: undefined }] })).toBeNull()
  })

  it('reads a pull request Auto-fix kickoff envelope without treating plain kickoffs or user messages as wakes', () => {
    const text = formatPullRequestEvent({
      id: 'evt-1',
      label: '#12',
      url: 'https://github.com/owner/repo/pull/12',
      summary: '1 failed check at commit 3f9a1c2',
      instructions: 'Fix and push.',
      findings: 'Commit: 3f9a1c2'
    })
    const wake: ConversationItem = { id: 'pr', type: 'userMessage', status: 'completed', triggerKind: 'kickoff', text, createdAt: start }
    expect(getTaskWake({ ...turn, items: [wake] })).toEqual({ kind: 'pullRequest', label: '#12', taskId: 'https://github.com/owner/repo/pull/12' })
    expect(getTaskWake({ ...turn, items: [{ ...wake, text: 'Check in' }] })).toBeNull()
    expect(getTaskWake({ ...turn, items: [{ ...wake, triggerKind: undefined }] })).toBeNull()
  })
})
