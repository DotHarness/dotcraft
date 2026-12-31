import { beforeAll, describe, expect, it } from 'vitest'
import { ensureLocaleLoaded } from '../../shared/locales'

beforeAll(() => ensureLocaleLoaded('zh-Hans'))
import { AppWindow, MessageSquare, MessageSquareText, Search } from 'lucide-react'
import { BrowserCursorGlyph } from '../components/ui/BrowserCursorGlyph'
import { TerminalGlyph } from '../components/ui/TerminalGlyph'
import type { ConversationItem } from '../types/conversation'
import type { FileDiff } from '../types/toolCall'
import { formatToolGroupLabel, getToolGroupIconItem } from '../utils/toolGroupLabel'
import { formatCollapsedToolLabel, getToolRowIcon } from '../utils/toolCallDisplay'
import { CORE_TOOL_PRESENTATION_IDS } from '../utils/toolRendererRegistry'
import { withTestCorePresentation } from './testToolPresentation'

function makeItem(
  toolName: string,
  id: string,
  operation: 'write' | 'edit',
  path?: string
): ConversationItem {
  return withTestCorePresentation({
    id,
    type: 'toolCall',
    status: 'completed',
    toolName,
    toolCallId: id,
    arguments: path ? { path } : undefined,
    createdAt: new Date().toISOString()
  }, CORE_TOOL_PRESENTATION_IDS.fileWrite, { operation })
}

function makeDiff(path: string, isNewFile: boolean): FileDiff {
  return {
    filePath: path,
    additions: 0,
    deletions: 0,
    diffHunks: [],
    status: 'written',
    isNewFile
  }
}

function makeCall(id: string, presentationId: string, options: Record<string, unknown>): ConversationItem {
  return withTestCorePresentation({ id, type: 'toolCall', status: 'completed', createdAt: new Date().toISOString() }, presentationId, options)
}

describe('formatToolGroupLabel', () => {
  it('names each kind of work once, in a fixed order, counting repeated edits of one file once', () => {
    const items = [
      makeCall('1', CORE_TOOL_PRESENTATION_IDS.shell, {}),
      makeCall('2', CORE_TOOL_PRESENTATION_IDS.readFile, { operation: 'read' }),
      makeItem('EditFile', '3', 'edit', 'src/a.ts'),
      makeCall('4', CORE_TOOL_PRESENTATION_IDS.web, { operation: 'search' }),
      makeItem('EditFile', '5', 'edit', 'src/b.ts'),
      makeCall('6', CORE_TOOL_PRESENTATION_IDS.shell, {})
    ]

    expect(formatToolGroupLabel(items, 'en', new Map())).toBe('Edited files, explored a file, ran commands, searched the web')
    expect(formatToolGroupLabel([
      makeItem('EditFile', '1', 'edit', 'src/a.ts'),
      makeItem('EditFile', '2', 'edit', 'src/a.ts')
    ], 'en', new Map())).toBe('Edited a file')
  })

  it('says created only when every written file is new', () => {
    const items = [
      makeItem('WriteFile', '1', 'write', 'src/new.ts'),
      makeItem('EditFile', '2', 'edit', 'src/new.ts')
    ]
    const itemDiffs = new Map<string, FileDiff>([['1', makeDiff('src/new.ts', true)]])

    expect(formatToolGroupLabel(items, 'en', itemDiffs)).toBe('Created a file')
    expect(formatToolGroupLabel([...items, makeItem('EditFile', '3', 'edit', 'src/a.ts')], 'en', itemDiffs)).toBe('Edited files')
  })
})

