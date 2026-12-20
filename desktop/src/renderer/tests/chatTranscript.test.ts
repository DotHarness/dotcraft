import { describe, expect, it } from 'vitest'
import {
  OWNED_CHANNEL_MCP_SERVER,
  OWNED_CHANNEL_NO_REPLY_TOOL,
  OWNED_CHANNEL_REPLY_TOOL,
  type OwnedChannelMessage
} from '../../shared/ownedThreads'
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

function channelMessage(id: string, turnId: string, minute: number, text: string, callId?: string): OwnedChannelMessage {
  return { id, threadId: 't', turnId, ...(callId ? { callId } : {}), text, createdAt: at(minute) }
}

function replyToolCall(id: string, minute: number, extra: Partial<ConversationItem> = {}): ConversationItem {
  return {
    id,
    type: 'mcpToolCall',
    status: 'streaming',
    mcpServer: OWNED_CHANNEL_MCP_SERVER,
    toolName: OWNED_CHANNEL_REPLY_TOOL,
    toolCallId: `call-${id}`,
    createdAt: at(minute),
    ...extra
  }
}

const startChat: ConversationItem = {
  id: 'create', type: 'dynamicToolCall', status: 'completed', success: true, toolName: 'CreateThread', pluginNamespace: 'desktop_conversation',
  arguments: { title: 'Notes' }, structuredResult: { thread: { id: 'chat', displayName: 'Notes', workspacePath: '/p', projectId: 'p' }, started: true },
  createdAt: at(0)
} as ConversationItem

function shape(entries: ChatEntry[]): unknown[] {
  return entries.map((entry) => entry.kind === 'group'
    ? entry.parts.map((part) => part.kind === 'message' ? part.message.text : part.kind)
    : entry.kind)
}

const addProject: ConversationItem = {
  id: 'update', type: 'dynamicToolCall', status: 'completed', success: true, toolName: 'UpdateSpace', pluginNamespace: 'desktop',
  structuredResult: { changes: { addedProjects: [{ id: 'p', name: 'Notes' }] } }, createdAt: at(1)
} as ConversationItem

