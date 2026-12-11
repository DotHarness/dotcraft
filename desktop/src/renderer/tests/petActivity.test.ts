import { describe, expect, it } from 'vitest'
import { derivePetActivity, flattenPetLine, type PetActivityInput } from '../components/desktopPet/petActivity'
import type { ConversationItem, ConversationTurn } from '../types/conversation'
import type { PendingApproval } from '../stores/conversationStore'
import type { TurnDiff, TurnFileChange } from '../types/turnDiff'
import { coreToolFields } from './testToolPresentation'

let counter = 0
function item(partial: Partial<ConversationItem> & { type: ConversationItem['type'] }): ConversationItem {
  counter += 1
  return { id: `item-${counter}`, status: 'completed', createdAt: new Date(counter * 1000).toISOString(), ...partial }
}
function turn(status: ConversationTurn['status'], items: ConversationItem[], extra: Partial<ConversationTurn> = {}): ConversationTurn {
  return { id: 'turn-1', threadId: 't1', status, items, startedAt: '2026-01-01T00:00:00Z', ...extra }
}
const approval: PendingApproval = {
  bridgeId: 'b1', threadId: 't1', turnId: 'turn-1', requestId: 'r1', locallySubmittedDecision: null,
  itemId: 'i1', approvalType: 'shell', operation: 'run', target: 'npm test', reason: ''
}
function input(partial: Partial<PetActivityInput>): PetActivityInput {
  return {
    locale: 'en', threadId: 't1', threadTitle: 'Fix the build', turns: [], turnStatus: 'idle', activeTurnId: null,
    interruptingTurnId: null, approval: null, pendingUserInput: null, streamingMessage: '', streamingReasoning: '',
    turnDiffs: new Map(), readTurnId: null, ...partial
  }
}
const running = (items: ConversationItem[], extra: Partial<PetActivityInput> = {}): PetActivityInput =>
  input({ turns: [turn('running', items)], turnStatus: 'running', activeTurnId: 'turn-1', ...extra })

