// @vitest-environment jsdom
import { act, cleanup, renderHook } from '@testing-library/react'
import { afterEach, describe, expect, it, onTestFinished } from 'vitest'
import type { DesktopPluginHost } from '@dotcraft/plugin'
import type { WorkspaceProjectSummary } from '../../shared/workspaceProjects'
import { validateActivation } from '../plugins/desktopPluginValidation'
import { publishDesktopPluginGeneration, withdrawDesktopPluginGeneration } from '../plugins/desktopPluginRegistry'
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

const host = {} as DesktopPluginHost
const component = (): null => null
const label = { default: 'Oratorio' }

function activation(views: string[]) {
  return {
    mainViews: [{ id: 'board', label, component }],
    spaces: [{ id: 'oratorio', label, views, sidebar: component, open: () => {} }]
  }
}

const RECORD: OwnedThreadRecord = {
  pluginId: 'oratorio', key: 'conductor', space: 'oratorio', title: 'Oratorio',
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

function setupThreadSpace(followedChats: Array<[threadId: string, workspacePath: string]>) {
  installDesktopApiMock({ workspace: { switch: async () => {} } })
  const generation = validateActivation('oratorio', '1.0.0', 'r1', host, {
    spaces: [{ id: 'oratorio', label, views: [], sidebar: component, open: () => openThread(RECORD.threadId, RECORD.workspacePath) }]
  })
  publishDesktopPluginGeneration(generation)
  useOwnedThreadsStore.getState().setRecords([RECORD])
  useLinkedChatsStore.getState().setLinkedChats(RECORD.threadId, followedChats.map(([threadId, workspacePath]) => ({
    threadId, workspacePath, projectId: workspacePath, projectName: workspacePath, title: threadId,
    status: 'running', followed: true, createdAt: ''
  })))
  useUIStore.getState().setActiveMainView('conversation')
  return generation.spaces[0]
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
  withdrawDesktopPluginGeneration('oratorio')
  useOwnedThreadsStore.getState().setRecords([])
  useSpaceStore.setState({ returnTo: null, outside: null, entering: false, last: {}, open: null })
  useLinkedChatsStore.setState({ byParent: {} })
})

