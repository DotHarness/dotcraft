import { act, renderHook, waitFor } from '@testing-library/react'
import { beforeEach, describe, expect, it, vi } from 'vitest'

import { usePluginSettingsServers } from '../components/plugins/settings/useMcpServerSettings'
import { useMcpStore } from '../stores/mcpStore'
import { useConnectionStore } from '../stores/connectionStore'
import { installDesktopApiMock } from './desktopApiMock'

const settings = { extensions: { 'dotcraft/settings': { readTool: 'settings_read', updateTool: 'settings_update' } } }

function pluginServer(name: string, ready: boolean) {
  return {
    name,
    startupState: ready ? 'ready' : 'starting',
    origin: { kind: 'plugin', pluginId: 'acme' },
    serverCapabilities: ready ? settings : null,
    tools: ready ? { settings_read: { name: 'settings_read' }, settings_update: { name: 'settings_update' } } : {}
  }
}

const declaration = { name: 'api', runtimeName: 'acme-api', transport: 'stdio' as const, active: true, enabled: true }

beforeEach(() => {
  useMcpStore.getState().reset()
  useConnectionStore.getState().setStatus({ status: 'connected', connectionKey: 'workspace', connectionId: 'connection' })
})

describe('usePluginSettingsServers', () => {
  it('queries only active runtime names and keeps settings from other servers on failure', async () => {
    const declarations = [
      declaration,
      { ...declaration, runtimeName: 'acme-inactive', active: false },
      { ...declaration, runtimeName: 'acme-offline' }
    ]
    const sendRequest = vi.fn(async (_scope: string, _method: string, params: { serverName: string }) => {
      if (params.serverName === 'acme-offline') throw new Error('offline')
      return { data: [pluginServer(params.serverName, true)] }
    })
    installDesktopApiMock({ appServer: { sendConnectionRequest: sendRequest } })

    const { result } = renderHook(() => usePluginSettingsServers('acme', declarations))

    await waitFor(() => expect(result.current.map((server) => server.status.name)).toEqual(['acme-api']))
    expect(sendRequest.mock.calls.map(([, , params]) => params)).toEqual([
      { detail: 'toolsAndAuthOnly', serverName: 'acme-api' },
      { detail: 'toolsAndAuthOnly', serverName: 'acme-offline' }
    ])
  })

  it('refreshes capabilities when a management catalog is invalidated', async () => {
    let ready = false
    const declarations = [declaration]
    const sendRequest = vi.fn(async () => ({ data: [pluginServer('acme-api', ready)], nextCursor: null }))
    installDesktopApiMock({ appServer: { sendConnectionRequest: sendRequest } })

    const { result } = renderHook(() => usePluginSettingsServers('acme', declarations))
    await waitFor(() => expect(sendRequest).toHaveBeenCalledTimes(1))
    expect(result.current).toEqual([])

    ready = true
    act(() => {
      useMcpStore.getState().invalidateCatalog()
    })

    await waitFor(() => expect(result.current.map((server) => server.status.name)).toEqual(['acme-api']))
  })
})
