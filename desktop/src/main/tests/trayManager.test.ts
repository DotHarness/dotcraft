import { EventEmitter } from 'node:events'
import type { NotificationConstructorOptions } from 'electron'
import { JSDOM } from 'jsdom'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { buildWorkspaceOpenDeepLink, parseWorkspaceOpenDeepLink } from '../../shared/desktopDeepLink'
import { createDesktopTray, shouldShowDesktopTray } from '../trayManager'
import { setOwnedChannelThreadIds } from '../../shared/ownedThreads'
import { AttentionClaims } from '../attentionClaims'
import { resolveNotificationIconPath, showHubNotification } from '../trayNotifications'
import type { DesktopHubClient, HubEvent } from '../desktopHub'
import { resolveDefaultChatWorkspacePath } from '../defaultChatWorkspace'
import type { TrayRecentThread } from '../trayRecentThreads'

const fake = vi.hoisted(() => ({
  trays: [] as unknown[],
  notifications: [] as { options: NotificationConstructorOptions; native: EventEmitter }[],
  menus: [] as unknown[],
  threads: [] as TrayRecentThread[],
  updateInlineLabels: vi.fn(),
  nextCommandId: 0,
  failTray: false
}))
vi.mock('electron', async () => {
  const { EventEmitter } = await import('node:events')
  return {
    app: { isPackaged: false, getPath: () => '/tmp', getAppPath: () => '/tmp' },
    Menu: {
      buildFromTemplate: (items: unknown[]) => {
        fake.menus.push(items)
        return items
      }
    },
    MenuItem: class {
      commandId = ++fake.nextCommandId
      constructor(options: object) {
        Object.assign(this, options)
      }
    },
    nativeImage: {
      createEmpty: () => ({ setTemplateImage() {} }),
      createFromPath: () => ({ setTemplateImage() {} })
    },
    shell: { openExternal: vi.fn() },
    Tray: class extends EventEmitter {
      destroy = vi.fn()
      setToolTip = vi.fn()
      setContextMenu = vi.fn()
      constructor() {
        super()
        if (fake.failTray) throw new Error('Tray unavailable')
        fake.trays.push(this)
      }
    },
    Notification: class extends EventEmitter {
      static isSupported() {
        return true
      }
      show = vi.fn()
      close = vi.fn()
      constructor(options: NotificationConstructorOptions) {
        super()
        fake.notifications.push({ options, native: this })
      }
    }
  }
})
vi.mock('../trayInlineLabels', () => ({ createTrayInlineLabels: () => fake.updateInlineLabels }))
vi.mock('../trayRecentThreads', async (importOriginal) => ({
  ...await importOriginal<typeof import('../trayRecentThreads')>(),
  TrayRecentThreadCatalog: class {
    refresh = vi.fn(async () => fake.threads)
    dispose = vi.fn()
  }
}))

const originalPlatform = Object.getOwnPropertyDescriptor(process, 'platform')!

afterEach(() => {
  Object.defineProperty(process, 'platform', originalPlatform)
  fake.trays.length = 0
  fake.menus.length = 0
  fake.notifications.length = 0
  fake.threads = []
  fake.updateInlineLabels.mockClear()
  fake.nextCommandId = 0
  fake.failTray = false
})

