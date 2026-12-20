import type { DesktopPluginHost } from '@dotcraft/plugin'
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react'
import { afterEach, describe, expect, it, vi } from 'vitest'
import type { DesktopPluginSource } from '../../shared/desktopPluginSource'
import { LocaleProvider } from '../contexts/LocaleContext'
import { ConfirmDialogHost } from '../components/ui/ConfirmDialog'
import { ProjectHeader } from '../components/sidebar/ProjectHeader'
import {
  createDesktopPluginHost,
  disposeDesktopPluginCleanupScope,
  type DesktopPluginCleanupScope
} from '../plugins/desktopPluginHost'
import { DesktopPluginRuntime } from '../plugins/desktopPluginLifecycle'
import { clearDesktopPluginRegistry, useDesktopPluginRegistry } from '../plugins/desktopPluginRegistry'
import {
  observeDesktopPluginSource,
  prepareDesktopPluginWorkspaceChange,
  useDesktopPluginSource
} from '../plugins/desktopPluginSource'
import { useConnectionStore } from '../stores/connectionStore'
import { usePluginStore, type PluginEntry } from '../stores/pluginStore'
import { openProjectConnection } from '../components/sidebar/projectConnectionActions'
import { installDesktopApiMock } from './desktopApiMock'

const scopes: DesktopPluginCleanupScope[] = []

function testPlugin(id: string): PluginEntry {
  return {
    id,
    name: id,
    version: '1.0.0',
    enabled: true,
    installed: true,
    installable: false,
    removable: false,
    source: 'local',
    rootPath: `fixtures/${id}`,
    functions: [],
    skills: [],
    apps: [],
    desktop: { revision: 'a'.repeat(64), entry: 'dist/index.js', css: [], surfaces: [] }
  } as unknown as PluginEntry
}

afterEach(() => {
  cleanup()
  while (scopes.length > 0) {
    disposeDesktopPluginCleanupScope(scopes.pop()!)
  }
})

