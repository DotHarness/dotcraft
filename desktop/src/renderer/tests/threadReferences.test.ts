import { describe, expect, it } from 'vitest'
import { buildComposerInputParts } from '../utils/composeInputParts'
import { buildComposerHistory } from '../utils/composerHistory'
import { parseUserMessageSegments } from '../components/conversation/parseUserMessageSegments'
import { createOptimisticUserMessage, projectInputParts } from '../utils/inputPresentation'
import { useWorkspaceProjectsStore } from '../stores/workspaceProjectsStore'
import { replaceInlineEditText } from '../utils/inlineMessageEdit'
import type { ConversationTurn } from '../types/conversation'

const segments = [
  { type: 'text' as const, value: 'Compare ' },
  { type: 'thread' as const, threadId: 'thread_a', title: 'Fix [login]' },
  { type: 'text' as const, value: ' with ' },
  { type: 'thread' as const, threadId: 'thread_b', title: 'Retry' },
  { type: 'text' as const, value: ' and ' },
  { type: 'thread' as const, threadId: 'thread_a', title: 'Fix [login]' }
]

describe('thread references', () => {
  it('sends each mention inline and every referenced thread once in a threadReferences context', () => {
    const { inputParts } = buildComposerInputParts({ text: '', segments })

    const contexts = inputParts.filter((part) => part.type === 'contextRef')
    expect(contexts).toHaveLength(1)
    const context = contexts[0]!.context
    expect(context.kind).toBe('threadReferences')
    const block = context.kind === 'threadReferences' ? context.text : ''
    expect(JSON.parse(block.split('\n').at(-1)!)).toEqual([{ threadId: 'thread_a' }, { threadId: 'thread_b' }])
    expect(block).toContain('`ReadThread`')
    expect(inputParts.filter((part) => part.type === 'text').map((part) => part.text).join('')).toBe(
      'Compare [@Fix [login\\]](thread://thread_a) with [@Retry](thread://thread_b) and [@Fix [login\\]](thread://thread_a)'
    )
  })

  it('leaves the thread being sent to out of the reference block', () => {
    const referencesTo = (threadId: string, mentions: typeof segments) => buildComposerInputParts({ text: '', threadId, segments: mentions })
      .inputParts.filter((part) => part.type === 'contextRef')

    const [context] = referencesTo('thread_a', segments)
    expect(context?.context.kind === 'threadReferences' && JSON.parse(context.context.text.split('\n').at(-1)!))
      .toEqual([{ threadId: 'thread_b' }])
    expect(referencesTo('thread_a', segments.slice(0, 2))).toEqual([])
  })

  it('shows sent mentions as thread chips and never surfaces the reference block', () => {
    const { inputParts } = buildComposerInputParts({ text: '', segments })
    const projected = projectInputParts(inputParts)

    expect(projected.contexts).toEqual([])
    const text = projected.parts.map((part) => (part.type === 'text' ? part.text : '')).join('')
    expect(parseUserMessageSegments(text).filter((segment) => segment.type === 'threadRef')).toEqual([
      { type: 'threadRef', threadId: 'thread_a', title: 'Fix [login]' },
      { type: 'threadRef', threadId: 'thread_b', title: 'Retry' },
      { type: 'threadRef', threadId: 'thread_a', title: 'Fix [login]' }
    ])
  })

  it('restores the chips from history without the reference block', () => {
    const { inputParts } = buildComposerInputParts({ text: '', segments })
    const turn: ConversationTurn = {
      id: 'turn',
      threadId: 'thread_c',
      status: 'completed',
      startedAt: '2026-09-26T00:00:00Z',
      items: [createOptimisticUserMessage(inputParts, '', 'message')]
    }

    const [entry] = buildComposerHistory([turn], 'thread_c')

    expect(entry!.segments).toEqual(segments)
    expect(entry!.contexts).toEqual([])
  })
})

