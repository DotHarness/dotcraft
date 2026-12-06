// @vitest-environment jsdom
import { act, cleanup, renderHook } from '@testing-library/react'
import { afterEach, describe, expect, it, onTestFinished } from 'vitest'
import type { WorkspaceProjectSummary } from '../../shared/workspaceProjects'
import { useLinkedChatsStore } from '../stores/linkedChatsStore'
import { useOwnedThreadsStore } from '../stores/ownedThreadsStore'
import { beginPendingThreadArchive, endPendingThreadArchive } from '../stores/pendingThreadArchives'
import { leaveSpace, openSpaceHome, resolveActiveSpace, selectSpace, startSpaceTracking, useActiveSpace, useSpaceStore } from '../stores/spaceStore'
import { useThreadStore } from '../stores/threadStore'
import { useUIStore } from '../stores/uiStore'
import { useWorkspaceProjectsStore } from '../stores/workspaceProjectsStore'
import { openThread } from '../utils/desktopNavigation'
import type { OwnedThreadRecord } from '../../shared/ownedThreads'
import { installDesktopApiMock } from './desktopApiMock'

const RECORD: OwnedThreadRecord = {
  pluginId: 'conductor', key: 'conductor', space: 'conductor', title: 'Conductor',
  threadId: 'conductor-thread', workspacePath: '/chats', fingerprint: ''
}

const PROJECT_PATH = '/project'
const OTHER_PROJECT_PATH = '/other-project'

function project(path: string, activePath: string): WorkspaceProjectSummary {
  return {
    path, name: path, kind: path === RECORD.workspacePath ? 'chat' : 'local',
    state: path === activePath ? 'foreground' : 'secondary',
    running: true, loaded: true, threadCount: 0, threads: [], pinned: false
  }
}

function switchForeground(path: string): void {
  useWorkspaceProjectsStore.setState({
    foregroundWorkspacePath: path,
    foregroundProjectId: path,
    projects: [project(PROJECT_PATH, path), project(OTHER_PROJECT_PATH, path)],
    chat: project(RECORD.workspacePath, path)
  })
  useThreadStore.getState().resetForeground()
}

function setupConductor(followedChats: Array<[threadId: string, workspacePath: string]>): void {
  installDesktopApiMock({
    workspace: { switch: async () => {} },
    threadTasks: { ensureOwned: async () => RECORD }
  })
  useOwnedThreadsStore.getState().setRecords([RECORD])
  useLinkedChatsStore.getState().setLinkedChats(RECORD.threadId, followedChats.map(([threadId, workspacePath]) => ({
    threadId, workspacePath, projectId: workspacePath, projectName: workspacePath, title: threadId,
    status: 'running', followed: true, createdAt: ''
  })))
  useUIStore.getState().setActiveMainView('conversation')
}

function completeProjectThreadOpen(path: string, threadId: string): void {
  const pending = useUIStore.getState().consumePendingProjectThreadOpen(path, [threadId])
  expect(pending?.threadId).toBe(threadId)
  useThreadStore.getState().setActiveThreadId(threadId)
}

afterEach(() => {
  cleanup()
  useThreadStore.getState().reset()
  useUIStore.getState().clearPendingProjectThreadOpen()
  useWorkspaceProjectsStore.getState().reset()
  useOwnedThreadsStore.getState().setRecords([])
  useSpaceStore.setState({ returnTo: null, outside: null, entering: false, open: false })
  useLinkedChatsStore.setState({ byParent: {} })
})

