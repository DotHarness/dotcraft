import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { ThreadHeader } from '../components/conversation/ThreadHeader'
import { LocaleProvider } from '../contexts/LocaleContext'
import { clearDesktopPluginRegistry } from '../plugins/desktopPluginRegistry'
import { useConnectionStore } from '../stores/connectionStore'
import { useConversationStore } from '../stores/conversationStore'
import { useOpenTargetsStore } from '../stores/openTargetsStore'
import { useOwnedThreadsStore } from '../stores/ownedThreadsStore'
import { useThreadStore } from '../stores/threadStore'
import { useWorkspaceProjectsStore } from '../stores/workspaceProjectsStore'
import { folderDisplayLabels } from '../utils/openTargets'
import { installDesktopApiMock } from './desktopApiMock'

const TARGETS = [
  { id: 'vscode', label: 'VS Code', iconKey: 'editor' as const },
  { id: 'fileManager', label: 'File Explorer', labelKey: 'openTargets.fileManager', iconKey: 'fileManager' as const }
]

const WORKSPACE_ALPHA = '/workspaces/alpha'
const WORKSPACE_BETA = '/workspaces/beta'
const WORKTREE_FEAT = '/workspaces/alpha/.worktrees/feat'

describe('ThreadHeader', () => {
  let openNewWindow: ReturnType<typeof vi.fn>
  let openInTarget: ReturnType<typeof vi.fn>
  let sendRequest: ReturnType<typeof vi.fn>

  beforeEach(() => {
    clearDesktopPluginRegistry()
    useOwnedThreadsStore.getState().setRecords([])
    useWorkspaceProjectsStore.getState().reset()
    useOpenTargetsStore.setState({
      status: 'ready',
      targets: TARGETS,
      preferences: { defaultTargetId: null, perProject: {} }
    })
    useConnectionStore.setState({
      status: 'connected',
      capabilities: { sideChat: true, threadFork: true } as never
    })
    useConversationStore.setState({
      turns: [{ id: 'turn-1' } as never],
      turnDiffs: new Map()
    })
    useThreadStore.setState({
      activeThreadId: 'thread-1',
      activeThread: {
        id: 'thread-1',
        displayName: 'Fix title dropdown',
        status: 'active',
        workspacePath: WORKSPACE_ALPHA
      } as never,
      pinnedThreadIds: [],
      threadList: [{
        id: 'thread-1',
        displayName: 'Fix title dropdown',
        status: 'active',
        workspacePath: WORKSPACE_ALPHA
      } as never]
    })

    openNewWindow = vi.fn().mockResolvedValue(undefined)
    openInTarget = vi.fn().mockResolvedValue(undefined)
    sendRequest = vi.fn().mockResolvedValue({})
    installDesktopApiMock({
      settings: { get: async () => ({ locale: 'en' }) as never, set: vi.fn().mockResolvedValue(undefined) },
      shell: {
        listOpenTargets: vi.fn().mockResolvedValue(TARGETS),
        openInTarget
      },
      workspace: {
        openNewWindow
      },
      appServer: {
        sendRequest
      }
    })
  })

  afterEach(() => {
    cleanup()
    clearDesktopPluginRegistry()
    useOwnedThreadsStore.getState().setRecords([])
    useWorkspaceProjectsStore.getState().reset()
    useThreadStore.getState().reset()
    useConversationStore.getState().reset()
  })

  it('toggles chat actions from the title trigger', () => {
    render(
      <LocaleProvider>
        <ThreadHeader
          threadName="Fix title dropdown"
          threadId="thread-1"
          workspacePath={WORKSPACE_ALPHA}
        />
      </LocaleProvider>
    )

    const trigger = screen.getByRole('button', { name: 'Fix title dropdown, chat actions' })
    expect(trigger).toHaveAttribute('aria-expanded', 'false')

    fireEvent.click(trigger)
    expect(trigger).toHaveAttribute('aria-expanded', 'true')
    expect(screen.getByRole('menuitem', { name: 'Open in' })).toBeInTheDocument()
    expect(screen.getByRole('menuitem', { name: 'Rename' })).toBeInTheDocument()
    expect(screen.getByRole('menuitem', { name: 'New side chat' })).toBeInTheDocument()

    fireEvent.click(trigger)
    expect(screen.queryByRole('menu')).toBeNull()
  })

  it('supports inline rename with Enter commit, IME guard, and Escape cancel without committing on blur', async () => {
    render(
      <LocaleProvider>
        <ThreadHeader
          threadName="Fix title dropdown"
          threadId="thread-1"
          workspacePath={WORKSPACE_ALPHA}
        />
      </LocaleProvider>
    )

    fireEvent.click(screen.getByRole('button', { name: 'Fix title dropdown, chat actions' }))
    fireEvent.click(screen.getByRole('menuitem', { name: 'Rename' }))

    const input = screen.getByRole('textbox', { name: 'Rename chat' })
    fireEvent.change(input, { target: { value: 'New title' } })
    fireEvent.keyDown(input, { key: 'Enter', isComposing: true })
    expect(sendRequest).not.toHaveBeenCalled()

    fireEvent.keyDown(input, { key: 'Escape' })
    fireEvent.blur(input)
    expect(sendRequest).not.toHaveBeenCalled()
    expect(screen.getByRole('button', { name: 'Fix title dropdown, chat actions' })).toBeInTheDocument()

    fireEvent.click(screen.getByRole('button', { name: 'Fix title dropdown, chat actions' }))
    fireEvent.click(screen.getByRole('menuitem', { name: 'Rename' }))
    const input2 = screen.getByRole('textbox', { name: 'Rename chat' })
    fireEvent.change(input2, { target: { value: 'Refined title' } })
    fireEvent.keyDown(input2, { key: 'Enter' })

    await waitFor(() => {
      expect(sendRequest).toHaveBeenCalledWith('thread/rename', {
        threadId: 'thread-1',
        displayName: 'Refined title'
      })
    })
  })

  it('opens New window and flat app targets in single-folder Open in submenu', () => {
    render(
      <LocaleProvider>
        <ThreadHeader
          threadName="Fix title dropdown"
          threadId="thread-1"
          workspacePath={WORKSPACE_ALPHA}
        />
      </LocaleProvider>
    )

    fireEvent.click(screen.getByRole('button', { name: 'Fix title dropdown, chat actions' }))
    const openInItem = screen.getByRole('menuitem', { name: 'Open in' })
    fireEvent.mouseEnter(openInItem)
    fireEvent.click(openInItem)

    const newWindowItem = screen.getByRole('menuitem', { name: 'New window' })
    expect(newWindowItem).toBeInTheDocument()
    expect(screen.getByRole('menuitem', { name: 'VS Code' })).toBeInTheDocument()

    fireEvent.click(newWindowItem)
    expect(openNewWindow).toHaveBeenCalledWith({
      workspacePath: WORKSPACE_ALPHA,
      threadId: 'thread-1'
    })
  })

  it('opens nested folder targets in multi-folder projects and routes worktree New window to projectWorkspacePath', () => {
    useWorkspaceProjectsStore.getState().setPayload({
      foregroundWorkspacePath: WORKSPACE_ALPHA,
      secondaryLimit: 8,
      projects: [{
        kind: 'local',
        path: WORKSPACE_ALPHA,
        primaryFolder: WORKSPACE_ALPHA,
        secondaryFolders: [WORKSPACE_BETA],
        name: 'alpha',
        state: 'foreground',
        running: true,
        loaded: true,
        threadCount: 1,
        threads: [],
        pinned: false
      }]
    })

    render(
      <LocaleProvider>
        <ThreadHeader
          threadName="Fix title dropdown"
          threadId="thread-1"
          workspacePath={WORKTREE_FEAT}
          projectWorkspacePath={WORKSPACE_ALPHA}
        />
      </LocaleProvider>
    )

    fireEvent.click(screen.getByRole('button', { name: 'Fix title dropdown, chat actions' }))
    fireEvent.click(screen.getByRole('menuitem', { name: 'Open in' }))

    expect(screen.getByRole('menuitem', { name: 'New window' })).toBeInTheDocument()
    const betaFolderItem = screen.getByRole('menuitem', { name: 'beta' })
    expect(screen.getByRole('menuitem', { name: 'feat' })).toBeInTheDocument()

    fireEvent.click(betaFolderItem)
    fireEvent.click(screen.getByRole('menuitem', { name: 'VS Code' }))

    expect(openInTarget).toHaveBeenCalledWith({
      targetId: 'vscode',
      path: WORKSPACE_BETA
    })

    fireEvent.click(screen.getByRole('button', { name: 'Fix title dropdown, chat actions' }))
    fireEvent.click(screen.getByRole('menuitem', { name: 'Open in' }))
    fireEvent.click(screen.getByRole('menuitem', { name: 'New window' }))
    expect(openNewWindow).toHaveBeenCalledWith({
      workspacePath: WORKSPACE_ALPHA,
      threadId: 'thread-1'
    })
  })

  it('enters inline rename when double-clicking the title trigger and closes any open menu', async () => {
    render(
      <LocaleProvider>
        <ThreadHeader
          threadName="Fix title dropdown"
          threadId="thread-1"
          workspacePath={WORKSPACE_ALPHA}
        />
      </LocaleProvider>
    )

    const trigger = screen.getByRole('button', { name: 'Fix title dropdown, chat actions' })
    fireEvent.click(trigger, { detail: 1 })
    expect(screen.getByRole('menu')).toBeInTheDocument()

    fireEvent.click(trigger, { detail: 2 })
    fireEvent.doubleClick(trigger)

    expect(screen.queryByRole('menu')).not.toBeInTheDocument()
    const input = screen.getByRole('textbox', { name: 'Rename chat' })
    expect(input).toHaveValue('Fix title dropdown')

    fireEvent.change(input, { target: { value: 'Renamed via double click' } })
    fireEvent.keyDown(input, { key: 'Enter' })

    await waitFor(() => {
      expect(sendRequest).toHaveBeenCalledWith('thread/rename', {
        threadId: 'thread-1',
        displayName: 'Renamed via double click'
      })
    })
  })

  it('disambiguates colliding folder basenames', () => {
    expect(folderDisplayLabels(['/projects/acme/app', '/projects/nova/app', '/workspaces/gamma']))
      .toEqual(['acme/app', 'nova/app', 'gamma'])
  })
})