describe('cross-project chat and project references', () => {
  it('distinguishes copied threads across projects when submitting and editing a message', () => {
    useWorkspaceProjectsStore.setState({ foregroundProjectId: '/app' })
    const remote = 'remote:device:computer:project'
    const { inputParts } = buildComposerInputParts({ text: '', threadId: 'current', segments: [
      { type: 'thread', threadId: 'copied', title: 'Local' },
      { type: 'thread', threadId: 'copied', title: 'Local again', projectId: '/APP/' },
      { type: 'thread', threadId: 'copied', title: 'Remote', projectId: remote },
      { type: 'thread', threadId: 'current', title: 'Self', projectId: '/app' },
      { type: 'thread', threadId: 'current', title: 'Remote copy', projectId: remote }
    ] })
    const text = inputParts.flatMap((part) => part.type === 'text' ? [part.text] : []).join('')
    const edited = replaceInlineEditText(inputParts, text, 'current')
    useWorkspaceProjectsStore.getState().reset()
    for (const input of [inputParts, edited]) {
      const context = input.find((part) => part.type === 'contextRef')?.context
      expect(context?.kind === 'threadReferences' && JSON.parse(context.text.split('\n').at(-1)!)).toEqual([
        { threadId: 'copied' }, { threadId: 'copied', project: remote }, { threadId: 'current', project: remote }
      ])
    }
  })

  it('preserves parentheses in project ids across submit, parse, and history', () => {
    const projectId = '/repos/api (copy)'
    const crossSegments = [
      { type: 'text' as const, value: 'Check ' },
      { type: 'thread' as const, threadId: 'thread_ext', title: 'Fix API', projectId }
    ]

    const { inputParts } = buildComposerInputParts({ text: '', segments: crossSegments })
    const contexts = inputParts.filter((part) => part.type === 'contextRef')
    expect(contexts).toHaveLength(1)
    const block = contexts[0]!.context.kind === 'threadReferences' ? contexts[0]!.context.text : ''
    expect(JSON.parse(block.split('\n').at(-1)!)).toEqual([{ threadId: 'thread_ext', project: projectId }])

    const projected = projectInputParts(inputParts)
    const text = projected.parts.map((part) => (part.type === 'text' ? part.text : '')).join('')
    expect(parseUserMessageSegments(text)).toEqual([
      { type: 'text', value: 'Check ' },
      { type: 'threadRef', threadId: 'thread_ext', title: 'Fix API', projectId }
    ])

    const turn: ConversationTurn = {
      id: 'turn_cross',
      threadId: 'thread_conductor',
      status: 'completed',
      startedAt: '2026-12-10T00:00:00Z',
      items: [createOptimisticUserMessage(inputParts, '', 'message')]
    }
    const [entry] = buildComposerHistory([turn], 'thread_conductor')
    expect(entry!.segments).toEqual(crossSegments)
  })

  it('sends project mentions inline with project reference context and round-trips through parse, history, and inline edit', () => {
    useWorkspaceProjectsStore.getState().setPayload({
      foregroundWorkspacePath: '/workspace/chats',
      secondaryLimit: 8,
      projects: [{
        projectId: '/repos/acme',
        kind: 'local',
        path: '/repos/acme',
        name: 'Acme',
        state: 'secondary',
        running: true,
        loaded: true,
        threadCount: 0,
        threads: [],
        pinned: true
      }]
    })

    const projSegments = [
      { type: 'text' as const, value: 'Run tests in ' },
      { type: 'project' as const, projectId: '/repos/acme', name: 'Acme' }
    ]
    const { inputParts } = buildComposerInputParts({ text: '', segments: projSegments })
    const contexts = inputParts.filter((part) => part.type === 'contextRef')
    expect(contexts).toHaveLength(1)
    const block = contexts[0]!.context.kind === 'threadReferences' ? contexts[0]!.context.text : ''
    expect(JSON.parse(block.split('\n').at(-1)!)).toEqual([
      { project: '/repos/acme', name: 'Acme', kind: 'local', running: true }
    ])

    const projected = projectInputParts(inputParts)
    expect(projected.contexts).toEqual([])
    const text = projected.parts.map((part) => (part.type === 'text' ? part.text : '')).join('')
    expect(parseUserMessageSegments(text)).toEqual([
      { type: 'text', value: 'Run tests in ' },
      { type: 'projectRef', projectId: '/repos/acme', name: 'Acme' }
    ])

    const turn: ConversationTurn = {
      id: 'turn_proj',
      threadId: 'thread_conductor',
      status: 'completed',
      startedAt: '2026-12-10T00:00:00Z',
      items: [createOptimisticUserMessage(inputParts, '', 'message')]
    }
    const [entry] = buildComposerHistory([turn], 'thread_conductor')
    expect(entry!.segments).toEqual(projSegments)

    const edited = replaceInlineEditText(inputParts, 'Check [@Acme](project://%2Frepos%2Facme) now', 'thread_conductor')
    const editedCtx = edited.find((part) => part.type === 'contextRef')
    expect(editedCtx?.type === 'contextRef' && editedCtx.context.kind === 'threadReferences' && editedCtx.context.text)
      .toContain('"project":"/repos/acme"')

    useWorkspaceProjectsStore.getState().reset()
  })
})
