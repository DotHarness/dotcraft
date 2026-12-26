import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react'
import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import type { LinkedChatSummary } from '../../shared/linkedChats'
import { ConductorTab } from '../components/conductor/ConductorTab'
import { requestConfirmDialog } from '../components/ui/ConfirmDialog'
import { LocaleProvider } from '../contexts/LocaleContext'
import { useLinkedChatsStore } from '../stores/linkedChatsStore'
import { useToastStore } from '../stores/toastStore'
import { useWorkspaceProjectsStore } from '../stores/workspaceProjectsStore'
import { installDesktopApiMock } from './desktopApiMock'

vi.mock('../components/ui/ConfirmDialog', () => ({ requestConfirmDialog: vi.fn() }))

const REMOTE = 'remote:device:computer:project'

function chat(overrides: Partial<LinkedChatSummary> = {}): LinkedChatSummary {
  return {
    threadId: 'chat', projectId: '/project', projectName: 'Project', workspacePath: '/project', title: 'Fix the build',
    status: 'completed', followed: true, createdAt: '2026-12-26T09:00:00.000Z', ...overrides
  }
}

function show(linked: LinkedChatSummary, archiveThread = vi.fn(async () => {})) {
  const main = { links: [linked], changed: (): void => {} }
  const sendConnectionRequest = vi.fn(async () => {
    main.links = [linked]
    main.changed()
    return {}
  })
  installDesktopApiMock({
    workspace: { archiveThread },
    appServer: { sendConnectionRequest },
    threadTasks: {
      linkedChats: async () => main.links,
      onLinkedChatsChanged: (listener: () => void) => { main.changed = listener; return () => {} }
    }
  })
  useLinkedChatsStore.getState().setLinkedChats('conductor', main.links)
  render(<LocaleProvider loadSettings={false}><ConductorTab parentThreadId="conductor" /></LocaleProvider>)
  return { main, archiveThread, sendConnectionRequest }
}

async function openMenu(): Promise<HTMLElement> {
  fireEvent.click(screen.getByRole('button', { name: 'Chat actions' }))
  return screen.findByRole('menuitem', { name: 'Archive' })
}

beforeEach(() => {
  vi.mocked(requestConfirmDialog).mockReset()
  useToastStore.setState({ toasts: [] })
  useWorkspaceProjectsStore.getState().reset()
})

afterEach(() => {
  cleanup()
  useLinkedChatsStore.setState({ byParent: {} })
})

it('hides a chat while its archive is in flight, and Undo brings it back', async () => {
  let finish!: () => void
  const host = show(chat(), vi.fn(() => new Promise<void>((resolve) => { finish = resolve })))
  fireEvent.click(await openMenu())
  await waitFor(() => expect(screen.queryByText('Fix the build')).toBeNull())
  expect(host.archiveThread).toHaveBeenCalledWith('/project', 'chat', '/project')
  expect(requestConfirmDialog).not.toHaveBeenCalled()

  host.main.links = []
  finish()
  const { toasts, settleToast } = useToastStore.getState()
  settleToast(toasts.find((toast) => toast.action)!.id, 'action')
  expect(await screen.findByText('Fix the build')).toBeTruthy()
  expect(host.sendConnectionRequest).toHaveBeenCalledWith('/project', 'thread/unarchive', { threadId: 'chat' })
})

it('brings the row back when the archive fails', async () => {
  let fail!: (error: Error) => void
  show(chat(), vi.fn(() => new Promise<void>((_resolve, reject) => { fail = reject })))
  fireEvent.click(await openMenu())
  await waitFor(() => expect(screen.queryByText('Fix the build')).toBeNull())
  fail(new Error('offline'))
  expect(await screen.findByText('Fix the build')).toBeTruthy()
})

it('leaves a waiting chat alone when the person does not confirm', async () => {
  vi.mocked(requestConfirmDialog).mockReturnValue({ result: Promise.resolve(false), dismiss: vi.fn() })
  const host = show(chat({ status: 'waitingForInput', waitingFor: 'approval' }))
  fireEvent.click(await openMenu())
  await waitFor(() => expect(requestConfirmDialog).toHaveBeenCalled())
  expect(host.archiveThread).not.toHaveBeenCalled()
  expect(screen.getByText('Fix the build')).toBeTruthy()
})

it('does not offer Archive while the remote project is disconnected', async () => {
  show(chat({ projectId: REMOTE }))
  expect((await openMenu()).hasAttribute('disabled')).toBe(true)
})
