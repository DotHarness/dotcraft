import { cleanup, fireEvent, render, screen } from '@testing-library/react'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { LocaleProvider } from '../contexts/LocaleContext'
import { ProjectHeader } from '../components/sidebar/ProjectHeader'
import {
  createDesktopPluginHost,
  disposeDesktopPluginCleanupScope,
  type DesktopPluginCleanupScope
} from '../plugins/desktopPluginHost'
import { openProjectConnection } from '../components/sidebar/projectConnectionActions'
import type { PluginEntry } from '../stores/pluginStore'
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
    desktop: { entry: 'dist/index.js', css: [], surfaces: [] }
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

  it('shows Open project and hides Disconnect on cold plugin external projects in ProjectHeader context menu', () => {
    const openExternalProject = vi.fn(async () => {})
    const disconnectRemote = vi.fn(async () => {})
    installDesktopApiMock({
      workspace: { openExternalProject, disconnectRemote }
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
    expect(screen.queryByRole('menuitem', { name: /remove project/i })).toBeNull()
    fireEvent.click(openItem)
    expect(openExternalProject).toHaveBeenCalledWith('remote:plugin:acme.collab:ops')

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
})