describe('Desktop extension spaces', () => {
  it('rejects a space that names a view the plugin does not contribute', () => {
    expect(() => validateActivation('oratorio', '1.0.0', 'r1', host, activation(['missing']))).toThrow(/views/)
  })

  it('opens the space on its views and on threads the plugin owns for it', () => {
    const generation = validateActivation('oratorio', '1.0.0', 'r1', host, activation(['board']))
    const spaces = generation.spaces
    const [boardView] = spaces[0].viewKeys

    expect(resolveActiveSpace(spaces, boardView, null, [])).toMatchObject({ location: { kind: 'view', viewId: 'board' } })
    expect(resolveActiveSpace(spaces, 'conversation', 'conductor-thread', [RECORD]))
      .toMatchObject({ location: { kind: 'thread', threadId: 'conductor-thread' } })
    expect(resolveActiveSpace(spaces, 'conversation', 'other-thread', [RECORD])).toBeNull()
    expect(resolveActiveSpace(spaces, 'conversation', 'conductor-thread', [{ ...RECORD, space: null }])).toBeNull()
  })

  it('leaves to a new chat when the place it was entered from no longer exists', async () => {
    publishDesktopPluginGeneration(validateActivation('oratorio', '1.0.0', 'r1', host, activation(['board'])))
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
    const generation = validateActivation('oratorio', '1.0.0', 'r1', host, activation(['board']))
    publishDesktopPluginGeneration(generation)
    useOwnedThreadsStore.getState().setRecords([RECORD])
    useUIStore.getState().setActiveMainView(generation.spaces[0].viewKeys[0])
    const stop = startSpaceTracking()
    const target = { projectKey: 'project', location: { kind: 'agents' as const } }
    useSpaceStore.setState({ returnTo: target })

    const request = useUIStore.getState().setPendingProjectThreadOpen({ projectKey: '/chats', workspacePath: '/chats', threadId: RECORD.threadId })
    useUIStore.getState().setActiveMainView('conversation')
    await Promise.resolve()
    useUIStore.getState().consumePendingProjectThreadOpen('/chats', [RECORD.threadId], request?.requestId)
    useThreadStore.getState().setActiveThreadId(RECORD.threadId)
    await Promise.resolve()
    stop()

    expect(useSpaceStore.getState().returnTo).toEqual(target)
  })

  it('keeps the space open on same-workspace followed chats and leaves for an unrelated chat', async () => {
    const generation = validateActivation('oratorio', '1.0.0', 'r1', host, {
      spaces: [{ id: 'oratorio', label, views: [], sidebar: component, open: () => {} }]
    })
    publishDesktopPluginGeneration(generation)
    useOwnedThreadsStore.getState().setRecords([RECORD])
    const followed = (threadId: string) => ({
      threadId, projectId: 'p', projectName: 'Project', workspacePath: '/p', title: threadId, status: 'running' as const, followed: true as const, createdAt: ''
    })
    useLinkedChatsStore.getState().setLinkedChats(RECORD.threadId, [followed('first'), followed('second')])
    useUIStore.getState().setActiveMainView('conversation')
    useThreadStore.getState().setActiveThreadId(RECORD.threadId)
    const stop = startSpaceTracking()
    await Promise.resolve()
    const current = () => resolveActiveSpace(generation.spaces, useUIStore.getState().activeMainView,
      useThreadStore.getState().activeThreadId, [RECORD], {
        spaceKey: useSpaceStore.getState().open,
        linkedChats: useLinkedChatsStore.getState().byParent,
        pendingThreadId: null
      })

    useThreadStore.getState().setActiveThreadId('first')
    expect(current()).toMatchObject({ location: { kind: 'thread', threadId: 'first' } })
    useThreadStore.getState().setActiveThreadId('second')
    expect(current()).toMatchObject({ location: { kind: 'thread', threadId: 'second' } })

    useThreadStore.getState().setActiveThreadId('elsewhere')
    await Promise.resolve()
    stop()
    expect(current()).toBeNull()
    expect(useSpaceStore.getState().open).toBeNull()
  })

  it.each([true, false])('returns to the project conversation in one selection (followed: %s)', async (followed) => {
    const space = setupThreadSpace(followed ? [['original', PROJECT_PATH]] : [])
    switchForeground(PROJECT_PATH)
    useThreadStore.getState().setActiveThreadId('original')
    onTestFinished(startSpaceTracking())
    const { result } = renderHook(useActiveSpace)

    expect(result.current).toBeNull()
    await act(async () => { selectSpace(space) })
    await act(async () => {
      switchForeground(RECORD.workspacePath)
      completeProjectThreadOpen(RECORD.workspacePath, RECORD.threadId)
    })
    expect(result.current?.location).toEqual({ kind: 'thread', threadId: RECORD.threadId })

    await act(async () => { selectSpace(space) })
    await act(async () => { switchForeground(PROJECT_PATH) })
    await act(async () => { completeProjectThreadOpen(PROJECT_PATH, 'original') })

    expect(useThreadStore.getState().activeThreadId).toBe('original')
    expect(result.current).toBeNull()
  })

  it('keeps the space sidebar active while switching followed chats and returning home across workspaces', async () => {
    const space = setupThreadSpace([['first', PROJECT_PATH], ['second', OTHER_PROJECT_PATH]])
    switchForeground(RECORD.workspacePath)
    useThreadStore.getState().setActiveThreadId(RECORD.threadId)
    onTestFinished(startSpaceTracking())
    const { result } = renderHook(useActiveSpace)

    for (const [path, threadId] of [[PROJECT_PATH, 'first'], [OTHER_PROJECT_PATH, 'second'], [RECORD.workspacePath, RECORD.threadId]]) {
      if (threadId === RECORD.threadId) {
        await act(async () => { openSpaceHome(space) })
      } else {
        await act(async () => { await openThread(threadId, path) })
      }
      await act(async () => { switchForeground(path) })
      expect(result.current?.space.spaceKey).toBe(space.spaceKey)
      await act(async () => { completeProjectThreadOpen(path, threadId) })
      expect(result.current?.location).toEqual({ kind: 'thread', threadId })
    }
  })

  it('leaves the space in one selection of its row from a followed chat', async () => {
    const generation = validateActivation('oratorio', '1.0.0', 'r1', host, {
      spaces: [{ id: 'oratorio', label, views: [], sidebar: component, open: () => {} }]
    })
    publishDesktopPluginGeneration(generation)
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

    selectSpace(generation.spaces[0])
    await Promise.resolve()
    stop()

    expect(useUIStore.getState().activeMainView).toBe('agents')
  })

  it('goes back to where the space was entered from when its thread is archived', async () => {
    publishDesktopPluginGeneration(validateActivation('oratorio', '1.0.0', 'r1', host, activation(['board'])))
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
