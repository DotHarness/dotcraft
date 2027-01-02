import { afterEach, describe, expect, it } from 'vitest'
import { MEADOW_PNG } from '../demo/images'
import { createStudio } from '../demo/seed'
import { createHarness, waitFor, type Harness } from '../test/harness'
import { EMPTY_DRAFT, plainMessage } from './draft'
import { persistable } from './state'
import { offersPlanMode } from './threadConfig'
import { buildTranscript } from './transcript'
import { runningTurnChanges, turnChanges } from './turnChanges'
import type { ImageSource } from './userSegments'

const harnesses: Harness[] = []

afterEach(() => {
  for (const harness of harnesses.splice(0)) harness.session.dispose()
})

async function connected() {
  const computer = createStudio(new Date())
  computer.streamDelayMs = 1
  const harness = createHarness([computer])
  harnesses.push(harness)
  const state = () => harness.computerState()
  await harness.session.boot()
  await waitFor(() => state().link === 'online' && !state().syncing)
  const opened = async (title: string) => {
    const key = Object.values(state().chats).find((chat) => chat.title === title)!.key
    harness.link().openChat(key)
    await waitFor(() => state().details[key]?.loading === false)
    return key
  }
  const projectId = (name: string) => state().projects.find((project) => project.name === name)!.id
  return { computer, harness, state, opened, projectId }
}

describe('context usage', () => {
  it('starts from the thread snapshot, stays empty without one, and follows usage deltas', async () => {
    const { harness, state, opened } = await connected()
    const running = await opened('Fix the flaky turn-diff test')
    expect(state().details[running].context).toEqual({ tokens: 244_000, contextWindow: 400_000, percentLeft: 0.39 })
    const plan = await opened('Plan the phone pairing flow')
    expect(state().details[plan].context).toBeNull()

    const release = await opened('Explain the release script')
    const before = state().details[release].context!.tokens
    await harness.link().send(release, plainMessage('More detail, please.'))
    await waitFor(() => (state().details[release].context?.tokens ?? 0) > before)
    expect(state().details[release].context!.percentLeft).toBeCloseTo(1 - state().details[release].context!.tokens / 400_000, 6)
  })
})

