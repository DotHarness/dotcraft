import { describe, expect, it, vi } from 'vitest'
import type { Transport } from '@dotcraft/sdk'
import { DesktopAppServerClient } from '../DesktopAppServerClient'
import type { DesktopWindowRuntime } from '../windows/windowRuntime'
import type { WorkspaceConnectionEntry } from '../windows/windowTypes'
import {
  buildExternalRemoteProject,
  hideExternalProject,
  openExternalProject,
  registerExternalProject,
  unregisterExternalProject,
  type RegisteredExternalProject
} from '../windows/windowExternalProjects'
import {
  restartCurrentManagedAppServer,
  retryCurrentAppServerConnection
} from '../windows/windowSecondaryConnections'
import { getWorkspaceProjectsPayload } from '../windows/windowProjects'

function createMockRuntime(overrides: Partial<DesktopWindowRuntime> = {}): DesktopWindowRuntime {
  const ctx = {
    argv: [] as string[],
    settings: {},
    app: {
      localProjects: { list: () => [] },
      pairedComputers: { savedProjects: () => [] },
      persistWindowSettings: vi.fn(),
      broadcastWorkspaceProjects: vi.fn()
    },
    getPinnedThreadIdsForProject: () => [],
    isProjectPinned: () => false,
    buildDefaultChatSummary: () => undefined,
    externalProjects: new Map<string, RegisteredExternalProject>(),
    workspaceConnections: new Map<string, WorkspaceConnectionEntry>(),
    activeRemoteProject: null,
    remoteForegroundAnchorPath: vi.fn(() => '/local/anchor'),
    setActiveRemoteProject: vi.fn((project) => { ctx.activeRemoteProject = project }),
    prepareRemoteForeground: vi.fn((project) => { ctx.activeRemoteProject = project }),
    emitCurrentWorkspaceStatus: vi.fn(),
    emitWorkspaceProjects: vi.fn(),
    connectViaWebSocket: vi.fn(async () => {}),
    enforceSecondaryWorkspaceBudget: vi.fn(),
    promoteWorkspaceConnection: vi.fn(async () => {}),
    disconnectActiveRemoteProject: vi.fn(async () => { ctx.activeRemoteProject = null }),
    disconnectRemoteProject: vi.fn(async () => { ctx.activeRemoteProject = null }),
    disposeWorkspaceConnection: vi.fn(),
    ...overrides
  } as unknown as DesktopWindowRuntime
  ctx.buildExternalRemoteProject = (registered, localWorkspacePath) =>
    buildExternalRemoteProject(ctx, registered, localWorkspacePath)
  return ctx
}