describe('application-owned tray', () => {
  it('uses the application window manager and disposes without quitting other windows', async () => {
    let signal: AbortSignal | undefined
    const hub = {
      listProjects: vi.fn(async () => [{ path: '/one' }]),
      listAppServers: vi.fn(async () => []),
      listSatellites: vi.fn(async () => []),
      subscribeEvents: vi.fn((_callback, input: AbortSignal) => {
        signal = input
        return new Promise<void>((resolve) => input.addEventListener('abort', () => resolve()))
      })
    } as unknown as DesktopHubClient
    const openWindow = vi.fn(async () => {})
    const exit = vi.fn(async () => {})
    const tray = createDesktopTray({
      getSettings: () => ({}),
      getHubClient: () => hub,
      openWindow,
      newWindow: vi.fn(),
      isWorkspaceFocused: () => false,
      isViewingThread: () => false,
      exit
    })
    try {
      await tray.refresh()
      expect(fake.trays).toHaveLength(1)
      expect(tray.visible).toBe(true)
      ;(fake.trays[0] as EventEmitter).emit('click')
      await Promise.resolve()
      await Promise.resolve()
      expect(openWindow).toHaveBeenCalledWith()
      tray.dispose()
      expect(signal?.aborted).toBe(true)
      expect(exit).not.toHaveBeenCalled()
      expect(tray.visible).toBe(false)
    } finally {
      tray.dispose()
    }
  })

  it('opens recent chats from the tray and tracks their current menu commands', async () => {
    const chatPath = resolveDefaultChatWorkspacePath()
    fake.threads = Array.from({ length: 4 }, (_, index) => ({
      id: `thread-${index}`,
      displayName: `Conversation ${index}`,
      lastActiveAt: '',
      workspacePath: index === 3 ? chatPath : '/one',
      workspaceName: 'one'
    }))
    const hub = {
      listAppServers: vi.fn(async () => []),
      listSatellites: vi.fn(async () => []),
      subscribeEvents: vi.fn(async () => {})
    } as unknown as DesktopHubClient
    const openWindow = vi.fn(async () => {})
    const tray = createDesktopTray({
      getSettings: () => ({ locale: 'en' }),
      getHubClient: () => hub,
      openWindow,
      newWindow: vi.fn(),
      isWorkspaceFocused: () => false,
      isViewingThread: () => false,
      exit: vi.fn(async () => {})
    })
    type Item = { label: string; sublabel: string; commandId: number; click(): void; submenu?: Item[] }
    try {
      await tray.refresh()
      const menu = fake.menus.at(-1) as Item[]
      const direct = menu.filter((item) => item.sublabel)
      const [overflow] = menu.find((item) => item.label === 'More')!.submenu!
      const commands = [...direct, overflow].map((item) => item.commandId)
      expect(commands).toHaveLength(4)
      expect(fake.updateInlineLabels).toHaveBeenLastCalledWith(commands)
      direct[0].click()
      overflow.click()
      expect(openWindow.mock.calls).toEqual([['/one', 'thread-0'], [chatPath, 'thread-3']])

      fake.threads = fake.threads.slice(-1)
      await tray.refresh()
      const replacement = (fake.menus.at(-1) as Item[]).find((item) => item.sublabel)!
      expect(commands).not.toContain(replacement.commandId)
      expect(fake.updateInlineLabels).toHaveBeenLastCalledWith([replacement.commandId])
    } finally {
      tray.dispose()
    }
    expect(fake.updateInlineLabels).toHaveBeenLastCalledWith([])
  })

  it('contains a native Tray construction failure instead of rejecting application startup', async () => {
    fake.failTray = true
    const warning = vi.spyOn(console, 'warn').mockImplementation(() => {})
    const exit = vi.fn(async () => {})
    const tray = createDesktopTray({
      getSettings: () => ({}),
      getHubClient: vi.fn(),
      openWindow: vi.fn(async () => {}),
      newWindow: vi.fn(),
      isWorkspaceFocused: () => false,
      isViewingThread: () => false,
      exit
    })
    try {
      await expect(tray.refresh()).resolves.toBeUndefined()
      expect(tray.visible).toBe(false)
      expect(exit).not.toHaveBeenCalled()
      expect(warning).toHaveBeenCalledOnce()
    } finally {
      tray.dispose()
      warning.mockRestore()
    }
  })

  it('respects the native menu-bar preference without changing other platforms', () => {
    expect(shouldShowDesktopTray({ showInMenuBar: false }, 'darwin')).toBe(false)
    expect(shouldShowDesktopTray({ showInMenuBar: false }, 'win32')).toBe(true)
  })

  it('suppresses focused-workspace completion notices', () => {
    const event = {
      kind: 'notification.requested',
      workspacePath: '/one',
      data: { kind: 'turnCompleted', title: 'Completed', body: 'done' }
    } as unknown as HubEvent
    expect(
      showHubNotification(event, {
        locale: 'en',
        settings: { notifications: { taskCompletionMode: 'whenUnfocused' } },
        isWorkspaceFocused: () => true,
        isViewingThread: () => true,
        getTurnQuestion: () => undefined,
        claimAttention: () => true,
        openWorkspace: vi.fn(),
        openExternal: vi.fn()
      })
    ).toBe(false)
    expect(fake.notifications).toHaveLength(0)
  })

  it('notifies about an approval in another chat of the focused workspace', () => {
    const approval = (threadId: string) => ({
      kind: 'notification.requested',
      workspacePath: '/one',
      data: { kind: 'approvalRequested', threadId, title: 'Fix login', body: 'Needs your approval' }
    }) as unknown as HubEvent
    const options = {
      locale: 'en' as const,
      settings: {},
      isWorkspaceFocused: () => true,
      isViewingThread: (_workspacePath: string, threadId: string) => threadId === 'thread_a',
      getTurnQuestion: () => undefined,
      claimAttention: () => true,
      openWorkspace: vi.fn(),
      openExternal: vi.fn()
    }

    expect(showHubNotification(approval('thread_a'), options)).toBe(false)
    expect(showHubNotification(approval('thread_b'), options)).toBe(true)
    expect(fake.notifications).toHaveLength(1)
  })

  it('shows a turn that ended on a question as that question, once', () => {
    const claims = new AttentionClaims()
    const ending = (turnId: string) => ({
      kind: 'notification.requested',
      workspacePath: '/one',
      data: { kind: 'turnCompleted', threadId: 'thread_a', turnId, title: 'Completed', params: { name: 'Fix login' } }
    }) as unknown as HubEvent
    const options = {
      locale: 'en' as const,
      settings: { notifications: { taskCompletionMode: 'never' as const } },
      isWorkspaceFocused: () => false,
      isViewingThread: () => false,
      getTurnQuestion: (_threadId: string, turnId: string) => turnId === 'turn_plain' ? undefined : { callId: `call_${turnId}`, ask: 'Which **branch**?' },
      claimAttention: claims.claim.bind(claims),
      openWorkspace: vi.fn(),
      openExternal: vi.fn()
    }

    expect(showHubNotification(ending('turn_plain'), options)).toBe(false)
    expect(showHubNotification(ending('turn_asks'), options)).toBe(true)
    expect(fake.notifications.at(-1)?.options.body).toBe('Which branch?')
    expect(claims.claim('thread_a', 'turn_asks', 'call_turn_asks')).toBe(false)

    claims.claim('thread_a', 'turn_seen', 'call_turn_seen')
    expect(showHubNotification(ending('turn_seen'), { ...options, settings: {} })).toBe(false)

    const questionsOff = { notifications: { questions: false } }
    expect(showHubNotification(ending('turn_seen'), { ...options, settings: questionsOff })).toBe(true)
  })

  it('leaves conductor endings to its own messages but still shows its requests', () => {
    setOwnedChannelThreadIds(['thread_conductor'])
    const event = (kind: string) => ({
      kind: 'notification.requested',
      workspacePath: '/one',
      data: { kind, threadId: 'thread_conductor', turnId: 'turn_1', title: 'Conductor' }
    }) as unknown as HubEvent
    const options = {
      locale: 'en' as const,
      settings: { notifications: { taskCompletionMode: 'always' as const } },
      isWorkspaceFocused: () => false,
      isViewingThread: () => false,
      getTurnQuestion: () => undefined,
      claimAttention: () => true,
      openWorkspace: vi.fn(),
      openExternal: vi.fn()
    }
    try {
      expect(showHubNotification(event('turnCompleted'), options)).toBe(false)
      expect(showHubNotification(event('turnFailed'), options)).toBe(false)
      expect(showHubNotification(event('approvalRequested'), options)).toBe(true)
    } finally {
      setOwnedChannelThreadIds([])
    }
  })

  it('carries the exact Windows conversation target in the toast body, independent of a click listener', () => {
    Object.defineProperty(process, 'platform', { value: 'win32', configurable: true })
    const openWorkspace = vi.fn()
    const options = {
      locale: 'en' as const,
      settings: {},
      isWorkspaceFocused: () => false,
      isViewingThread: () => false,
      getTurnQuestion: () => undefined,
      claimAttention: () => true,
      openWorkspace,
      openExternal: vi.fn()
    }
    const target = { workspacePath: 'C:/Project & copy', threadId: 'thread_a' }
    const explicit = buildWorkspaceOpenDeepLink(target.workspacePath, target.threadId)
    const title = 'Review <draft> & "notes"'
    for (const data of [
      { workspacePath: 'C:/Other', threadId: 'wrong', actionUrl: explicit },
      { workspacePath: target.workspacePath, threadId: target.threadId }
    ]) {
      expect(showHubNotification({ kind: 'notification.requested', data: { ...data, title } } as HubEvent, options)).toBe(true)
      const { options: nativeOptions, native } = fake.notifications.at(-1)!
      const document = new JSDOM(nativeOptions.toastXml, { contentType: 'application/xml' }).window.document
      const toast = document.documentElement
      expect(toast.getAttribute('activationType')).toBe('protocol')
      expect(parseWorkspaceOpenDeepLink(toast.getAttribute('launch')!)).toEqual(target)
      expect(toast.querySelector('text')?.textContent).toBe(title)
      native.emit('click')
    }
    expect(openWorkspace).not.toHaveBeenCalled()
  })

  it('keeps external clicks live, and never opens the workspace when a Hub notification opts out', () => {
    Object.defineProperty(process, 'platform', { value: 'win32', configurable: true })
    const openWorkspace = vi.fn()
    const openExternal = vi.fn()
    const options = {
      locale: 'en' as const,
      settings: {},
      isWorkspaceFocused: () => false,
      isViewingThread: () => false,
      getTurnQuestion: () => undefined,
      claimAttention: () => true,
      openWorkspace,
      openExternal
    }
    const external = 'https://example.com/result'
    for (const actionUrl of [external, buildWorkspaceOpenDeepLink('C:/Project', 'thread_a')]) {
      expect(showHubNotification({
        kind: 'notification.requested',
        data: { title: 'Completed', actionUrl, openDesktopOnClick: false }
      } as HubEvent, options)).toBe(true)
      const { options: nativeOptions, native } = fake.notifications.at(-1)!
      expect(nativeOptions.toastXml).toBeUndefined()
      native.emit('click')
    }
    expect(openExternal).toHaveBeenCalledExactlyOnceWith(external)
    expect(openWorkspace).not.toHaveBeenCalled()
  })

  it('prefers the pre-scaled notification icon on Windows', () => {
    expect(resolveNotificationIconPath('win32')).toMatch(/icon-notification\.png$/)
    expect(resolveNotificationIconPath('darwin')).toMatch(/icon\.png$/)
  })
})
