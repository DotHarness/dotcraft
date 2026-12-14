import { describe, expect, it, vi } from 'vitest'
import {
  canBridgeRendererInteractiveServerRequest,
  getForegroundWorkspaceClient,
  getWorkspaceNotificationForeground,
  isRendererInteractiveServerRequest,
  shouldBridgeWorkspaceServerRequest,
  type WorkspaceConnectionRole
} from '../workspaceConnectionRouting'

describe('workspace connection routing', () => {
  it('routes notifications and server requests by the current foreground owner after promotion', () => {
    const win = { isDestroyed: vi.fn(() => false) }
    const clientA = { id: 'a', hasWarmThread: () => false }
    const clientB = { id: 'b', hasWarmThread: () => false }
    let wireClient: typeof clientA | typeof clientB | null = clientA
    let roleA: WorkspaceConnectionRole = 'foreground'
    let roleB: WorkspaceConnectionRole = 'secondary'

    const notificationForeground = (
      method: string,
      client: typeof clientA | typeof clientB,
      role: WorkspaceConnectionRole
    ): boolean | null =>
      getWorkspaceNotificationForeground(method, {
        appQuitting: false,
        mainWindow: win,
        window: win,
        wireClient,
        client,
        role
      })

    const bridgesServerRequest = (
      client: typeof clientA | typeof clientB,
      role: WorkspaceConnectionRole
    ): boolean =>
      shouldBridgeWorkspaceServerRequest({
        appQuitting: false,
        mainWindow: win,
        window: win,
        wireClient,
        client,
        role
      })

    expect(notificationForeground('turn/started', clientA, roleA)).toBe(true)
    expect(bridgesServerRequest(clientA, roleA)).toBe(true)

    roleA = 'secondary'
    roleB = 'foreground'
    wireClient = clientB

    expect(notificationForeground('turn/started', clientA, roleA)).toBeNull()
    expect(notificationForeground('thread/status/changed', clientA, roleA)).toBe(false)
    expect(bridgesServerRequest(clientA, roleA)).toBe(false)
    expect(notificationForeground('turn/started', clientB, roleB)).toBe(true)
    expect(bridgesServerRequest(clientB, roleB)).toBe(true)

    roleA = 'foreground'
    roleB = 'secondary'
    wireClient = clientA

    expect(notificationForeground('turn/started', clientA, roleA)).toBe(true)
    expect(notificationForeground('item/started', clientA, roleA)).toBe(true)
    expect(bridgesServerRequest(clientA, roleA)).toBe(true)
    expect(notificationForeground('thread/status/changed', clientB, roleB)).toBe(false)
    expect(notificationForeground('turn/started', clientB, roleB)).toBeNull()
    expect(bridgesServerRequest(clientB, roleB)).toBe(false)
  })

  it('forwards secondary thread events according to their retention requirements', () => {
    const win = { isDestroyed: () => false }
    const client = { hasWarmThread: (threadId: string) => threadId === 'warm' }
    const state = { appQuitting: false, mainWindow: win, wireClient: null, client, role: 'secondary' as const }
    for (const method of ['turn/started', 'item/completed', 'item/agentMessage/delta', 'plan/updated', 'system/event']) {
      expect(getWorkspaceNotificationForeground(method, state, { threadId: 'warm' })).toBe(false)
      expect(getWorkspaceNotificationForeground(method, state, { threadId: 'cold' })).toBeNull()
    }
    expect(getWorkspaceNotificationForeground('terminal/outputDelta', state, { terminal: { threadId: 'warm' } })).toBe(false)
    for (const method of ['terminal/started', 'terminal/backgrounded', 'terminal/completed', 'terminal/cleaned', 'workflow/run/updated', 'backgroundTask/changed', 'subagent/graph/changed']) {
      expect(getWorkspaceNotificationForeground(method, state, { threadId: 'cold' })).toBe(false)
    }
    expect(getWorkspaceNotificationForeground('subagent/graph/changed', state, { parentThreadId: 'warm' })).toBe(false)
    expect(getWorkspaceNotificationForeground('mcpApp/view/status/updated', state, { viewHandle: 'view-1', status: 'revoked' })).toBe(false)
    expect(getWorkspaceNotificationForeground('config/changed', state, { threadId: 'warm' })).toBeNull()
    expect(getWorkspaceNotificationForeground('mcpServer/startupStatus/updated', state, { threadId: 'cold' })).toBe(false)
    expect(getWorkspaceNotificationForeground('mcpServer/startupStatus/updated', state, { name: 'server', status: 'ready' })).toBeNull()
    expect(getWorkspaceNotificationForeground('item/completed', { ...state, appQuitting: true }, { threadId: 'warm' })).toBeNull()
  })

  it('returns only the current foreground owner for default renderer requests', () => {
    const win = { isDestroyed: vi.fn(() => false) }
    const clientA = { id: 'a' }
    const clientB = { id: 'b' }
    const state = { appQuitting: false, mainWindow: win, wireClient: clientA }
    expect(getForegroundWorkspaceClient({ ...state, connection: undefined })).toBeNull()
    expect(getForegroundWorkspaceClient({ ...state, connection: { client: clientA, role: 'secondary' } })).toBeNull()
    expect(getForegroundWorkspaceClient({ ...state, connection: { client: clientB, role: 'foreground' } })).toBeNull()
    const foreground = { ...state, connection: { client: clientA, role: 'foreground' as const } }
    expect(getForegroundWorkspaceClient(foreground)).toBe(clientA)
  })

  it('allows renderer interactive requests while a workspace connection is secondary', () => {
    const win = { isDestroyed: vi.fn(() => false) }
    const clientA = { id: 'a' }
    const clientB = { id: 'b' }
    const baseState = {
      appQuitting: false,
      mainWindow: win,
      wireClient: clientB,
      client: clientA,
      role: 'secondary' as WorkspaceConnectionRole
    }

    expect(shouldBridgeWorkspaceServerRequest(baseState)).toBe(false)
    expect(isRendererInteractiveServerRequest('item/tool/requestUserInput')).toBe(true)
    expect(isRendererInteractiveServerRequest('item/approval/request')).toBe(true)
    expect(isRendererInteractiveServerRequest('item/tool/call')).toBe(false)
    expect(canBridgeRendererInteractiveServerRequest(baseState)).toBe(true)
  })
})