describe('Node REPL labels', () => {
  const repl = (
    id: string,
    surface?: string,
    title?: string,
    extra: Record<string, unknown> = {},
    itemOverrides: Partial<ConversationItem> = {}
  ): ConversationItem => ({
    id,
    type: 'mcpToolCall',
    status: 'completed',
    toolName: 'NodeReplJs',
    source: { kind: 'Mcp', sourceId: 'node_repl', sourceToolId: 'NodeReplJs' },
    arguments: { code: 'await tab.goto(url)', ...(title ? { title } : {}) },
    ...(surface ? { structuredResult: { surface, ...extra } } : {}),
    createdAt: new Date().toISOString(),
    ...itemOverrides
  })

  it('shows the run title, or what the run used, and names the surface in a group', () => {
    expect(formatCollapsedToolLabel(repl('1', 'browser', '  Open   the pricing page '), repl('1', 'browser', '  Open   the pricing page ').arguments, 'en'))
      .toBe('Open the pricing page')
    expect(formatCollapsedToolLabel(repl('2', 'computer'), repl('2', 'computer').arguments, 'en')).toBe('Used the computer')
    expect(formatCollapsedToolLabel(repl('3'), repl('3').arguments, 'en')).toBe('Ran JavaScript')
    expect(formatToolGroupLabel([repl('1', 'browser'), makeCall('2', CORE_TOOL_PRESENTATION_IDS.shell, {})], 'en', new Map()))
      .toBe('Used the browser, ran a command')
  })

  it('names a call by the surface returned in structuredResult', () => {
    const computer = repl('1', 'computer')

    expect(formatCollapsedToolLabel(computer, computer.arguments, 'en')).toBe('Used the computer')
    expect(formatToolGroupLabel([computer, repl('2', 'browser')], 'en', new Map())).toBe('Used the browser, used the computer')
  })

  it('names the external browser family when consistent and uses BrowserCursorGlyph as the browser fallback icon', () => {
    const edgeList = repl('1', 'browser', undefined, { browserBackend: 'extension', browserFamily: 'edge' })
    const edgePage = repl('2', 'browser', undefined, {
      browserBackend: 'extension',
      browserFamily: 'edge',
      pageUrl: 'https://docs.example.com/dashboard'
    })
    const chromePage = repl('3', 'browser', undefined, {
      browserBackend: 'extension',
      browserFamily: 'chrome',
      pageUrl: 'https://example.com/'
    })
    const iabCall = repl('4', 'browser', undefined, { browserBackend: 'iab' })
    const edgeFailed = repl('5', 'browser', undefined, {
      browserBackend: 'extension',
      browserFamily: 'edge',
      pageUrl: 'https://store.example.com/'
    }, { success: false })

    expect(formatCollapsedToolLabel(edgeList, edgeList.arguments, 'en')).toBe('Used Edge')
    expect(formatCollapsedToolLabel(edgeList, edgeList.arguments, 'zh-Hans')).toBe('使用了 Edge')
    expect(formatToolGroupLabel([edgeList, makeCall('s1', CORE_TOOL_PRESENTATION_IDS.readFile, { operation: 'read' })], 'en', new Map()))
      .toBe('Used Edge, explored a file')
    expect(formatToolGroupLabel([edgeList, chromePage], 'en', new Map())).toBe('Used the browser')
    expect(formatToolGroupLabel([edgeList, iabCall], 'en', new Map())).toBe('Used the browser')

    expect(getToolRowIcon(edgeList).icon).toBe(BrowserCursorGlyph)
    expect(getToolRowIcon(iabCall).icon).toBe(BrowserCursorGlyph)

    expect(getToolGroupIconItem([edgeList, edgePage])).toBe(edgePage)
    expect(getToolGroupIconItem([edgeFailed, edgeList])).toBe(edgeFailed)
    expect(getToolGroupIconItem([iabCall, edgeList])).toBe(edgeList)
  })
})

describe('getToolRowIcon and tool group icon parity', () => {
  it('uses message icons for SendMessage groups and side chat messages to main', () => {
    const toWorker: ConversationItem = {
      ...makeCall('m1', CORE_TOOL_PRESENTATION_IDS.subagent, { operation: 'sendMessage' }),
      arguments: { target: 'worker', message: 'check status' }
    }
    const toMain: ConversationItem = {
      ...makeCall('m2', CORE_TOOL_PRESENTATION_IDS.subagent, { operation: 'sendMessage' }),
      arguments: { target: 'main', message: 'ready' }
    }

    const iconItem = getToolGroupIconItem([toWorker])
    expect(iconItem).toBe(toWorker)
    expect(getToolRowIcon(iconItem!).icon).toBe(MessageSquare)
    expect(getToolRowIcon(toMain).icon).toBe(MessageSquareText)
  })

  it('uses terminal, search, and app window icons for WriteStdin, SearchTools, and MCP Apps', () => {
    const writeStdin = makeCall('s1', CORE_TOOL_PRESENTATION_IDS.shell, { operation: 'writeStdin' })
    const toolSearch = makeCall('t1', CORE_TOOL_PRESENTATION_IDS.deferredSearch, {})
    const mcpApp: ConversationItem = {
      id: 'a1',
      type: 'mcpToolCall',
      status: 'running',
      toolName: 'OpenWidget',
      mcpAppResourceUri: 'ui://acme/widget',
      createdAt: new Date().toISOString()
    }

    expect(getToolRowIcon(getToolGroupIconItem([writeStdin])!).icon).toBe(TerminalGlyph)
    expect(getToolRowIcon(getToolGroupIconItem([toolSearch])!).icon).toBe(Search)
    expect(getToolRowIcon(mcpApp).icon).toBe(AppWindow)
  })
})
