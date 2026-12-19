import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { LinkedChatSummary } from '../../shared/linkedChats'
import type { OwnedThreadRecord } from '../../shared/ownedThreads'
import {
  AWAY_THRESHOLD_MS,
  STARTUP_SETTLE_MS,
  STARTUP_WINDOW_MS,
  buildConductorProactiveSignal,
  createConductorProactiveController
} from '../components/conductor/conductorProactive'
import { loadLinkedChats } from '../stores/linkedChatsStore'
import { useOwnedThreadsStore } from '../stores/ownedThreadsStore'

vi.mock('../stores/linkedChatsStore', () => ({ loadLinkedChats: vi.fn(async () => []) }))

const NOW = Date.parse('2026-12-01T09:00:00Z')

function linkedChat(overrides: Partial<LinkedChatSummary> = {}): LinkedChatSummary {
  return {
    threadId: 't-1',
    projectId: 'p-1',
    projectName: 'p-1',
    workspacePath: '/p-1',
    title: 'Task',
    status: 'running',
    createdAt: '2026-11-28T00:00:00Z',
    ...overrides
  } as LinkedChatSummary
}

const conductorRecord = (overrides: Partial<OwnedThreadRecord> = {}): OwnedThreadRecord => ({
  pluginId: 'conductor',
  key: 'conductor',
  space: 'conductor',
  title: 'Conductor',
  threadId: 'conductor-1',
  workspacePath: '/chats',
  fingerprint: 'config',
  ...overrides
})

function installFixture() {
  useOwnedThreadsStore.getState().setRecords([conductorRecord()])
  const projectListeners = new Set<(project: { id: string; workspacePath: string }) => void>()
  const listRunningThreads = vi.fn(async () => ({
    activeThreads: [{ id: 't-active', projectId: 'repo', activeState: 'working' as const }],
    recentFinished: [] as { id: string; projectId: string; lastActiveAt: string }[]
  }))
  const startOwnedCheckIn = vi.fn(async () => ({ started: true, turnId: 'turn-1' }))
  const recordOwnedCheckIn = vi.fn(async (threadId: string, fingerprint: string) => {
    const current = useOwnedThreadsStore.getState().records.find((record) => record.threadId === threadId)
    return current ? { ...current, lastCheckIn: { checkedAt: new Date(Date.now()).toISOString(), fingerprint } } : null
  })
  ;(window as unknown as { api: unknown }).api = {
    threadTasks: {
      listRunningThreads,
      startOwnedCheckIn,
      recordOwnedCheckIn,
      onProjectConnected(listener: (project: { id: string; workspacePath: string }) => void) {
        projectListeners.add(listener)
        return () => projectListeners.delete(listener)
      }
    }
  }
  return {
    linked: vi.mocked(loadLinkedChats),
    listRunningThreads,
    startOwnedCheckIn,
    setPaused(paused: boolean) {
      const [record] = useOwnedThreadsStore.getState().records
      useOwnedThreadsStore.getState().setRecords([{ ...record!, paused: paused || undefined }])
    },
    emitProjectConnected(id = 'repo') {
      for (const listener of projectListeners) listener({ id, workspacePath: `/${id}` })
    }
  }
}

async function awayAndBack(): Promise<void> {
  window.dispatchEvent(new Event('blur'))
  await vi.advanceTimersByTimeAsync(AWAY_THRESHOLD_MS + 1_000)
  window.dispatchEvent(new Event('focus'))
  await vi.advanceTimersByTimeAsync(0)
}

