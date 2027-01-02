import { expect, it, vi } from 'vitest'
import { parseWorkspaceOpenDeepLink } from '../../shared/desktopDeepLink'
import { createDesktopNotification } from '../desktopNotification'
import { showJobResultNotification } from '../windows/windowNotifications'
import type { DesktopWindowRuntime } from '../windows/windowRuntime'
import type { WorkspaceConnectionEntry } from '../windows/windowTypes'

vi.mock('../desktopNotification', () => ({ createDesktopNotification: vi.fn() }))
vi.mock('../windows/windowNodeReplMcp', () => ({ isCurrentWorkspaceRequestSource: vi.fn() }))

it('opens a job result in its source project and leaves results without a thread informational', () => {
  const show = vi.fn()
  vi.mocked(createDesktopNotification).mockReturnValue({ show } as unknown as Electron.Notification)
  const openDesktopWindow = vi.fn(async () => {})
  const entry = { key: 'source', kind: 'local', role: 'foreground', connected: true, workspacePath: '/source' } as WorkspaceConnectionEntry
  const windowOf = () => ({
    mainWindow: { isDestroyed: () => false, isFocused: () => true },
    workspaceConnections: new Map([[entry.key, entry]])
  })
  const ctx = {
    ...windowOf(),
    app: { openDesktopWindow, hasTray: () => false },
    settings: {},
    currentWorkspacePath: '/front'
  } as unknown as DesktopWindowRuntime
  const secondWindow = { ...windowOf(), app: ctx.app, settings: ctx.settings } as unknown as DesktopWindowRuntime
  ctx.app.windows = new Map([[1, ctx], [2, secondWindow]])

  showJobResultNotification(ctx, entry, { threadId: 'thread-result' })
  expect(show).not.toHaveBeenCalled()

  ctx.settings.notifications = { taskCompletionMode: 'always' }
  showJobResultNotification(ctx, entry, { threadId: 'thread-result' })
  showJobResultNotification(secondWindow, entry, { threadId: 'thread-result' })
  expect(show).toHaveBeenCalledOnce()
  expect(openDesktopWindow).not.toHaveBeenCalled()
  const activation = vi.mocked(createDesktopNotification).mock.calls[0][1]!
  expect(parseWorkspaceOpenDeepLink(activation.url!)).toEqual({ workspacePath: '/source', threadId: 'thread-result' })
  activation.open()
  expect(openDesktopWindow).toHaveBeenCalledWith('/source', 'thread-result')

  showJobResultNotification(ctx, entry, {})
  expect(show).toHaveBeenCalledTimes(2)
  expect(vi.mocked(createDesktopNotification).mock.calls[1][1]).toBeUndefined()

  ctx.app.hasTray = () => true
  showJobResultNotification(ctx, entry, {})
  expect(show).toHaveBeenCalledTimes(2)
})