describe('buildChatEntries', () => {
  it('collects the chats a Turn proposed into one card under its reply', () => {
    const proposal = (id: string, structuredResult: unknown) => ({
      ...startChat, id, toolCallId: id, arguments: { initiation: 'ownInitiative', title: id }, structuredResult
    } as ConversationItem)
    const turns = [turn('opening', 0, [
      proposal('one', { task: { id: 'task_1' } }), proposal('refused', undefined), proposal('two', { task: { id: 'task_2' } }),
      replyToolCall('hello', 0, { status: 'completed', arguments: { text: 'hello' } })
    ])]
    const entries = buildChatEntries(turns, new Set(), new Map(), NOW)
    expect(shape(entries)).toEqual([['hello', 'suggestions']])
    expect(entries[0]).toMatchObject({ parts: [{}, { callIds: ['one', 'two'] }] })
  })

  it('places a space change where it happened and keeps chat cards under the reply before it', () => {
    const turns = [
      turn('request', 0, [ask('ask', 0), replyToolCall('first', 0, { status: 'completed' }), startChat, addProject, replyToolCall('second', 1, { status: 'completed' })]),
      turn('last', 2, [replyToolCall('third', 2, { status: 'completed' }), startChat, { ...addProject, id: 'update-2' }]),
      turn('failed', 3, [{ ...addProject, id: 'update-3', success: false }])
    ]
    const messages = [
      channelMessage('m1', 'request', 0, 'On it.', 'call-first'),
      channelMessage('m2', 'request', 1, 'Added.', 'call-second'),
      channelMessage('m3', 'last', 2, 'One more.', 'call-third')
    ]

    expect(shape(buildChatEntries(turns, new Set(), new Map(), NOW, messages))).toEqual([
      'person', ['On it.'], 'spaceChange', ['Added.', 'cards', 'One more.', 'cards'], 'spaceChange'
    ])
  })

  it('reads turns as one chat of grouped channel replies, chat cards, and ignores plain text and silent turns', () => {
    const turns = [
      turn('request', 0, [
        ask('ask', 0),
        startChat,
        { id: 'internal', type: 'agentMessage', status: 'completed', text: 'Internal scratchpad.', createdAt: at(0) }
      ]),
      turn('report', 4, []),
      turn('silent', 5, [
        {
          id: 'no-reply',
          type: 'mcpToolCall',
          status: 'completed',
          mcpServer: OWNED_CHANNEL_MCP_SERVER,
          toolName: OWNED_CHANNEL_NO_REPLY_TOOL,
          createdAt: at(5)
        },
        { id: 'quiet-text', type: 'agentMessage', status: 'completed', text: 'Nothing new.', createdAt: at(5) }
      ]),
      turn('question', 20, [
        { id: 'asked', type: 'agentMessage', status: 'completed', text: 'Which first?', deliveryMode: 'async', questions: [{ title: 'Which first?' }], createdAt: at(20) }
      ])
    ]
    const messages = [
      channelMessage('m1', 'request', 1, 'Started it.\n\nI will report back.'),
      channelMessage('m2', 'report', 4, 'It is done.'),
      channelMessage('m3', 'question', 21, 'Later.')
    ]

    const entries = buildChatEntries(turns, new Set(), new Map([['question', 7]]), NOW, messages)

    expect(shape(entries)).toEqual([
      'person',
      ['Started it.\n\nI will report back.', 'cards', 'It is done.'],
      'gap',
      ['Later.']
    ])
  })

  it('keeps a follow-up between the two persisted replies of one turn', () => {
    const items = [
      replyToolCall('first', 1),
      { ...ask('follow-up', 2), deliveryMode: 'guidance' as const },
      replyToolCall('last', 3)
    ]
    const messages = [
      channelMessage('m1', 'report', 1, 'Before', 'call-first'),
      channelMessage('m2', 'report', 3, 'After', 'call-last')
    ]
    expect(shape(buildChatEntries([turn('report', 0, items)], new Set(), new Map(), NOW, messages)))
      .toEqual([['Before'], 'person', ['After']])
  })

  it('streams reply tool arguments live and deduplicates once persisted by callId', () => {
    const streamingTurn: ConversationTurn = {
      id: 'live',
      threadId: 't',
      status: 'running',
      startedAt: at(0),
      items: [
        replyToolCall('r1', 0, { argumentsPreview: '{"text":"Build passed' })
      ]
    }

    const streamingEntries = buildChatEntries([streamingTurn], new Set(), new Map(), NOW, [])
    expect(streamingEntries).toHaveLength(1)
    const streamingPart = streamingEntries[0].kind === 'group' ? streamingEntries[0].parts[0] : null
    expect(streamingPart).toMatchObject({
      kind: 'message',
      message: { text: 'Build passed', streaming: true }
    })

    const persisted = [channelMessage('ch-1', 'live', 0, 'Build passed!', 'call-r1')]
    const settledEntries = buildChatEntries([streamingTurn], new Set(), new Map(), NOW, persisted)
    expect(shape(settledEntries)).toEqual([['Build passed!']])
    const settledPart = settledEntries[0].kind === 'group' ? settledEntries[0].parts[0] : null
    expect(settledPart).toMatchObject({
      kind: 'message',
      message: { id: 'ch-1', text: 'Build passed!' }
    })
  })

  it('ignores failed reply tool calls', () => {
    const turns = [
      turn('failed-call', 0, [
        replyToolCall('bad', 0, { status: 'completed', success: false, arguments: { text: 'Should not show' } })
      ])
    ]
    expect(shape(buildChatEntries(turns, new Set(), new Map(), NOW, []))).toEqual([])
  })

  it('leaves no room for a chat card until the chat is started', () => {
    const starting = { ...startChat, status: 'started', success: undefined, structuredResult: undefined } as ConversationItem
    const turns = [turn('request', 0, [ask('ask', 0), starting])]

    expect(shape(buildChatEntries(turns, new Set(), new Map(), NOW))).toEqual(['person'])
  })

  it('holds a running turn\'s handoff line until its first reply has landed, then keeps it', () => {
    const running = (items: ConversationItem[]): ConversationTurn => ({ ...turn('live', 0, items), status: 'running', completedAt: undefined })
    const streamingReply = replyToolCall('r1', 0, { argumentsPreview: '{"text":"Started' })
    const deliveredReply = replyToolCall('r1', 0, { status: 'completed', success: true, arguments: { text: 'Started it.' } })

    expect(shape(buildChatEntries([running([ask('ask', 0), startChat])], new Set(), new Map(), NOW))).toEqual(['person'])
    expect(shape(buildChatEntries([running([ask('ask', 0), startChat, streamingReply])], new Set(), new Map(), NOW)))
      .toEqual(['person', ['Started']])
    expect(shape(buildChatEntries([running([ask('ask', 0), startChat, deliveredReply])], new Set(), new Map(), NOW)))
      .toEqual(['person', ['Started it.', 'cards']])
    const laterReply = replyToolCall('r2', 0, { argumentsPreview: '{"text":"Also' })
    expect(shape(buildChatEntries([running([ask('ask', 0), deliveredReply, startChat, laterReply])], new Set(), new Map(), NOW)))
      .toEqual(['person', ['Started it.', 'Also', 'cards']])
    expect(shape(buildChatEntries([turn('quiet', 0, [ask('ask', 0), startChat])], new Set(), new Map(), NOW)))
      .toEqual(['person', ['cards']])
  })

  it('ends the latest reply with the question its next step leaves the person', () => {
    const wrapUp = (id: string, args: object): ConversationItem => ({
      id, type: 'dynamicToolCall', status: 'completed', toolName: 'WrapUp', pluginNamespace: 'desktop_conversation',
      toolCallId: `${id}-call`, success: true, arguments: args, structuredResult: { shown: true }, createdAt: at(0)
    } as ConversationItem)
    const turns = [
      turn('asks', 0, [wrapUp('ask', { recap: 'Reviewed.', ask: 'Which plan?', actions: [{ label: 'A' }], blocked: true })]),
      turn('done', 1, [wrapUp('done', { recap: 'Done.' })])
    ]
    const messages = [
      channelMessage('m1', 'asks', 0, 'Reviewed.'),
      channelMessage('m2', 'done', 1, 'Done.')
    ]

    expect(shape(buildChatEntries(turns, new Set(), new Map(), NOW, messages))).toEqual([['Reviewed.', 'Done.']])
    expect(shape(buildChatEntries(turns.slice(0, 1), new Set(), new Map(), NOW, messages))).toEqual([['Reviewed.', 'nextStep']])
  })

  it('stamps a reply ten minutes after the previous reply and the person an hour after it', () => {
    const turns = [
      turn('a', 0, [ask('first', 0)]),
      turn('b', 12, []),
      turn('c', 80, [ask('again', 80)])
    ]
    const messages = [
      channelMessage('m1', 'a', 1, 'One.'),
      channelMessage('m2', 'b', 12, 'Two.'),
      channelMessage('m3', 'c', 81, 'Three.')
    ]

    const times = buildChatEntries(turns, new Set(), new Map(), NOW + 60 * 60_000, messages)
      .filter((entry) => entry.kind === 'time')
      .map((entry) => entry.kind === 'time' && entry.at)

    expect(times).toEqual([at(0), at(12), at(80)])
  })

  it('hooks a reply to the report, check-in, or scheduled task that woke its turn', () => {
    const notice = (id: string, minute: number, extra: Partial<ConversationItem>): ConversationItem =>
      ({ id, type: 'userMessage', status: 'completed', text: id, createdAt: at(minute), ...extra })
    const turns = [
      turn('intro', 0, [notice('kickoff', 0, { triggerKind: 'kickoff' })]),
      turn('report', 2, [
        notice('done', 2, { triggerKind: 'thread', triggerStatus: 'completed', triggerRefId: 'chat', triggerLabel: 'Notes' })
      ]),
      turn('check', 3, [notice('check', 3, { triggerKind: 'kickoff' })]),
      turn('task', 4, [notice('prompt', 4, { triggerKind: 'automation', triggerRefId: 'ci', triggerLabel: 'Watch CI' })])
    ]
    const messages = [
      channelMessage('hello', 'intro', 0, 'Hello.'),
      channelMessage('first', 'report', 2, 'Notes are done.'),
      channelMessage('second', 'report', 2, 'Nothing else.'),
      channelMessage('brief', 'check', 3, 'All quiet.'),
      channelMessage('green', 'task', 4, 'CI is green.')
    ]

    const groups = buildChatEntries(turns, new Set(), new Map(), NOW, messages)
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
