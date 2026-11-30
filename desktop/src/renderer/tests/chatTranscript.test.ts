import { describe, expect, it } from 'vitest'
import type { ConversationItem, ConversationTurn } from '../types/conversation'
import { buildChatEntries, chatParagraphs, type ChatEntry } from '../utils/chatTranscript'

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
  id: 'create', type: 'dynamicToolCall', status: 'completed', toolName: 'CreateThread', pluginNamespace: 'desktop_conversation',
  arguments: { title: 'Notes' }, structuredResult: { thread: { id: 'chat', displayName: 'Notes', workspacePath: '/p', projectId: 'p' }, started: true },
  createdAt: at(0)
} as ConversationItem

function shape(entries: ChatEntry[]): unknown[] {
  return entries.map((entry) => entry.kind === 'group'
    ? entry.parts.map((part) => part.kind === 'message' ? part.paragraphs : 'cards')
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
      [['Started it.', 'I will report back.'], 'cards', ['It is done.']],
      'gap',
      [['Later.']]
    ])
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
})

describe('chatParagraphs', () => {
  it('keeps a fenced code block in one bubble', () => {
    expect(chatParagraphs('Run this:\n\n```sh\nnpm test\n\nnpm run build\n```\n\nDone.'))
      .toEqual(['Run this:', '```sh\nnpm test\n\nnpm run build\n```', 'Done.'])
  })
})