describe('changes', () => {
  it('hydrates only the requested edit pairs once and retains them across a new summary', async () => {
    const { harness, computer, state, opened } = await connected()
    const title = 'Rename the settings segments'
    const { thread } = computer.thread(Object.values(state().chats).find((chat) => chat.title === title)!.threadId)
    const turn = thread.turns.at(-1)!
    thread.turns.push({ ...turn, id: 'later' })
    const key = await opened(title)
    const history = () => state().details[key].history
    const changes = () => turnChanges(history(), turn.id, null)!
    const reads = () => computer.calls.filter((call) => call.method === 'thread/items/read').map((call) => call.params)
    const summary = history()
    const edits = summary.items.filter((item) => item.turnId === turn.id && item.payload.toolName === 'EditFile' && item.type === 'toolCall')
    expect(changes()).toMatchObject({ added: 10, removed: 6, files: [{ truncated: false, hunks: [] }, { truncated: false, hunks: [] }] })
    expect(reads()).toEqual([])

    const load = () => harness.link().loadChangeDetails(key, changes().turnIds)
    await Promise.all([load(), load()])
    expect(history().turns).toEqual(summary.turns)
    expect(history().items.map((item) => item.id)).toEqual(summary.items.map((item) => item.id))
    harness.link().closeChat(key)
    await opened(title)
    expect(changes().files.map((file) => file.hunks.length)).toEqual([1, 1])
    await load()
    expect(reads()).toEqual([{ threadId: thread.id, turnId: turn.id, callIds: edits.map((item) => item.payload.callId) }])
    expect(computer.calls.some((call) => call.method === 'thread/items/list')).toBe(false)
  })

  it('keeps failed details retryable without classifying a missing diff as too large', async () => {
    const { harness, computer, state, opened } = await connected()
    const title = 'Rename the settings segments'
    const { thread } = computer.thread(Object.values(state().chats).find((chat) => chat.title === title)!.threadId)
    const turn = thread.turns.at(-1)!
    thread.turns.push({ ...turn, id: 'later' })
    const key = await opened(title)
    const file = () => turnChanges(state().details[key].history, turn.id, null)!.files[0]
    computer.failingMethods.add('thread/items/read')
    await expect(harness.link().loadChangeDetails(key, [turn.id])).rejects.toThrow()
    expect(file()).toMatchObject({ diffDeferred: true, truncated: false, hunks: [] })
    computer.failingMethods.delete('thread/items/read')
    await harness.link().loadChangeDetails(key, [turn.id])
    expect(file().diffDeferred).toBe(false)
    expect(file().hunks.length).toBeGreaterThan(0)
  })

  it('bounds targeted reads and leaves a newer live result intact', async () => {
    const { harness, computer, state, opened } = await connected()
    const title = 'Explain the release script'
    const { thread } = computer.thread(Object.values(state().chats).find((chat) => chat.title === title)!.threadId)
    const turnId = 'many-edits'
    thread.turns.unshift({ ...thread.turns[0], id: turnId })
    const callIds = Array.from({ length: 101 }, (_, i) => `edit-${i}`)
    const results = callIds.map((callId) => {
      const path = `${callId}.ts`
      computer.addItem(thread, turnId, 'toolCall', { callId, arguments: { path } })
      const changes = [{ path, kind: 'update', additions: 1, deletions: 0, truncated: true }]
      return computer.addItem(thread, turnId, 'toolResult', { callId, structuredContent: { kind: 'fileChange', changes } })
    })
    const key = await opened(title)
    const load = harness.link().loadChangeDetails(key, [turnId])
    const changes = [{ path: 'edit-0.ts', kind: 'update', additions: 5, deletions: 1 }]
    const item = { ...results[0], payload: { callId: callIds[0], structuredContent: { kind: 'fileChange', changes } } }
    harness.link().store.dispatch({ type: 'history', key, event: { kind: 'item', item } })
    await load
    const batches = computer.calls.filter((call) => call.method === 'thread/items/read').map((call) => call.params.callIds)
    expect(batches).toEqual([callIds.slice(0, 100), callIds.slice(100)])
    const history = state().details[key].history
    expect(turnChanges(history, turnId, null)).toMatchObject({ added: 105, removed: 1 })
    expect(history.items.find((entry) => entry.turnId === turnId && entry.type === 'toolCall')?.payload.arguments).toEqual({ path: 'edit-0.ts' })
  })

  it('rebuilds a reopened finished turn from recorded file changes and takes a running turn from its live diff', async () => {
    const { state, opened } = await connected()
    const done = await opened('Rename the settings segments')
    expect(Object.keys(state().details[done].history.diffs ?? {})).toEqual([state().details[done].history.turns.at(-1)!.id])
    expect(runningTurnChanges(state().details[done].history, state().details[done].workspacePath)).toBeNull()
    const reply = buildTranscript(state().details[done].history, state().details[done].workspacePath).at(-1)
    expect(reply?.kind === 'assistant' && reply.changes[0]?.files.map((file) => [file.path, file.added, file.removed])).toEqual([
      ['locales/de.ts', 4, 4],
      ['src/settings/SegmentedControl.tsx', 6, 2],
    ])

    const running = await opened('Fix the flaky turn-diff test')
    await waitFor(() => Object.keys(state().details[running].history.diffs ?? {}).length > 0)
    const live = runningTurnChanges(state().details[running].history, state().details[running].workspacePath)
    expect(live).toMatchObject({ added: 42, removed: 8 })
    expect(live?.files.map((file) => file.path)).toEqual(['src/turnDiffStore.ts', 'src/turnDiff.test.ts', 'src/snapshotWriter.ts'])
  })
})

describe('chat folders', () => {
  it('identifies Chats by kind rather than by name', async () => {
    const computer = createStudio(new Date())
    computer.projects.find((project) => project.name === 'dotcraft')!.name = 'Chats'
    const harness = createHarness([computer])
    harnesses.push(harness)
    await harness.session.boot()
    await waitFor(() => harness.computerState().link === 'online')
    const chats = computer.projects.find((project) => project.kind === 'chats')!
    expect(harness.computerState().projects.filter((project) => project.isChats).map((project) => project.id)).toEqual([chats.id])
  })

  it('keeps the folder a chat runs in apart from its workspace', async () => {
    const { computer, state, opened } = await connected()
    const title = 'Rename the settings segments'
    const { thread } = computer.thread(Object.values(state().chats).find((chat) => chat.title === title)!.threadId)
    thread.cwd = 'D:/Projects/dotcraft/chat-folder'
    const key = await opened(title)
    expect(state().details[key]).toMatchObject({
      workspacePath: 'D:/Projects/dotcraft',
      effectiveWorkspacePath: 'D:/Projects/dotcraft/chat-folder',
    })
  })
})