describe('Conductor space', () => {
  it('opens on the conductor thread and, while open, on the chats it follows', () => {
    const linkedChats = { [RECORD.threadId]: [{ threadId: 'followed' }] } as never
    expect(resolveActiveSpace('conversation', 'conductor-thread', [RECORD])).toEqual({ conductorThreadId: RECORD.threadId, threadId: RECORD.threadId })
    expect(resolveActiveSpace('conversation', 'other-thread', [RECORD])).toBeNull()
    expect(resolveActiveSpace('conversation', 'conductor-thread', [{ ...RECORD, pluginId: 'other' }])).toBeNull()
    expect(resolveActiveSpace('agents', 'conductor-thread', [RECORD])).toBeNull()
    expect(resolveActiveSpace('conversation', 'followed', [RECORD], { open: true, linkedChats, pendingThreadId: null })).toMatchObject({ threadId: 'followed' })
    expect(resolveActiveSpace('conversation', 'followed', [RECORD], { open: false, linkedChats, pendingThreadId: null })).toBeNull()
  })

  it('leaves to a new chat when the place it was entered from no longer exists', async () => {
    useOwnedThreadsStore.getState().setRecords([RECORD])
    useUIStore.getState().setActiveMainView('conversation')
    useThreadStore.getState().setActiveThreadId('conductor-thread')
    useSpaceStore.setState({
      returnTo: {
        projectKey: 'removed-project',
        location: { kind: 'conversation', threadId: 'removed-thread', detailVisible: false, activeDetailTab: { kind: 'launcher' }, selectedChangeKey: null }
      }
    })

    await leaveSpace()

    expect(useThreadStore.getState().activeThreadId).toBeNull()
    expect(useUIStore.getState().activeMainView).toBe('conversation')
  })

  it('keeps the place to return to while a move inside the space switches workspace', async () => {
    setupConductor([['first', PROJECT_PATH]])
    useThreadStore.getState().setActiveThreadId(RECORD.threadId)
    const stop = startSpaceTracking()
    await Promise.resolve()
    const target = { projectKey: 'project', location: { kind: 'agents' as const } }
    useSpaceStore.setState({ returnTo: target })

    const request = useUIStore.getState().setPendingProjectThreadOpen({ projectKey: PROJECT_PATH, workspacePath: PROJECT_PATH, threadId: 'first' })
    expect(request).not.toBeNull()
    await Promise.resolve()
    useUIStore.getState().consumePendingProjectThreadOpen(PROJECT_PATH, ['first'], request?.requestId)
    useThreadStore.getState().setActiveThreadId('first')
    await Promise.resolve()
    stop()

    expect(useSpaceStore.getState().returnTo).toEqual(target)
  })

  it('keeps the space open on same-workspace followed chats and leaves for an unrelated chat', async () => {
    useOwnedThreadsStore.getState().setRecords([RECORD])
    const followed = (threadId: string) => ({
      threadId, projectId: 'p', projectName: 'Project', workspacePath: '/p', title: threadId, status: 'running' as const, followed: true as const, createdAt: ''
    })
    useLinkedChatsStore.getState().setLinkedChats(RECORD.threadId, [followed('first'), followed('second')])
    useUIStore.getState().setActiveMainView('conversation')
    useThreadStore.getState().setActiveThreadId(RECORD.threadId)
    const stop = startSpaceTracking()
    await Promise.resolve()
    const current = () => resolveActiveSpace(useUIStore.getState().activeMainView,
      useThreadStore.getState().activeThreadId, [RECORD], {
        open: useSpaceStore.getState().open,
        linkedChats: useLinkedChatsStore.getState().byParent,
        pendingThreadId: null
      })

    useThreadStore.getState().setActiveThreadId('first')
    expect(current()).toMatchObject({ threadId: 'first' })
    useThreadStore.getState().setActiveThreadId('second')
    expect(current()).toMatchObject({ threadId: 'second' })

    useThreadStore.getState().setActiveThreadId('elsewhere')
    await Promise.resolve()
    stop()
    expect(current()).toBeNull()
    expect(useSpaceStore.getState().open).toBe(false)
  })

  it.each([true, false])('returns to the project conversation in one selection (followed: %s)', async (followed) => {
    setupConductor(followed ? [['original', PROJECT_PATH]] : [])
    switchForeground(PROJECT_PATH)
    useThreadStore.getState().setActiveThreadId('original')
    onTestFinished(startSpaceTracking())
    const { result } = renderHook(useActiveSpace)

    expect(result.current).toBeNull()
    await act(async () => { selectSpace() })
    await act(async () => {
      switchForeground(RECORD.workspacePath)
      completeProjectThreadOpen(RECORD.workspacePath, RECORD.threadId)
    })
    expect(result.current?.threadId).toBe(RECORD.threadId)

    await act(async () => { selectSpace() })
    await act(async () => { switchForeground(PROJECT_PATH) })
    await act(async () => { completeProjectThreadOpen(PROJECT_PATH, 'original') })

    expect(useThreadStore.getState().activeThreadId).toBe('original')
    expect(result.current).toBeNull()
  })

  it('keeps the space sidebar active while switching followed chats and returning home across workspaces', async () => {
    setupConductor([['first', PROJECT_PATH], ['second', OTHER_PROJECT_PATH]])
    switchForeground(RECORD.workspacePath)
    useThreadStore.getState().setActiveThreadId(RECORD.threadId)
    onTestFinished(startSpaceTracking())
    const { result } = renderHook(useActiveSpace)

    for (const [path, threadId] of [[PROJECT_PATH, 'first'], [OTHER_PROJECT_PATH, 'second'], [RECORD.workspacePath, RECORD.threadId]]) {
      if (threadId === RECORD.threadId) {
        await act(async () => { openSpaceHome() })
      } else {
        await act(async () => { await openThread(threadId, path) })
      }
      await act(async () => { switchForeground(path) })
      expect(result.current?.conductorThreadId).toBe(RECORD.threadId)
      await act(async () => { completeProjectThreadOpen(path, threadId) })
      expect(result.current?.threadId).toBe(threadId)
    }
  })

  it('leaves the space in one selection of its row from a followed chat', async () => {
    useOwnedThreadsStore.getState().setRecords([RECORD])
    useLinkedChatsStore.getState().setLinkedChats(RECORD.threadId, [{
      threadId: 'followed', projectId: 'p', projectName: 'Project', workspacePath: '/p', title: 'Followed', status: 'running', followed: true, createdAt: ''
    }])
    useUIStore.getState().setActiveMainView('conversation')
    useThreadStore.getState().setActiveThreadId(RECORD.threadId)
    const stop = startSpaceTracking()
    useSpaceStore.setState({ returnTo: { projectKey: null, location: { kind: 'agents' } } })
    await Promise.resolve()
    useThreadStore.getState().setActiveThreadId('followed')
    await Promise.resolve()

    selectSpace()
    await Promise.resolve()
    stop()

    expect(useUIStore.getState().activeMainView).toBe('agents')
  })

  it('goes back to where the space was entered from when its thread is archived', async () => {
    useOwnedThreadsStore.getState().setRecords([RECORD])
    useUIStore.getState().setActiveMainView('conversation')
    useThreadStore.getState().setActiveThreadId(RECORD.threadId)
    const stop = startSpaceTracking()
    useSpaceStore.setState({ returnTo: { projectKey: null, location: { kind: 'agents' } } })

    const projectKey = useThreadStore.getState().threadListProjectKey
    beginPendingThreadArchive(projectKey ?? '', RECORD.threadId, new Set([RECORD.threadId]))
    useThreadStore.getState().setActiveThreadId(null)
    await Promise.resolve()
    stop()
    endPendingThreadArchive(projectKey ?? '', RECORD.threadId)

    expect(useUIStore.getState().activeMainView).toBe('agents')
  })
})
