import { describe, expect, it } from 'vitest'
import type { HistoryItem } from './history'
import { toolEntry } from './transcriptTools'

const PRESENTATIONS: Record<string, { id: string; operation: string }> = {
  ReadFile: { id: 'core.read-file', operation: 'read' },
  GrepFiles: { id: 'core.read-file', operation: 'grep' },
  WriteFile: { id: 'core.file-write', operation: 'write' },
  EditFile: { id: 'core.file-write', operation: 'edit' },
}

const SKILL_FILE = 'C:\\Users\\me\\.craft\\skills\\release-notes\\SKILL.md'

function call(toolName: string, path: string, mark?: Record<string, string>): HistoryItem {
  const { id, operation } = PRESENTATIONS[toolName]
  return {
    id: 'c1',
    turnId: 't1',
    type: 'toolCall',
    status: 'completed',
    payload: {
      toolName,
      callId: 'c1',
      arguments: { path },
      source: { kind: 'CoreNative', sourceId: 'core-native' },
      presentation: { presentationId: id, options: { operation, ...mark } },
    },
    createdAt: '2026-10-26T08:00:00Z',
    completedAt: '2026-10-26T08:00:01Z',
    partial: false,
  }
}

function marked(skill: string): Record<string, string> {
  return { skill, skillName: 'release-notes', skillFile: SKILL_FILE }
}

function result(of: HistoryItem): HistoryItem {
  return { ...of, id: 'r1', type: 'toolResult', payload: { ...of.payload, result: 'ok', success: true } }
}

describe('skill operations on file tools', () => {
  it.each([
    ['ReadFile', 'references/style.md', 'read', 'readSkill'],
    ['GrepFiles', '.craft/skills/release-notes', 'read', 'readSkill'],
    ['WriteFile', '.craft/skills/release-notes/SKILL.md', 'create', 'createdSkill'],
    ['EditFile', '.craft/skills/release-notes/scripts/run.py', 'update', 'updatedSkill'],
  ])('%s marked %s names the Skill and opens the skillFile it carries', (tool, path, skill, verb) => {
    const item = call(tool, path, marked(skill))
    const entry = toolEntry(item, result(item), undefined, false)

    expect(entry).toMatchObject({ verb, subject: 'release-notes', skill: { name: 'release-notes', file: SKILL_FILE }, details: [{ target: path, output: 'ok' }] })
  })

  it('keeps the Skill wording while running', () => {
    const entry = toolEntry(call('WriteFile', '.craft/skills/release-notes/SKILL.md', marked('create')), undefined, undefined, true)

    expect(entry).toMatchObject({ verb: 'createdSkill', subject: 'release-notes', live: true })
  })

  it('names the Skill but opens nothing when the mark carries no skillFile', () => {
    const item = call('ReadFile', '.craft/skills/release-notes/SKILL.md', { skill: 'read', skillName: 'release-notes' })

    expect(toolEntry(item, result(item), undefined, false)).toMatchObject({ verb: 'readSkill', skill: { name: 'release-notes', file: null } })
  })

  it('leaves an unmarked file call as a plain read', () => {
    const item = call('ReadFile', '.craft/skills/release-notes/SKILL.md')
    const entry = toolEntry(item, result(item), undefined, false)

    expect(entry).toMatchObject({ verb: 'read', subject: 'SKILL.md' })
    expect(entry?.skill).toBeUndefined()
  })
})

describe('Desktop runtime tools', () => {
  function dynamic(toolName: string, payload: Record<string, unknown>, status = 'completed'): HistoryItem {
    return { id: 'd1', turnId: 't1', type: 'dynamicToolCall', status, createdAt: '2026-11-07T00:00:00Z', payload: { toolName, namespace: 'desktop', ...payload } } as unknown as HistoryItem
  }

  it('reads as what it did, without details, and links to the chat it read', () => {
    const entry = toolEntry(dynamic('ReadThread', { arguments: { threadId: 'thread_a' }, success: true }), undefined, undefined, false)
    expect(entry).toMatchObject({ verb: 'chatRead', details: [], threadId: 'thread_a', live: false, failed: false })
  })

  it('keeps a failed read from linking anywhere', () => {
    const entry = toolEntry(dynamic('ReadThread', { arguments: { threadId: 'thread_a' }, success: false }), undefined, undefined, false)
    expect(entry).toMatchObject({ verb: 'chatRead', failed: true })
    expect(entry?.threadId).toBeUndefined()
  })

  it('follows the requested state for archive', () => {
    const entry = toolEntry(dynamic('SetThreadArchived', { arguments: { threadId: 'thread_a', archived: false }, success: true }), undefined, undefined, false)
    expect(entry).toMatchObject({ verb: 'chatRestored', icon: 'restore' })
  })

  it('maps pin state and desktop-only tools to their specific icons', () => {
    const pinned = toolEntry(dynamic('SetThreadPinned', { arguments: { threadId: 'thread_a', pinned: true }, success: true }), undefined, undefined, false)
    const unpinned = toolEntry(dynamic('SetThreadPinned', { arguments: { threadId: 'thread_a', pinned: false }, success: true }), undefined, undefined, false)
    const follow = toolEntry(dynamic('FollowThread', { arguments: { threadId: 'thread_a' }, success: true }), undefined, undefined, false)
    const plugin = toolEntry(dynamic('ActivatePlugin', { arguments: { id: 'p1' }, success: true }), undefined, undefined, false)
    expect(pinned).toMatchObject({ verb: 'chatPinned', icon: 'pin' })
    expect(unpinned).toMatchObject({ verb: 'chatUnpinned', icon: 'unpin' })
    expect(follow?.icon).toBe('follow')
    expect(plugin?.icon).toBe('plug')
  })

  it('leaves the same tool name from another namespace as a generic tool', () => {
    const entry = toolEntry(dynamic('ReadThread', { namespace: 'acme', arguments: {}, success: true }), undefined, undefined, false)
    expect(entry?.verb).toBe('used')
  })
})