describe('files and usage', () => {
  it('reads a file from the computer and reports a file over the read limit', async () => {
    const { harness, projectId } = await connected()
    const project = projectId('dotcraft')
    expect(atob(await harness.link().readFile(project, 'D:/Projects/dotcraft/scripts/release.ps1'))).toMatch(/^param\(/)
    await expect(harness.link().readFile(project, 'D:/Projects/dotcraft/artifacts/release/publish.log')).rejects.toMatchObject({
      data: { code: 'FileTooLarge' },
    })
  })

  it('loads account usage windows for the default provider and per selected provider', async () => {
    const { harness, state, projectId } = await connected()
    const project = projectId('dotcraft')
    await harness.link().loadUsage(project, null)
    await harness.link().loadUsage(project, 'local')
    const usage = state().models[project].usage
    expect(usage.studio?.windows.map((window) => [window.seconds, window.percentLeft])).toEqual([
      [18_000, 73],
      [604_800, 91],
    ])
    expect(usage.studio?.balances).toEqual([])
    expect(usage.local).toEqual({ windows: [], balances: [], limitReachedKind: null })
  })
})

describe('sent photos', () => {
  it('shows a photo as soon as it is sent, then as the file it was uploaded to on the computer', async () => {
    const { harness, state, opened } = await connected()
    const key = await opened('Explain the release script')
    const url = `data:image/png;base64,${MEADOW_PNG}`
    const echoed: ImageSource[][] = []
    const unsubscribe = harness.session.store.subscribe(() => {
      for (const entry of buildTranscript(state().details[key].history)) {
        if (entry.kind === 'user' && entry.id.startsWith('echo-')) echoed.push(entry.images)
      }
    })
    await harness.link().send(key, { ...EMPTY_DRAFT, text: 'Like this', photos: [{ id: 'p1', dataUrl: url }] })
    unsubscribe()
    expect(echoed[0]).toEqual([{ uri: url }])

    await waitFor(() => state().chats[key].runtime?.running === false)
    const sent = buildTranscript(state().details[key].history).filter((entry) => entry.kind === 'user').at(-1)
    expect(sent).toMatchObject({ kind: 'user', text: 'Like this', images: [{ path: expect.stringMatching(/[\/]\.craft[\/]attachments[\/]images[\/][^\/]+\.png$/) }] })

    const stored = persistable(harness.session.store.getState()).computers[harness.computerState().computer.id].details[key].history.items.filter((item) => item.type === 'userMessage').at(-1)
    expect(stored?.payload.nativeInputParts).toMatchObject([{ type: 'text', text: 'Like this' }, { type: 'localImage', mimeType: 'image/png' }])
  })

  it('reads photos from the history of a reopened chat', async () => {
    const { state, opened } = await connected()
    const key = await opened('Rename the settings segments')
    const [user] = buildTranscript(state().details[key].history)
    expect(user).toMatchObject({ kind: 'user', images: [{ uri: `data:image/png;base64,${MEADOW_PNG}` }, { uri: `data:image/png;base64,${MEADOW_PNG}` }] })
  })
})

describe('agent profiles', () => {
  it('offers Plan mode only to chats that do not run an Agent Profile', async () => {
    const { state, opened } = await connected()
    const review = await opened('Review the phone pairing PR')
    const release = await opened('Explain the release script')
    expect(offersPlanMode(state().details[review].config, state().chats[review].profileId)).toBe(false)
    expect(offersPlanMode(state().details[release].config, state().chats[release].profileId)).toBe(true)
    expect(offersPlanMode({ agentProfileId: 'reviewer' }, null)).toBe(false)
  })
})

describe('history pages', () => {
  it('opens a long chat on summaries of its newest turns and reads older pages back to the first turn', async () => {
    const computer = createStudio(new Date())
    computer.streamDelayMs = 1
    const thread = computer.projects.flatMap((project) => project.threads).find((candidate) => candidate.displayName === 'Rename the settings segments')!
    const older = Array.from({ length: 8 }, (_, index) => ({
      id: 'old-' + index,
      threadId: thread.id,
      status: 'completed' as const,
      startedAt: '2026-09-01T08:00:00Z',
      completedAt: '2026-09-01T08:01:00Z',
    }))
    thread.turns.unshift(...older)
    thread.items.unshift(
      ...older.flatMap((turn, index) => [
        { id: turn.id + '-ask', turnId: turn.id, type: 'userMessage', status: 'completed', payload: { text: 'Question ' + index }, createdAt: turn.startedAt, completedAt: turn.startedAt },
        { id: turn.id + '-reply', turnId: turn.id, type: 'agentMessage', status: 'completed', payload: { text: 'Answer ' + index, phase: 'final' }, createdAt: turn.startedAt, completedAt: turn.startedAt },
      ]),
    )
    const harness = createHarness([computer])
    harnesses.push(harness)
    const state = () => harness.computerState()
    await harness.session.boot()
    await waitFor(() => state().link === 'online' && !state().syncing)
    const key = Object.values(state().chats).find((chat) => chat.title === 'Rename the settings segments')!.key
    harness.link().openChat(key)
    await waitFor(() => state().details[key]?.loading === false)

    const loaded = () => state().details[key].history
    expect(loaded().turns).toHaveLength(5)
    expect(loaded().olderCursor).toBeTruthy()
    for (const turn of loaded().turns) {
      const all = thread.items.filter((item) => item.turnId === turn.id).length
      if (turn.summary) expect(turn.summary.itemCount).toBe(all)
      else expect(loaded().items.filter((item) => item.turnId === turn.id)).toHaveLength(all)
    }

    await harness.link().loadOlder(key)
    await harness.link().loadOlder(key)
    expect(loaded().turns.map((turn) => turn.id)).toEqual(thread.turns.map((turn) => turn.id))
    expect(loaded().olderCursor).toBeNull()
    expect(state().details[key].loadingOlder).toBe(false)
  })

  it('loads the work of a summarized turn in place', async () => {
    const computer = createStudio(new Date())
    computer.streamDelayMs = 1
    const thread = computer.projects.flatMap((project) => project.threads).find((candidate) => candidate.displayName === 'Rename the settings segments')!
    const harness = createHarness([computer])
    harnesses.push(harness)
    const state = () => harness.computerState()
    await harness.session.boot()
    await waitFor(() => state().link === 'online' && !state().syncing)
    const key = Object.values(state().chats).find((chat) => chat.title === 'Rename the settings segments')!.key
    harness.link().openChat(key)
    await waitFor(() => state().details[key]?.loading === false)

    const history = () => state().details[key].history
    const summarized = history().turns.find((turn) => turn.summary && turn.summary.itemCount > history().items.filter((item) => item.turnId === turn.id).length)
    expect(summarized).toBeDefined()
    const order = history().turns.map((turn) => turn.id)

    await harness.link().loadTurnItems(key, summarized!.id)

    expect(history().turns.find((turn) => turn.id === summarized!.id)?.summary).toBeUndefined()
    expect(history().items.filter((item) => item.turnId === summarized!.id).map((item) => item.id)).toEqual(
      thread.items.filter((item) => item.turnId === summarized!.id).map((item) => item.id),
    )
    const turnOrder = history().items.map((item) => item.turnId).filter((turnId, index, all) => all.indexOf(turnId) === index)
    expect(turnOrder).toEqual(order.filter((turnId) => turnOrder.includes(turnId)))
    expect(computer.calls.some((call) =>
      call.method === 'thread/items/list'
      && (call.params.deferOutput as { commandExecution?: boolean; mcpToolCall?: boolean } | undefined)?.commandExecution === true
      && (call.params.deferOutput as { commandExecution?: boolean; mcpToolCall?: boolean } | undefined)?.mcpToolCall === true
    )).toBe(true)
  })

  it('hydrates a deferred tool item through thread/items/read on demand', async () => {
    const computer = createStudio(new Date())
    computer.streamDelayMs = 1
    const thread = computer.projects.flatMap((project) => project.threads).find((candidate) => candidate.displayName === 'Rename the settings segments')!
    const targetTurn = thread.turns[0]
    thread.items.push({
      id: 'deferred-cmd',
      turnId: targetTurn.id,
      type: 'commandExecution',
      status: 'completed',
      payload: { callId: 'call-deferred-cmd', command: 'dotnet test', status: 'completed', exitCode: 0, aggregatedOutput: 'full hydrated output' },
      createdAt: targetTurn.startedAt,
      completedAt: targetTurn.startedAt,
    })
    const harness = createHarness([computer])
    harnesses.push(harness)
    const state = () => harness.computerState()
    await harness.session.boot()
    await waitFor(() => state().link === 'online' && !state().syncing)
    const key = Object.values(state().chats).find((chat) => chat.title === 'Rename the settings segments')!.key
    harness.link().openChat(key)
    await waitFor(() => state().details[key]?.loading === false)
    await harness.link().loadTurnItems(key, targetTurn.id)
    const deferred = state().details[key].history.items.find((entry) => entry.id === 'deferred-cmd')
    expect(deferred?.outputDeferred).toBe(true)
    expect(deferred?.payload.aggregatedOutput).toBe('')

    await harness.link().loadItemDetail(key, targetTurn.id, { itemId: 'deferred-cmd', callId: 'call-deferred-cmd' })

    const hydrated = state().details[key].history.items.find((entry) => entry.id === 'deferred-cmd')
    expect(hydrated?.outputDeferred).toBeUndefined()
    expect(hydrated?.payload.aggregatedOutput).toBe('full hydrated output')
    expect(computer.calls.some((call) =>
      call.method === 'thread/items/read'
      && call.params.turnId === targetTurn.id
      && Array.isArray(call.params.callIds)
      && call.params.callIds.includes('call-deferred-cmd')
    )).toBe(true)
  })
})
