import { describe, expect, it } from 'vitest'
import type { ConversationItem, ConversationTurn } from '../types/conversation'
import { buildChatEntries, onlyStartedChatTurn, type ChatEntry } from '../utils/chatTranscript'

const ORIGIN = Date.UTC(2026, 10, 20, 9, 0, 0)
const at = (minute: number) => new Date(ORIGIN + minute * 60_000).toISOString()
const NOW = ORIGIN + 30 * 60_000

function turn(id: string, minute: number, items: ConversationItem[]): ConversationTurn {
  return { id, threadId: 't', status: 'completed', startedAt: at(minute), completedAt: at(minute), items }
}

function ask(id: string, minute: number): ConversationItem {
  return { id, type: 'userMessage', status: 'completed', text: id, createdAt: at(minute) }
}

function reply(id: string, minute: number, text: string, extra: Partial<ConversationItem> = {}): ConversationItem {
  return { id, type: 'agentMessage', status: 'completed', text, createdAt: at(minute), ...extra }
}

const startChat: ConversationItem = {
  id: 'create', type: 'dynamicToolCall', status: 'completed', success: true, toolName: 'CreateThread', pluginNamespace: 'desktop_conversation',
  arguments: { title: 'Notes' }, structuredResult: { thread: { id: 'chat', displayName: 'Notes', workspacePath: '/p', projectId: 'p' }, started: true },
  createdAt: at(0)
} as ConversationItem

function shape(entries: ChatEntry[]): unknown[] {
  return entries.map((entry) => entry.kind === 'group'
    ? entry.parts.map((part) => part.kind === 'message' ? part.item.text : part.kind)
    : entry.kind)
}

describe('buildChatEntries', () => {
  it('reads turns as one chat of grouped replies, chat cards, and time lines', () => {
    const turns = [
      turn('request', 0, [ask('ask', 0), startChat, reply('commentary', 0, 'Looking.', { phase: 'commentary' }), reply('started', 1, 'Started it.\n\nI will report back.')]),
      turn('report', 4, [reply('done', 4, 'It is done.')]),
      turn('silent', 5, [reply('quiet', 5, 'DONT_NOTIFY')]),
      turn('question', 20, [reply('asked', 20, 'Which first?', { deliveryMode: 'async', questions: [{ title: 'Which first?' }] }), reply('later', 21, 'Later.')])
    ]

    const entries = buildChatEntries(turns, new Set(['silent']), new Map([['question', 7]]), NOW)

    expect(shape(entries)).toEqual([
      'person',
      ['Started it.\n\nI will report back.', 'cards', 'It is done.'],
      'gap',
      ['Later.']
    ])
  })

  it('leaves no room for a chat card until the chat is started', () => {
    const starting = { ...startChat, status: 'started', success: undefined, structuredResult: undefined } as ConversationItem
    const turns = [turn('request', 0, [ask('ask', 0), starting])]

    expect(shape(buildChatEntries(turns, new Set(), new Map(), NOW))).toEqual(['person'])
  })

  it('ends the latest reply with the question its next step leaves the person', () => {
    const wrapUp = (id: string, args: object): ConversationItem => ({
      id, type: 'dynamicToolCall', status: 'completed', toolName: 'WrapUp', pluginNamespace: 'desktop_conversation',
      toolCallId: `${id}-call`, success: true, arguments: args, structuredResult: { shown: true }, createdAt: at(0)
    } as ConversationItem)
    const turns = [
      turn('asks', 0, [wrapUp('ask', { recap: 'Reviewed.', ask: 'Which plan?', actions: [{ label: 'A' }], blocked: true }), reply('reviewed', 0, 'Reviewed.')]),
      turn('done', 1, [wrapUp('done', { recap: 'Done.' }), reply('finished', 1, 'Done.')])
    ]

    expect(shape(buildChatEntries(turns, new Set(), new Map(), NOW))).toEqual([['Reviewed.', 'Done.']])
    expect(shape(buildChatEntries(turns.slice(0, 1), new Set(), new Map(), NOW))).toEqual([['Reviewed.', 'nextStep']])
  })

  it('stamps a reply ten minutes after the previous reply and the person an hour after it', () => {
    const turns = [
      turn('a', 0, [ask('first', 0), reply('one', 1, 'One.')]),
      turn('b', 12, [reply('two', 12, 'Two.')]),
      turn('c', 80, [ask('again', 80), reply('three', 81, 'Three.')])
    ]

    const times = buildChatEntries(turns, new Set(), new Map(), NOW + 60 * 60_000)
      .filter((entry) => entry.kind === 'time')
      .map((entry) => entry.kind === 'time' && entry.at)

    expect(times).toEqual([at(0), at(12), at(80)])
  })

  it('hooks a reply to the report, check-in, or scheduled task that woke its turn', () => {
    const notice = (id: string, minute: number, extra: Partial<ConversationItem>): ConversationItem =>
      ({ id, type: 'userMessage', status: 'completed', text: id, createdAt: at(minute), ...extra })
    const turns = [
      turn('intro', 0, [notice('kickoff', 0, { triggerKind: 'kickoff' }), reply('hello', 0, 'Hello.')]),
      turn('report', 2, [
        notice('done', 2, { triggerKind: 'thread', triggerStatus: 'completed', triggerRefId: 'chat', triggerLabel: 'Notes' }),
        reply('first', 2, 'Notes are done.'),
        reply('second', 2, 'Nothing else.')
      ]),
      turn('check', 3, [notice('check', 3, { triggerKind: 'kickoff' }), reply('brief', 3, 'All quiet.')]),
      turn('task', 4, [notice('prompt', 4, { triggerKind: 'automation', triggerRefId: 'ci', triggerLabel: 'Watch CI' }), reply('green', 4, 'CI is green.')])
    ]

    const groups = buildChatEntries(turns, new Set(), new Map(), NOW)
      .map((entry) => entry.kind === 'group' ? { origin: entry.origin, texts: shape([entry])[0] } : entry.kind)

    expect(groups).toEqual([
      { origin: undefined, texts: ['Hello.'] },
      { origin: { kind: 'chat', threadId: 'chat', label: 'Notes' }, texts: ['Notes are done.', 'Nothing else.'] },
      { origin: { kind: 'checkIn' }, texts: ['All quiet.'] },
      { origin: { kind: 'automation', automationId: 'ci', label: 'Watch CI' }, texts: ['CI is green.'] }
    ])
  })
})

it('finds the turn that started a chat only while no other chat was started', () => {
  const started = (id: string, success = true) => ({ ...startChat, id, success, structuredResult: { thread: { id } } }) as ConversationItem
  const first = turn('first', 0, [ask('ask', 0), started('chat-a')])
  const failed = turn('failed', 1, [started('chat-b', false)])

  expect(onlyStartedChatTurn([turn('none', 0, [ask('ask', 0)])])).toBeNull()
  expect(onlyStartedChatTurn([first, failed])).toBe(first)
  expect(onlyStartedChatTurn([first, turn('second', 2, [started('chat-b')])])).toBeNull()
})
