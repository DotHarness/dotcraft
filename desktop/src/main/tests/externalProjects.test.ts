import { describe, expect, it, vi } from 'vitest'
import type { DesktopWindowRuntime } from '../windows/windowRuntime'
import type { WorkspaceConnectionEntry } from '../windows/windowTypes'
import {
  buildExternalRemoteProject,
  openExternalProject,
  registerExternalProject,
  unregisterExternalProject,
  type RegisteredExternalProject
} from '../windows/windowExternalProjects'

function createMockRuntime(overrides: Partial<DesktopWindowRuntime> = {}): DesktopWindowRuntime {
  const ctx = {
    argv: [] as string[],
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
    disposeWorkspaceConnection: vi.fn(),
    ...overrides
  } as unknown as DesktopWindowRuntime
  ctx.buildExternalRemoteProject = (registered, localWorkspacePath) =>
    buildExternalRemoteProject(ctx, registered, localWorkspacePath)
  return ctx
}

describe('windowExternalProjects', () => {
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

    ctx.workspaceConnections.set(projectId, {
      key: projectId,
      projectId,
      kind: 'remote',
      workspacePath: '/local/anchor',
      localWorkspacePath: '/local/anchor',
      wsUrl: 'wss://collab.example.com/ws/payments?token=tok-v1',
      client: {} as never,
      role: 'foreground',
      connected: true,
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
})