describe('DesktopPluginHost external projects', () => {
  it('registers external projects, opens by plugin-scoped id, and auto-unregisters on plugin dispose', async () => {
    const registerExternalProject = vi.fn(async () => ({ projectId: 'remote:plugin:acme.collab:core' }))
    const unregisterExternalProject = vi.fn(async () => {})
    const openExternalProject = vi.fn(async () => {})

    installDesktopApiMock({
      workspace: {
        registerExternalProject,
        unregisterExternalProject,
        openExternalProject
      }
    })

    const scope: DesktopPluginCleanupScope = { active: true, cleanups: new Set() }
    scopes.push(scope)
    const host = createDesktopPluginHost(testPlugin('acme.collab'), 'acme.collab', 'a'.repeat(64), scope)

    host.workspaces.registerExternalProject({
      id: 'core',
      name: 'Core Team',
      endpoint: 'wss://collab.example.com/ws/core',
      token: 'secret'
    })

    expect(registerExternalProject).toHaveBeenCalledWith(expect.objectContaining({
      pluginId: 'acme.collab',
      id: 'core',
      name: 'Core Team',
      endpoint: 'wss://collab.example.com/ws/core',
      token: 'secret'
    }))

    await host.workspaces.openExternalProject('core')
    expect(openExternalProject).toHaveBeenCalledWith('remote:plugin:acme.collab:core')

    expect(() => host.workspaces.registerExternalProject({
      id: 'bad',
      name: 'Bad',
      endpoint: 'ws://collab.example.com/ws'
    })).toThrow('wss://')

    disposeDesktopPluginCleanupScope(scopes.pop()!)
    expect(unregisterExternalProject).toHaveBeenCalledWith('acme.collab', 'core')
  })

  it('routes sidebar openProjectConnection for plugin remote projects to openExternalProject', async () => {
    const openExternalProject = vi.fn(async () => {})
    installDesktopApiMock({
      workspace: { openExternalProject }
    })

    const opened = await openProjectConnection({
      projectId: 'remote:plugin:acme.collab:core',
      kind: 'remote',
      path: 'wss://collab.example.com/ws/core',
      name: 'Core Team',
      state: 'cold',
      running: false,
      loaded: false,
      remote: {
        source: 'plugin',
        pluginId: 'acme.collab',
        remoteProjectId: 'core',
        endpoint: 'wss://collab.example.com/ws/core'
      }
    }, false)

    expect(opened).toBe(true)
    expect(openExternalProject).toHaveBeenCalledWith('remote:plugin:acme.collab:core')
  })

  it('removes plugin projects by ID and keeps Disconnect separate for live projects', async () => {
    const removeProject = vi.fn(async () => {})
    const openExternalProject = vi.fn(async () => {})
    const disconnectRemote = vi.fn(async () => {})
    installDesktopApiMock({
      workspace: { openExternalProject, disconnectRemote, removeProject }
    })

    const coldProject = {
      projectId: 'remote:plugin:acme.collab:ops',
      kind: 'remote' as const,
      path: 'wss://collab.example.com/ws/ops',
      name: 'Release Ops',
      state: 'cold' as const,
      running: false,
      loaded: false,
      threadCount: 0,
      threads: [],
      pinned: false,
      remote: {
        source: 'plugin' as const,
        pluginId: 'acme.collab',
        remoteProjectId: 'ops',
        endpoint: 'wss://collab.example.com/ws/ops',
        displayPath: 'team://Acme/Release Ops'
      }
    }

    const { rerender } = render(
      <LocaleProvider>
        <ConfirmDialogHost />
        <ProjectHeader
          project={coldProject}
          active={false}
          collapsed={true}
          activity={null}
          cold={true}
          detailThreads={[]}
          archivableThreads={[]}
          live={false}
          onToggle={() => {}}
        />
      </LocaleProvider>
    )

    fireEvent.contextMenu(screen.getByRole('button', { name: 'Release Ops' }))
    const openItem = screen.getByRole('menuitem', { name: /open project/i })
    expect(screen.queryByRole('menuitem', { name: /disconnect/i })).toBeNull()
    fireEvent.click(openItem)
    expect(openExternalProject).toHaveBeenCalledWith('remote:plugin:acme.collab:ops')

    fireEvent.contextMenu(screen.getByRole('button', { name: 'Release Ops' }))
    fireEvent.click(screen.getByRole('menuitem', { name: /remove project/i }))
    expect(removeProject).not.toHaveBeenCalled()
    fireEvent.click(screen.getByRole('button', { name: /remove project/i }))
    await waitFor(() => expect(removeProject).toHaveBeenCalledWith(coldProject.projectId))

    rerender(
      <LocaleProvider>
        <ProjectHeader
          project={{ ...coldProject, state: 'foreground', running: true, loaded: true }}
          active={true}
          collapsed={false}
          activity={null}
          cold={false}
          detailThreads={[]}
          archivableThreads={[]}
          live={true}
          onToggle={() => {}}
        />
      </LocaleProvider>
    )

    fireEvent.contextMenu(screen.getByRole('button', { name: 'Release Ops' }))
    expect(screen.queryByRole('menuitem', { name: /open project/i })).toBeNull()
    fireEvent.click(screen.getByRole('menuitem', { name: /disconnect/i }))
    expect(disconnectRemote).toHaveBeenCalledWith('remote:plugin:acme.collab:ops')
  })

  it('keeps superseded dispose callbacks inert and avoids leaking cleanups on repeated updates', () => {
    const registerExternalProject = vi.fn(async () => ({ projectId: 'remote:plugin:acme.collab:core' }))
    const unregisterExternalProject = vi.fn(async () => {})
    installDesktopApiMock({
      workspace: { registerExternalProject, unregisterExternalProject }
    })

    const plugin = testPlugin('acme.collab')
    const scope: DesktopPluginCleanupScope = { active: true, cleanups: new Set() }
    scopes.push(scope)
    const host = createDesktopPluginHost(plugin, plugin.id, plugin.desktop!.revision, scope)
    const baselineCleanups = scope.cleanups.size

    const disposeV1 = host.workspaces.registerExternalProject({
      id: 'core',
      name: 'Core Team',
      endpoint: 'wss://collab.example.com/ws/core',
      token: 'v1'
    })
    const disposeV2 = host.workspaces.registerExternalProject({
      id: 'core',
      name: 'Core Team',
      endpoint: 'wss://collab.example.com/ws/core',
      token: 'v2'
    })

    expect(scope.cleanups.size).toBe(baselineCleanups + 1)
    disposeV1()
    expect(unregisterExternalProject).not.toHaveBeenCalled()

    disposeV2()
    expect(unregisterExternalProject).toHaveBeenCalledTimes(1)
    expect(unregisterExternalProject).toHaveBeenCalledWith('acme.collab', 'core')
  })

  it('preserves external project registrations across remote foreground transition but unregisters on plugin disable', async () => {
    clearDesktopPluginRegistry()
    const registerExternalProject = vi.fn(async () => ({ projectId: 'remote:plugin:acme.collab:core' }))
    const unregisterExternalProject = vi.fn(async () => {})
    let currentSource: DesktopPluginSource = {
      sourceKey: 'local-source',
      workspacePath: 'X:\\local',
      remote: false,
      trusted: true,
      supported: true
    }
    installDesktopApiMock({
      workspace: { registerExternalProject, unregisterExternalProject },
      desktopPlugins: { context: async () => currentSource }
    })

    const plugin = testPlugin('acme.collab')
    usePluginStore.getState().resetForWorkspaceChange()
    usePluginStore.setState({ plugins: [plugin], catalogStatus: 'ready', hasCompleteCatalog: true })
    useConnectionStore.setState({ status: 'connected', connectionEpoch: 1 })
    useDesktopPluginSource.setState({ source: null, busy: false, errors: {} })

    const runtime = new DesktopPluginRuntime({
      registerModule: async () => ({ entryUrl: 'acme.mjs', styleUrls: [] }),
      removeModule: async () => ({ ok: true }),
      importModule: async () => ({
        activate(host: DesktopPluginHost) {
          const disposeProject = host.workspaces.registerExternalProject({
            id: 'core',
            name: 'Core Team',
            endpoint: 'wss://collab.example.com/ws/core'
          })
          return { dispose: () => disposeProject() }
        }
      })
    })
    const stop = observeDesktopPluginSource(runtime)
    try {
      await waitFor(() => expect(useDesktopPluginRegistry.getState().generations.size).toBe(1))
      expect(registerExternalProject).toHaveBeenCalledTimes(1)

      prepareDesktopPluginWorkspaceChange(false)
      usePluginStore.getState().resetForWorkspaceChange()
      currentSource = {
        sourceKey: 'remote-source',
        workspacePath: 'remote:plugin:acme.collab:core',
        remote: true,
        trusted: false,
        supported: false
      }
      useConnectionStore.getState().setStatus({ status: 'connected' })

      await waitFor(() => expect(useDesktopPluginRegistry.getState().generations.size).toBe(0))
      expect(unregisterExternalProject).not.toHaveBeenCalled()

      currentSource = {
        sourceKey: 'local-source',
        workspacePath: 'X:\\local',
        remote: false,
        trusted: true,
        supported: true
      }
      useConnectionStore.getState().setStatus({ status: 'connected' })
      usePluginStore.setState({ plugins: [plugin], catalogStatus: 'ready', hasCompleteCatalog: true })
      await waitFor(() => expect(useDesktopPluginRegistry.getState().generations.size).toBe(1))

      usePluginStore.setState({ plugins: [], catalogStatus: 'ready', hasCompleteCatalog: true })
      await waitFor(() => expect(unregisterExternalProject).toHaveBeenCalledWith('acme.collab', 'core'))
    } finally {
      stop()
      await runtime.stop()
      clearDesktopPluginRegistry()
    }
  })

  it('cleans up preserved external projects that were not re-registered after returning to local or when the plugin is absent', async () => {
    clearDesktopPluginRegistry()
    const registerExternalProject = vi.fn(async () => ({ projectId: 'remote:plugin:acme.collab:a' }))
    const unregisterExternalProject = vi.fn(async () => {})
    let currentSource: DesktopPluginSource = {
      sourceKey: 'local-source',
      workspacePath: 'X:\\local',
      remote: false,
      trusted: true,
      supported: true
    }
    installDesktopApiMock({
      workspace: { registerExternalProject, unregisterExternalProject },
      desktopPlugins: { context: async () => currentSource }
    })

    const plugin = testPlugin('acme.collab')
    let activationCount = 0
    usePluginStore.getState().resetForWorkspaceChange()
    usePluginStore.setState({ plugins: [plugin], catalogStatus: 'ready', hasCompleteCatalog: true })
    useConnectionStore.setState({ status: 'connected', connectionEpoch: 1 })
    useDesktopPluginSource.setState({ source: null, busy: false, errors: {} })

    const runtime = new DesktopPluginRuntime({
      registerModule: async () => ({ entryUrl: 'acme.mjs', styleUrls: [] }),
      removeModule: async () => ({ ok: true }),
      importModule: async () => ({
        activate(host: DesktopPluginHost) {
          activationCount += 1
          host.workspaces.registerExternalProject({
            id: 'proj-a',
            name: 'Project A',
            endpoint: 'wss://collab.example.com/ws/a'
          })
          if (activationCount === 1) {
            host.workspaces.registerExternalProject({
              id: 'proj-b',
              name: 'Project B',
              endpoint: 'wss://collab.example.com/ws/b'
            })
          }
          return {}
        }
      })
    })
    const stop = observeDesktopPluginSource(runtime)
    try {
      await waitFor(() => expect(useDesktopPluginRegistry.getState().generations.size).toBe(1))

      prepareDesktopPluginWorkspaceChange(false)
      usePluginStore.getState().resetForWorkspaceChange()
      currentSource = {
        sourceKey: 'remote-source',
        workspacePath: 'remote:plugin:acme.collab:proj-a',
        remote: true,
        trusted: false,
        supported: false
      }
      useConnectionStore.getState().setStatus({ status: 'connected' })
      await waitFor(() => expect(useDesktopPluginRegistry.getState().generations.size).toBe(0))
      await waitFor(() => expect(useDesktopPluginSource.getState().source?.sourceKey).toBe('remote-source'))
      usePluginStore.setState({ plugins: [], catalogStatus: 'ready', hasCompleteCatalog: true })
      await waitFor(() => expect(useDesktopPluginSource.getState().busy).toBe(false))
      expect(unregisterExternalProject).not.toHaveBeenCalled()

      currentSource = {
        sourceKey: 'local-source',
        workspacePath: 'X:\\local',
        remote: false,
        trusted: true,
        supported: true
      }
      useConnectionStore.getState().setStatus({ status: 'connected' })
      usePluginStore.setState({ plugins: [plugin], catalogStatus: 'ready', hasCompleteCatalog: true })
      await waitFor(() => expect(useDesktopPluginRegistry.getState().generations.size).toBe(1))
      expect(unregisterExternalProject).not.toHaveBeenCalled()

      usePluginStore.setState({ plugins: [], catalogStatus: 'ready', hasCompleteCatalog: true })
      await waitFor(() => {
        expect(unregisterExternalProject).toHaveBeenCalledWith('acme.collab', 'proj-a')
        expect(unregisterExternalProject).toHaveBeenCalledWith('acme.collab', 'proj-b')
      })

      unregisterExternalProject.mockClear()
      usePluginStore.setState({ plugins: [plugin], catalogStatus: 'ready', hasCompleteCatalog: true })
      await waitFor(() => expect(useDesktopPluginRegistry.getState().generations.size).toBe(1))

      prepareDesktopPluginWorkspaceChange(false)
      usePluginStore.getState().resetForWorkspaceChange()
      currentSource = {
        sourceKey: 'remote-source-2',
        workspacePath: 'remote:plugin:acme.collab:proj-a',
        remote: true,
        trusted: false,
        supported: false
      }
      useConnectionStore.getState().setStatus({ status: 'connected' })
      await waitFor(() => expect(useDesktopPluginRegistry.getState().generations.size).toBe(0))
      expect(unregisterExternalProject).not.toHaveBeenCalled()

      currentSource = {
        sourceKey: 'local-source',
        workspacePath: 'X:\\local-2',
        remote: false,
        trusted: true,
        supported: true
      }
      useConnectionStore.getState().setStatus({ status: 'connected' })
      usePluginStore.setState({ plugins: [], catalogStatus: 'ready', hasCompleteCatalog: true })
      await waitFor(() => expect(unregisterExternalProject).toHaveBeenCalledWith('acme.collab', 'proj-a'))
    } finally {
      stop()
      await runtime.stop()
      clearDesktopPluginRegistry()
    }
  })

  it('transfers preserved project cleanup ownership when another source replaces the same id', async () => {
    clearDesktopPluginRegistry()
    const registerExternalProject = vi.fn(async () => ({ projectId: 'remote:plugin:acme.collab:a' }))
    const unregisterExternalProject = vi.fn(async () => {})
    let currentSource: DesktopPluginSource = {
      sourceKey: 'local-source',
      workspacePath: 'X:\\local',
      remote: false,
      trusted: true,
      supported: true
    }
    installDesktopApiMock({
      workspace: { registerExternalProject, unregisterExternalProject },
      desktopPlugins: { context: async () => currentSource }
    })

    const plugin = testPlugin('acme.collab')
    usePluginStore.getState().resetForWorkspaceChange()
    usePluginStore.setState({ plugins: [plugin], catalogStatus: 'ready', hasCompleteCatalog: true })
    useConnectionStore.setState({ status: 'connected', connectionEpoch: 1 })
    useDesktopPluginSource.setState({ source: null, busy: false, errors: {} })

    const runtime = new DesktopPluginRuntime({
      registerModule: async () => ({ entryUrl: 'acme.mjs', styleUrls: [] }),
      removeModule: async () => ({ ok: true }),
      importModule: async () => ({
        activate(host: DesktopPluginHost) {
          host.workspaces.registerExternalProject({
            id: 'proj-a',
            name: 'Project A',
            endpoint: 'wss://collab.example.com/ws/a'
          })
          if (!currentSource.remote) {
            host.workspaces.registerExternalProject({
              id: 'proj-b',
              name: 'Project B',
              endpoint: 'wss://collab.example.com/ws/b'
            })
          }
          return {}
        }
      })
    })
    const stop = observeDesktopPluginSource(runtime)
    try {
      await waitFor(() => expect(useDesktopPluginRegistry.getState().generations.size).toBe(1))

      prepareDesktopPluginWorkspaceChange(false)
      usePluginStore.getState().resetForWorkspaceChange()
      currentSource = {
        sourceKey: 'remote-trusted',
        workspacePath: '/remote/work',
        remote: true,
        trusted: true,
        supported: true
      }
      useConnectionStore.getState().setStatus({ status: 'connected' })
      usePluginStore.setState({ plugins: [plugin], catalogStatus: 'ready', hasCompleteCatalog: true })
      await waitFor(() => {
        expect(useDesktopPluginSource.getState().source?.sourceKey).toBe('remote-trusted')
        expect(useDesktopPluginRegistry.getState().generations.size).toBe(1)
      })
      expect(unregisterExternalProject).not.toHaveBeenCalled()

      currentSource = {
        sourceKey: 'local-source',
        workspacePath: 'X:\\local',
        remote: false,
        trusted: true,
        supported: true
      }
      useConnectionStore.getState().setStatus({ status: 'connected' })
      usePluginStore.setState({ plugins: [], catalogStatus: 'ready', hasCompleteCatalog: true })
      await waitFor(() => expect(unregisterExternalProject).toHaveBeenCalledWith('acme.collab', 'proj-b'))
      expect(unregisterExternalProject).not.toHaveBeenCalledWith('acme.collab', 'proj-a')
    } finally {
      stop()
      await runtime.stop()
      clearDesktopPluginRegistry()
    }
  })
})