describe('windowExternalProjects', () => {
  it('keeps a removed project hidden across registration and restores it on explicit open', async () => {
    const ctx = createMockRuntime()
    const registration = { pluginId: 'example', id: 'ops', name: 'Ops', endpoint: 'wss://example.com/ops' }
    const { projectId } = await registerExternalProject(ctx, registration)
    await openExternalProject(ctx, projectId)
    await hideExternalProject(ctx, projectId)
    expect(ctx.disconnectRemoteProject).toHaveBeenCalledWith(projectId)
    expect(ctx.app.persistWindowSettings).toHaveBeenCalledWith({ hiddenExternalProjectIds: [projectId] })
    await registerExternalProject(ctx, { ...registration, name: 'Renamed' })
    expect(getWorkspaceProjectsPayload(ctx).projects).toEqual([])

    const next = createMockRuntime({ settings: structuredClone(ctx.settings) })
    await registerExternalProject(next, registration)
    const other = await registerExternalProject(next, { ...registration, pluginId: 'other' })
    expect(getWorkspaceProjectsPayload(next).projects.map(p => p.projectId)).toEqual([other.projectId])
    await openExternalProject(next, projectId)
    expect(next.app.persistWindowSettings).toHaveBeenCalledWith({ hiddenExternalProjectIds: [] })
    await next.disconnectRemoteProject(projectId)
    expect(getWorkspaceProjectsPayload(next).projects.map(p => p.projectId)).toContain(projectId)
  })

  it('registers, opens with redacted metadata, reconnects on token update, and cleans up on unregister', async () => {
    const ctx = createMockRuntime()

    const { projectId } = await registerExternalProject(ctx, {
      pluginId: 'acme.team',
      id: 'payments',
      name: 'Payments',
      endpoint: 'wss://collab.example.com/ws/payments',
      token: 'tok-v1'
    })

    expect(ctx.externalProjects.has(projectId)).toBe(true)
    expect(ctx.emitWorkspaceProjects).toHaveBeenCalledTimes(1)

    await openExternalProject(ctx, projectId)
    expect(ctx.connectViaWebSocket).toHaveBeenCalledWith(
      '/local/anchor',
      'wss://collab.example.com/ws/payments?token=tok-v1',
      expect.objectContaining({
        projectId,
        projectKind: 'remote',
        remote: expect.objectContaining({
          source: 'plugin',
          pluginId: 'acme.team',
          endpoint: 'wss://collab.example.com/ws/payments'
        })
      })
    )
    expect(JSON.stringify(ctx.activeRemoteProject)).not.toContain('tok-v1')
    expect(ctx.activeRemoteProject?.status.appServerWorkspacePath).toBe(projectId)

    ctx.workspaceConnections.set(projectId, {
      key: projectId,
      projectId,
      kind: 'remote',
      workspacePath: projectId,
      localWorkspacePath: '/local/anchor',
      wsUrl: 'wss://collab.example.com/ws/payments?token=tok-v1',
      client: { isDisposed: false } as never,
      role: 'foreground',
      connected: false,
      connecting: false,
      lastUsedAt: Date.now(),
      threads: []
    })

    await registerExternalProject(ctx, {
      pluginId: 'acme.team',
      id: 'payments',
      name: 'Payments (Renamed)',
      endpoint: 'wss://collab.example.com/ws/payments',
      token: 'tok-v2'
    })
    expect(ctx.connectViaWebSocket).toHaveBeenLastCalledWith(
      '/local/anchor',
      'wss://collab.example.com/ws/payments?token=tok-v2',
      expect.objectContaining({ projectId, role: 'foreground' })
    )

    await unregisterExternalProject(ctx, 'acme.team', 'payments')
    expect(ctx.externalProjects.has(projectId)).toBe(false)
    expect(ctx.disconnectActiveRemoteProject).toHaveBeenCalledWith({ restorePreviousLocal: true })
  })

  it('rejects opening external projects when launched with --remote', async () => {
    const ctx = createMockRuntime({ argv: ['--remote=ws://127.0.0.1:9100/ws'] })
    const { projectId } = await registerExternalProject(ctx, {
      pluginId: 'acme.team',
      id: 'p1',
      name: 'P1',
      endpoint: 'wss://collab.example.com/ws'
    })

    await expect(openExternalProject(ctx, projectId)).rejects.toThrow(/--remote/)
  })

  it('rejects incompatible protocolVersion for remote hosts while allowing omitted or v1 with arbitrary serverInfo', async () => {
    function createInitTransport(serverInfo: Record<string, unknown>): Transport {
      const queue: Record<string, unknown>[] = []
      let wake: (() => void) | null = null
      let closed = false
      return {
        async writeMessage(msg) {
          if (msg.method === 'initialize' && msg.id != null) {
            queue.push({ jsonrpc: '2.0', id: msg.id, result: { serverInfo, capabilities: {} } })
            wake?.()
            wake = null
          }
        },
        async readMessage() {
          while (!queue.length && !closed) {
            await new Promise<void>((resolve) => { wake = resolve })
          }
          return queue.shift() ?? null
        },
        async close() {
          closed = true
          wake?.()
          wake = null
        }
      }
    }

    const incompatible = new DesktopAppServerClient(
      createInitTransport({ name: 'third-party', version: '9.0.0', protocolVersion: '2' }),
      undefined,
      { remoteHost: true }
    )
    await expect(incompatible.initialize()).rejects.toThrow(/protocol version '2'/i)
    incompatible.dispose()

    const compatible = new DesktopAppServerClient(
      createInitTransport({ name: 'third-party', version: '9.0.0', protocolVersion: '1' }),
      undefined,
      { remoteHost: true }
    )
    const initV1 = await compatible.initialize()
    expect(initV1.serverInfo.name).toBe('third-party')
    compatible.dispose()

    const omitted = new DesktopAppServerClient(
      createInitTransport({ name: 'minimal-host', version: '0.1.0' }),
      undefined,
      { remoteHost: true }
    )
    const initOmitted = await omitted.initialize()
    expect(initOmitted.serverInfo.name).toBe('minimal-host')
    omitted.dispose()
  })

  it('refuses managed local AppServer restart while an external plugin project is active even when saved mode is local', async () => {
    const restartAppServer = vi.fn()
    const connectToAppServer = vi.fn(async () => {})
    const restartManaged = vi.fn(async () => {})
    const retryOpenExternal = vi.fn(async () => {})
    const ctx = createMockRuntime({
      currentWorkspacePath: '/local/anchor',
      settings: { connectionMode: 'local' } as DesktopWindowRuntime['settings'],
      resolveConnectionMode: () => 'local',
      app: { createHubClient: () => ({ restartAppServer }) } as unknown as DesktopWindowRuntime['app'],
      connectToAppServer,
      restartCurrentManagedAppServer: restartManaged,
      openExternalProject: retryOpenExternal
    })

    const { projectId } = await registerExternalProject(ctx, {
      pluginId: 'acme.team',
      id: 'payments',
      name: 'Payments',
      endpoint: 'wss://collab.example.com/ws/payments'
    })
    await openExternalProject(ctx, projectId)

    await expect(restartCurrentManagedAppServer(ctx)).rejects.toThrow(/Hub-managed local AppServers/i)
    expect(restartAppServer).not.toHaveBeenCalled()

    await retryCurrentAppServerConnection(ctx, { restartManaged: true })
    expect(restartManaged).not.toHaveBeenCalled()
    expect(connectToAppServer).not.toHaveBeenCalled()
    expect(retryOpenExternal).toHaveBeenCalledWith(projectId)
  })
})