describe('toolEntry icons', () => {
  function coreCall(presentationId: string, options: Record<string, unknown>, argumentsPayload: Record<string, unknown> = {}): HistoryItem {
    return {
      id: 'c1',
      turnId: 't1',
      type: 'toolCall',
      status: 'completed',
      payload: {
        toolName: 'Tool',
        callId: 'c1',
        arguments: argumentsPayload,
        source: { kind: 'CoreNative', sourceId: 'core-native' },
        presentation: { presentationId, options },
      },
      createdAt: '2026-10-26T08:00:00Z',
      completedAt: '2026-10-26T08:00:01Z',
      partial: false,
    }
  }

  it('uses message icons for SendMessage instead of the robot avatar', () => {
    const toWorker = coreCall('core.subagent', { operation: 'sendMessage' }, { target: 'worker', message: 'hi' })
    const toMain = coreCall('core.subagent', { operation: 'sendMessage' }, { target: 'main', message: 'done' })
    expect(toolEntry(toWorker, result(toWorker), undefined, false)?.icon).toBe('message')
    expect(toolEntry(toMain, result(toMain), undefined, false)?.icon).toBe('chat')
  })

  it('uses terminal, channel, board, and memory icons instead of generic wrench', () => {
    const stdin = coreCall('core.shell', { operation: 'writeStdin' }, { sessionId: 's1', input: 'y\n' })
    const channel = coreCall('core.channel', { operation: 'send' })
    const board = coreCall('core.board', { operation: 'post' })
    const memory = coreCall('core.file-write', { operation: 'edit', memory: 'update' }, { path: 'MEMORY.md' })

    expect(toolEntry(stdin, result(stdin), undefined, false)?.icon).toBe('terminal')
    expect(toolEntry(channel, result(channel), undefined, false)?.icon).toBe('channel')
    expect(toolEntry(board, result(board), undefined, false)?.icon).toBe('board')
    expect(toolEntry(memory, result(memory), undefined, false)?.icon).toBe('memory')
  })

  it('extracts hydrated MCP tool output from content and modelContentItems', () => {
    const deferred: HistoryItem = {
      id: 'mcp-1',
      turnId: 't1',
      type: 'mcpToolCall',
      status: 'completed',
      outputDeferred: true,
      payload: {
        toolName: 'QueryDocs',
        callId: 'call-mcp-1',
        status: 'completed',
        content: [],
      },
      createdAt: '2026-10-26T08:00:00Z',
      completedAt: '2026-10-26T08:00:01Z',
      partial: false,
    }
    const deferredEntry = toolEntry(deferred, undefined, undefined, false)
    expect(deferredEntry?.deferredDetail).toEqual({ turnId: 't1', itemId: 'mcp-1', callId: 'call-mcp-1' })
    expect(deferredEntry?.details[0]?.output).toBeNull()

    const hydratedFromContent: HistoryItem = {
      ...deferred,
      outputDeferred: false,
      payload: {
        ...deferred.payload,
        content: [{ type: 'text', text: 'plain mcp output' }],
      },
    }
    expect(toolEntry(hydratedFromContent, undefined, undefined, false)?.details[0]?.output).toBe('plain mcp output')

    const hydratedFromModelItems: HistoryItem = {
      ...deferred,
      outputDeferred: false,
      payload: {
        ...deferred.payload,
        content: [],
        modelContentItems: [{ type: 'text', text: 'model mcp output' }],
      },
    }
    expect(toolEntry(hydratedFromModelItems, undefined, undefined, false)?.details[0]?.output).toBe('model mcp output')
  })
})