describe('derivePetActivity', () => {
  it('is idle on the welcome surface', () => {
    expect(derivePetActivity(input({ threadId: null }))).toMatchObject({ status: 'idle', line: '', turnId: '', canStop: false })
  })
  it('names the newest live tool from partial or complete arguments and counts the others', () => {
    const streaming = derivePetActivity(running([item({ type: 'toolCall', toolName: 'Exec', ...coreToolFields('Exec'), status: 'streaming', argumentsPreview: '{"command":"npm test' })]))
    expect(streaming.status).toBe('running')
    expect(streaming.line).toContain('npm test')
    const started = derivePetActivity(running([item({ type: 'toolCall', toolName: 'Exec', ...coreToolFields('Exec'), status: 'started', arguments: { command: 'npm test' } })]))
    expect(started.line).toContain('npm test')
    const info = derivePetActivity(running([
      item({ type: 'toolCall', toolName: 'ReadFile', ...coreToolFields('ReadFile'), status: 'started', arguments: { path: 'src/a.ts' } }),
      item({ type: 'toolCall', toolName: 'ReadFile', ...coreToolFields('ReadFile'), status: 'started', arguments: { path: 'src/b.ts' } })
    ]))
    expect(info.line).toContain('b.ts')
    expect(info.line).toContain('+1 more')
  })
  it('falls back to streaming text, then the newest item, then thinking', () => {
    expect(derivePetActivity(running([], { streamingMessage: "I'll read the file. Then edit." })).line).toBe("I'll read the file")
    expect(derivePetActivity(running([], { streamingReasoning: '**Checking the config**\nMore detail' })).line).toBe('Checking the config')
    expect(derivePetActivity(running([item({ type: 'reasoningContent', reasoning: '## Plan\nDo things' })])).line).toBe('Plan')
    expect(derivePetActivity(running([])).line).toBe('Thinking')
  })
  it('puts a pending approval ahead of everything else', () => {
    const info = derivePetActivity(running(
      [item({ type: 'toolCall', toolName: 'Exec', ...coreToolFields('Exec'), status: 'started', arguments: { command: 'rm -rf x' } })],
      { turnStatus: 'waitingApproval', approval }
    ))
    expect(info).toMatchObject({ status: 'waiting', line: 'run npm test', lineTone: 'warning' })
    expect(info.decision).toMatchObject({ id: 'tool:r1', declineValue: 'decline', operation: 'run', target: 'npm test' })
    expect(info.decision?.options.map((option) => option.value)).toEqual(['accept', 'acceptForSession', 'acceptAlways', 'decline'])
    expect(info.decision?.question.length).toBeGreaterThan(0)
    const submitted = derivePetActivity(input({
      turnStatus: 'waitingApproval', approval: { ...approval, locallySubmittedDecision: 'accept' }, turns: [turn('waitingApproval', [])]
    }))
    expect(submitted).toMatchObject({ status: 'waiting', line: 'Waiting for your approval' })
    expect(submitted.decision).toBeUndefined()
  })
  it('quotes the first user-input question', () => {
    const info = derivePetActivity(input({
      turnStatus: 'waitingInput', turns: [turn('waitingInput', [])],
      pendingUserInput: {
        bridgeId: 'b', threadId: 't1', requestId: 'r', turnId: 'turn-1', isBlocking: true,
        questions: [{ id: 'q', header: 'Port', question: 'Which port?', isOther: false, options: [] }]
      }
    }))
    expect(info).toMatchObject({ status: 'waiting', line: 'Which port', lineTone: 'warning' })
  })
  it('reports a failed turn with its error as danger, unless a decision is pending', () => {
    expect(derivePetActivity(input({ turns: [turn('failed', [], { error: 'spawn ENOENT' })] })))
      .toMatchObject({ status: 'failed', line: 'spawn ENOENT', lineTone: 'danger' })
    expect(derivePetActivity(input({ turns: [turn('failed', [])] })).line).toBe('Something went wrong')
    expect(derivePetActivity(input({ turns: [turn('failed', [])], approval })).status).toBe('waiting')
  })
  it('reads a completed turn as Ready until it has been seen', () => {
    const turns = [turn('completed', [item({ type: 'agentMessage', text: 'Done: **3 files** changed. Next step is tests.' })])]
    expect(derivePetActivity(input({ turns })))
      .toMatchObject({ status: 'review', line: 'Done: 3 files changed', lineTone: 'success', turnId: 'turn-1' })
    expect(derivePetActivity(input({ turns, readTurnId: 'turn-1' })))
      .toMatchObject({ status: 'idle', line: 'Done: 3 files changed', lineTone: 'neutral' })
    expect(derivePetActivity(input({ turns: [turn('completed', [])] })).status).toBe('idle')
    expect(derivePetActivity(input({ turns: [turn('cancelled', [])] }))).toMatchObject({ status: 'idle', line: 'Stopped' })
  })
  it('does not mark an empty notification or its previous turn as a new result', () => {
    const reply = turn('completed', [item({ type: 'agentMessage', text: 'Done.' })])
    const notice = turn('completed', [item({
      type: 'userMessage', deliveryMode: 'queued', triggerKind: 'terminal', triggerStatus: 'completed', text: 'Background command finished'
    })], { id: 'turn-notice' })

    expect(derivePetActivity(input({ turns: [reply, notice], readTurnId: reply.id })))
      .toMatchObject({ status: 'idle', turnId: notice.id })
    expect(derivePetActivity(input({ turns: [reply, notice] })).status).toBe('idle')
  })
  it('only offers Stop for a real, uninterrupted active turn, and reports an interruption in flight', () => {
    expect(derivePetActivity(running([]))).toMatchObject({ canStop: true })
    expect(derivePetActivity(running([]))).not.toHaveProperty('stopping')
    expect(derivePetActivity(running([], { activeTurnId: 'local-turn-1', turns: [turn('running', [], { id: 'local-turn-1' })] })).canStop).toBe(false)
    expect(derivePetActivity(running([], { interruptingTurnId: 'turn-1' }))).toMatchObject({ canStop: false, stopping: true })
  })
  it('carries patch totals for the current turn and a clipped title', () => {
    const row = (turnId: string, key: string, filePath: string, additions: number, deletions: number): TurnFileChange => ({
      key,
      turnId,
      patchText: '',
      truncated: false,
      diff: { filePath, additions, deletions, diffHunks: [], status: 'written', isNewFile: false }
    })
    const turnDiffs = new Map<string, TurnDiff>([
      ['turn-0', { turnId: 'turn-0', source: 'history', files: [row('turn-0', 'turn-0::x', 'b.ts', 5, 5)] }],
      ['turn-1', { turnId: 'turn-1', source: 'history', files: [row('turn-1', 'turn-1::a', 'a.ts', 7, 2), row('turn-1', 'turn-1::b', 'a.ts', 1, 1)] }]
    ])
    const info = derivePetActivity(running([item({ type: 'agentMessage', text: 'On it.' })], { turnDiffs, threadTitle: 'x'.repeat(60) }))
    expect(info.patch).toEqual({ additions: 8, deletions: 3, files: 1 })
    expect(Array.from(info.title)).toHaveLength(48)
    expect(info.title.endsWith('…')).toBe(true)
  })
  it('uses channel replies instead of raw streaming text for channel-backed owned threads', () => {
    const silent = turn('completed', [item({ type: 'agentMessage', text: 'Internal monologue' })], { id: 'silent' })
    expect(derivePetActivity(input({ turns: [silent], channelMessages: [] })))
      .toMatchObject({ status: 'idle', line: '' })

    const streamingReply = item({
      type: 'mcpToolCall',
      status: 'streaming',
      pluginNamespace: 'conductor_channel',
      toolName: 'reply',
      argumentsPreview: '{"text":"Two chats finished. Next step?"'
    })
    expect(derivePetActivity(running([streamingReply], {
      streamingMessage: 'Should not leak',
      channelMessages: []
    }))).toMatchObject({ status: 'running', line: 'Two chats finished' })

    const delivered = turn('completed', [item({ type: 'agentMessage', text: 'Internal scratchpad' })], { id: 'turn-reply' })
    expect(derivePetActivity(input({
      turns: [delivered],
      channelMessages: [{ id: 'ch-1', threadId: 't-1', turnId: 'turn-reply', text: 'Build is green.', createdAt: '2026-01-01T00:00:00Z' }]
    }))).toMatchObject({ status: 'review', line: 'Build is green' })
  })
})

describe('flattenPetLine', () => {
  it('collapses markdown into one plain line, keeping identifiers and clipping by code point', () => {
    expect(flattenPetLine('## Plan\n\n- run `npm i`\n> quoted **bold** and _em_ [link](http://x) ![img](y)'))
      .toBe('Plan run npm i quoted bold and em link img')
    expect(flattenPetLine('Before ```js\nconst a = 1\n``` after **_both_**!')).toBe('Before after both')
    expect(flattenPetLine('Renamed snake_case_name.')).toBe('Renamed snake_case_name')
    expect(flattenPetLine('好'.repeat(70))).toBe(`${'好'.repeat(59)}…`)
    expect(flattenPetLine('句子结束。')).toBe('句子结束')
  })
})