describe('conductor proactive check-in', () => {
  beforeEach(() => {
    vi.mocked(loadLinkedChats).mockReset().mockResolvedValue([])
  })

  afterEach(() => {
    vi.useRealTimers()
    useOwnedThreadsStore.getState().setRecords([])
  })

  it('flags only unfollowed active chats and newly finished unfollowed chats', () => {
    expect(buildConductorProactiveSignal([], []).noteworthy).toBe(false)

    expect(buildConductorProactiveSignal(
      [{ id: 't-1', projectId: 'p-1', activeState: 'working' }], []
    ).noteworthy).toBe(true)

    expect(buildConductorProactiveSignal(
      [{ id: 't-1', projectId: 'p-1', activeState: 'needsUser' }],
      [linkedChat({ status: 'waitingForInput' })]
    ).noteworthy).toBe(false)

    expect(buildConductorProactiveSignal(
      [],
      [linkedChat({ status: 'completed', unread: true }), linkedChat({ threadId: 't-2', status: 'failed', unread: true })]
    ).noteworthy).toBe(false)

    const finished = buildConductorProactiveSignal(
      [], [], [{ id: 't-done', projectId: 'repo', lastActiveAt: '2026-11-28T13:00:00Z' }]
    )
    expect(finished.noteworthy).toBe(true)
    expect(buildConductorProactiveSignal(
      [], [], [{ id: 't-done', projectId: 'repo', lastActiveAt: '2026-11-28T13:00:00Z' }]
    ).fingerprint).toBe(finished.fingerprint)
  })

  it('runs the startup check once per launch even when the renderer starts it again', async () => {
    vi.useFakeTimers({ now: NOW })
    const fixture = installFixture()

    const first = createConductorProactiveController({ launchedAtMs: NOW })
    const stopFirst = first.start()
    fixture.emitProjectConnected('repo')
    await vi.advanceTimersByTimeAsync(STARTUP_SETTLE_MS)
    expect(fixture.startOwnedCheckIn).toHaveBeenCalledTimes(1)
    stopFirst()

    const second = createConductorProactiveController({ launchedAtMs: NOW })
    const stopSecond = second.start()
    fixture.emitProjectConnected('repo')
    await vi.advanceTimersByTimeAsync(STARTUP_SETTLE_MS)
    expect(fixture.listRunningThreads).toHaveBeenCalledTimes(1)
    expect(fixture.startOwnedCheckIn).toHaveBeenCalledTimes(1)
    stopSecond()
  })

  it('stays silent when nothing changed since the last recorded check', async () => {
    vi.useFakeTimers({ now: NOW })
    const fixture = installFixture()
    const controller = createConductorProactiveController({ launchedAtMs: NOW - STARTUP_WINDOW_MS * 2 })
    const stop = controller.start()

    expect(await controller.runCheckIn('resume', 'conductor-1')).toBe(true)
    expect(await controller.runCheckIn('resume', 'conductor-1')).toBe(false)

    fixture.linked.mockResolvedValue([linkedChat({ threadId: 't-active', projectId: 'repo', status: 'completed', unread: true })])
    fixture.listRunningThreads.mockResolvedValue({ activeThreads: [], recentFinished: [] })
    expect(await controller.runCheckIn('resume', 'conductor-1')).toBe(false)
    expect(fixture.startOwnedCheckIn).toHaveBeenCalledTimes(1)

    fixture.listRunningThreads.mockResolvedValue({
      activeThreads: [],
      recentFinished: [{ id: 't-new', projectId: 'repo', lastActiveAt: '2026-12-01T09:00:00Z' }]
    })
    expect(await controller.runCheckIn('resume', 'conductor-1')).toBe(true)
    expect(fixture.startOwnedCheckIn).toHaveBeenCalledTimes(2)
    stop()
  })

  it('checks in on return after being away and never while paused', async () => {
    vi.useFakeTimers({ now: NOW })
    const fixture = installFixture()
    const controller = createConductorProactiveController({ launchedAtMs: NOW - STARTUP_WINDOW_MS * 2 })
    const stop = controller.start()

    fixture.setPaused(true)
    await awayAndBack()
    expect(fixture.startOwnedCheckIn).not.toHaveBeenCalled()

    fixture.setPaused(false)
    await awayAndBack()
    expect(fixture.startOwnedCheckIn).toHaveBeenCalledTimes(1)
    stop()
  })

  it('checks each space in its own projects and leaves those projects out for the conductor of all projects', async () => {
    vi.useFakeTimers({ now: NOW })
    const fixture = installFixture()
    const all = conductorRecord({ scope: { name: 'Conductor', projectIds: [], instructions: 'Review changes.' } })
    const space = (projectIds: string[], paused?: boolean) => conductorRecord({
      key: 'space:a', title: 'Launch', threadId: 'space-1', scope: { name: 'Launch', projectIds }, ...(paused ? { paused } : {})
    })
    const started = () => fixture.startOwnedCheckIn.mock.calls.splice(0).map(([request]) => (request as { threadId: string }).threadId)
    const controller = createConductorProactiveController({ launchedAtMs: NOW - STARTUP_WINDOW_MS * 2 })
    const stop = controller.start()

    useOwnedThreadsStore.getState().setRecords([all, space(['repo'])])
    await awayAndBack()
    expect(started()).toEqual(['space-1'])

    useOwnedThreadsStore.getState().setRecords([all, space(['other'])])
    await awayAndBack()
    expect(started()).toEqual(['conductor-1'])

    useOwnedThreadsStore.getState().setRecords([all, space(['repo'], true)])
    await awayAndBack()
    expect(started()).toEqual(['conductor-1'])
    stop()
  })

  it('treats a chat another conductor follows as no news', async () => {
    vi.useFakeTimers({ now: NOW })
    const fixture = installFixture()
    useOwnedThreadsStore.getState().setRecords([
      conductorRecord(),
      conductorRecord({ key: 'space:a', title: 'Launch', threadId: 'space-1', scope: { name: 'Launch', projectIds: ['repo'] } })
    ])
    fixture.linked.mockImplementation(async (threadId) =>
      threadId === 'conductor-1' ? [linkedChat({ threadId: 't-active', projectId: 'repo' })] : [])
    const controller = createConductorProactiveController({ launchedAtMs: NOW - STARTUP_WINDOW_MS * 2 })

    expect(await controller.runCheckIn('resume', 'space-1')).toBe(false)
    expect(fixture.startOwnedCheckIn).not.toHaveBeenCalled()
  })
})
