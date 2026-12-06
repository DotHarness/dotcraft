// @vitest-environment jsdom
import { act, cleanup, fireEvent, render, renderHook, screen, waitFor } from '@testing-library/react'
import { createElement } from 'react'
import { afterEach, describe, expect, it, onTestFinished } from 'vitest'
import type { LinkedChatSummary } from '../../shared/linkedChats'
import type { OwnedThreadRecord } from '../../shared/ownedThreads'
import type { WorkspaceProjectSummary } from '../../shared/workspaceProjects'
import { FollowingChats } from '../components/sidebar/FollowingChats'
import { LocaleProvider } from '../contexts/LocaleContext'
import { useLinkedChatsStore } from '../stores/linkedChatsStore'
import { useOwnedThreadsStore } from '../stores/ownedThreadsStore'
import { beginPendingThreadArchive, endPendingThreadArchive } from '../stores/pendingThreadArchives'
import { leaveSpace, selectSpace, startSpaceTracking, useActiveSpace, useSpaceStore } from '../stores/spaceStore'
import { useThreadStore } from '../stores/threadStore'
import { useUIStore } from '../stores/uiStore'
import { useWorkspaceProjectsStore } from '../stores/workspaceProjectsStore'
import { installDesktopApiMock } from './desktopApiMock'

const RECORD: OwnedThreadRecord = {
  pluginId: 'conductor', key: 'conductor', space: 'conductor', title: 'Conductor',
  threadId: 'conductor-thread', workspacePath: '/chats', fingerprint: ''
}

const PROJECT_PATH = '/project'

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
    projects: [project(PROJECT_PATH, path)],
    chat: project(RECORD.workspacePath, path)
  })
  useThreadStore.getState().resetForeground()
}

function followedChat(threadId: string, workspacePath: string): LinkedChatSummary {
  return {
    threadId, workspacePath, projectId: workspacePath, projectName: workspacePath, title: threadId,
    status: 'running', followed: true, createdAt: ''
  }
}

function setupConductor(chats: LinkedChatSummary[]): void {
  installDesktopApiMock({
    initialLocale: 'en',
    workspace: { switch: async () => {} },
    threadTasks: { ensureOwned: async () => RECORD, linkedChats: async () => chats }
  })
  useOwnedThreadsStore.getState().setRecords([RECORD])
  useLinkedChatsStore.getState().setLinkedChats(RECORD.threadId, chats)
  useUIStore.getState().setActiveMainView('conversation')
}

function renderFollowingChats(): void {
  render(createElement(LocaleProvider, {
    loadSettings: false,
    children: createElement(FollowingChats, { parentThreadId: RECORD.threadId })
  }))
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
  useSpaceStore.setState({ returnTo: null, outside: null, entering: false })
  useLinkedChatsStore.setState({ byParent: {} })
})

describe('Conductor space', () => {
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

  it.each([RECORD.workspacePath, PROJECT_PATH])('opens a followed chat as a normal conversation in %s', async (path) => {
    setupConductor([followedChat('followed', path)])
    switchForeground(RECORD.workspacePath)
    useThreadStore.getState().setActiveThreadId(RECORD.threadId)
    onTestFinished(startSpaceTracking())
    const { result } = renderHook(useActiveSpace)

    renderFollowingChats()
    expect(result.current).toBe(RECORD.threadId)
    fireEvent.contextMenu(screen.getByRole('button', { name: /^followed\b/ }))
    await act(async () => { fireEvent.click(screen.getByRole('menuitem', { name: 'Open in project' })) })
    if (path !== RECORD.workspacePath) {
      expect(result.current).toBeNull()
      await act(async () => { switchForeground(path) })
      expect(result.current).toBeNull()
      await act(async () => { completeProjectThreadOpen(path, 'followed') })
    }

    expect(useThreadStore.getState().activeThreadId).toBe('followed')
    expect(result.current).toBeNull()
    expect(useLinkedChatsStore.getState().byParent[RECORD.threadId]).toEqual([
      expect.objectContaining({ threadId: 'followed', followed: true })
    ])
  })

  it('describes a followed row on hover and dismisses its details when the row menu opens', async () => {
    setupConductor([{
      ...followedChat('followed', PROJECT_PATH),
      projectName: 'Project A',
      git: { branch: 'feature/report' }
    }])

    renderFollowingChats()
    const row = screen.getByRole('button', { name: /^followed.*Project A/ })
    fireEvent.mouseEnter(row)
    expect(await screen.findByRole('button', { description: /Project A.*feature\/report/ })).toBe(row)

    fireEvent.contextMenu(row)
    expect(screen.getByRole('menuitem', { name: 'Open in project' })).toBeTruthy()
    await waitFor(() => expect(screen.queryByRole('dialog', { name: 'followed' })).toBeNull())
  })

  it('returns to the project conversation even when the conductor follows it', async () => {
    setupConductor([followedChat('original', PROJECT_PATH)])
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
    expect(result.current).toBe(RECORD.threadId)

    await act(async () => { selectSpace() })
    await act(async () => { switchForeground(PROJECT_PATH) })
    await act(async () => { completeProjectThreadOpen(PROJECT_PATH, 'original') })

    expect(useThreadStore.getState().activeThreadId).toBe('original')
    expect(result.current).toBeNull()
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
