import { afterEach, describe, expect, it, vi } from 'vitest'
import type { DesktopPluginHost, DesktopPluginLinkedChat, DesktopPluginOwnedThread } from '@dotcraft/plugin'
import {
  AWAY_THRESHOLD_MS,
  STARTUP_SETTLE_MS,
  STARTUP_WINDOW_MS,
  buildConductorProactiveSignal,
  createConductorProactiveController
} from './conductor-proactive'

const NOW = Date.parse('2026-12-01T09:00:00Z')

function linkedChat(overrides: Partial<DesktopPluginLinkedChat> = {}): DesktopPluginLinkedChat {
  return {
    threadId: 't-1',
    projectId: 'p-1',
    projectName: 'p-1',
    workspacePath: '/p-1',
    title: 'Task',
    state: 'working',
    unread: false,
    createdAt: '2026-11-28T00:00:00Z',
    ...overrides
  }
}

function createMockHost(initialConductor: DesktopPluginOwnedThread | null) {
  let conductor = initialConductor
  const projectListeners = new Set<(project: { id: string; workspacePath: string }) => void>()
  const listRunningThreads = vi.fn(async () => ({
    activeThreads: [{ id: 't-active', projectId: 'repo', activeState: 'working' as const }],
    recentFinished: [] as { id: string; projectId: string; lastActiveAt: string }[]
  }))
  const linked = vi.fn(async (): Promise<readonly DesktopPluginLinkedChat[]> => [])
  const startBackgroundCheckIn = vi.fn(async () => ({ started: true, turnId: 'turn-1' }))
  const recordCheckIn = vi.fn(async (_key: string, fingerprint: string) => {
    if (!conductor) return null
    conductor = { ...conductor, lastCheckIn: { checkedAt: new Date(Date.now()).toISOString(), fingerprint } }
    return conductor
  })

  const host = {
    environment: { locale: 'en' },
    threads: {
      findOwned: () => conductor,
      linked,
      listRunningThreads,
      startBackgroundCheckIn,
      recordCheckIn
    },
    workspaces: {
      onProjectConnected(listener: (project: { id: string; workspacePath: string }) => void) {
        projectListeners.add(listener)
        return () => projectListeners.delete(listener)
      }
    }
  } as unknown as DesktopPluginHost

  return {
    host,
    linked,
    listRunningThreads,
    startBackgroundCheckIn,
    setPaused(paused: boolean) {
      if (conductor) conductor = { ...conductor, paused: paused || undefined }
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
  afterEach(() => {
    vi.useRealTimers()
  })

  it('flags only unfollowed active chats and newly finished unfollowed chats', () => {
    expect(buildConductorProactiveSignal([], [], 'conductor-1').noteworthy).toBe(false)

    expect(buildConductorProactiveSignal(
      [{ id: 't-1', projectId: 'p-1', activeState: 'working' }], [], 'conductor-1'
    ).noteworthy).toBe(true)

    expect(buildConductorProactiveSignal(
      [{ id: 't-1', projectId: 'p-1', activeState: 'needsUser' }],
      [linkedChat({ state: 'waiting' })],
      'conductor-1'
    ).noteworthy).toBe(false)

    expect(buildConductorProactiveSignal(
      [],
      [linkedChat({ state: 'done', unread: true }), linkedChat({ threadId: 't-2', state: 'failed', unread: true })],
      'conductor-1'
    ).noteworthy).toBe(false)

    const finished = buildConductorProactiveSignal(
      [], [], 'conductor-1', [{ id: 't-done', projectId: 'repo', lastActiveAt: '2026-11-28T13:00:00Z' }]
    )
    expect(finished.noteworthy).toBe(true)
    expect(buildConductorProactiveSignal(
      [], [], 'conductor-1', [{ id: 't-done', projectId: 'repo', lastActiveAt: '2026-11-28T13:00:00Z' }]
    ).fingerprint).toBe(finished.fingerprint)

    expect(buildConductorProactiveSignal(
      [], [], 'conductor-1', [{ id: 'conductor-1', projectId: 'chats', lastActiveAt: '2026-11-28T13:00:00Z' }]
    ).noteworthy).toBe(false)
  })

  it('runs the startup check once per launch even when the extension activates again', async () => {
    vi.useFakeTimers({ now: NOW })
    const fixture = createMockHost({ threadId: 'conductor-1', workspacePath: '/chats' })

    const first = createConductorProactiveController(fixture.host, { launchedAtMs: NOW })
    const stopFirst = first.start()
    fixture.emitProjectConnected('repo')
    await vi.advanceTimersByTimeAsync(STARTUP_SETTLE_MS)
    expect(fixture.startBackgroundCheckIn).toHaveBeenCalledTimes(1)
    stopFirst()

    // Leaving for a remote project and coming back activates the extension again in the same launch.
    const second = createConductorProactiveController(fixture.host, { launchedAtMs: NOW })
    const stopSecond = second.start()
    fixture.emitProjectConnected('repo')
    await vi.advanceTimersByTimeAsync(STARTUP_SETTLE_MS)
    expect(fixture.listRunningThreads).toHaveBeenCalledTimes(1)
    expect(fixture.startBackgroundCheckIn).toHaveBeenCalledTimes(1)
    stopSecond()
  })

  it('stays silent when nothing changed since the last recorded check', async () => {
    vi.useFakeTimers({ now: NOW })
    const fixture = createMockHost({ threadId: 'conductor-1', workspacePath: '/chats' })
    const controller = createConductorProactiveController(fixture.host, { launchedAtMs: NOW - STARTUP_WINDOW_MS * 2 })
    const stop = controller.start()

    expect(await controller.runCheckIn('resume')).toBe(true)
    expect(await controller.runCheckIn('resume')).toBe(false)

    fixture.linked.mockResolvedValue([linkedChat({ threadId: 't-active', projectId: 'repo', state: 'done', unread: true })])
    fixture.listRunningThreads.mockResolvedValue({ activeThreads: [], recentFinished: [] })
    expect(await controller.runCheckIn('resume')).toBe(false)
    expect(fixture.startBackgroundCheckIn).toHaveBeenCalledTimes(1)

    fixture.listRunningThreads.mockResolvedValue({
      activeThreads: [],
      recentFinished: [{ id: 't-new', projectId: 'repo', lastActiveAt: '2026-12-01T09:00:00Z' }]
    })
    expect(await controller.runCheckIn('resume')).toBe(true)
    expect(fixture.startBackgroundCheckIn).toHaveBeenCalledTimes(2)
    stop()
  })

  it('checks in on return after being away and never while paused', async () => {
    vi.useFakeTimers({ now: NOW })
    const fixture = createMockHost({ threadId: 'conductor-1', workspacePath: '/chats' })
    const controller = createConductorProactiveController(fixture.host, { launchedAtMs: NOW - STARTUP_WINDOW_MS * 2 })
    const stop = controller.start()

    fixture.setPaused(true)
    await awayAndBack()
    expect(fixture.startBackgroundCheckIn).not.toHaveBeenCalled()

    fixture.setPaused(false)
    await awayAndBack()
    expect(fixture.startBackgroundCheckIn).toHaveBeenCalledTimes(1)
    stop()
  })
})
