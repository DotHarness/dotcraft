import { act, fireEvent, render, renderHook, screen, waitFor } from '@testing-library/react'
import { beforeEach, describe, expect, it, vi } from 'vitest'

import { LocaleProvider } from '../contexts/LocaleContext'
import { parseConfigInput } from '../components/plugins/settings/pluginConfigModel'
import { PluginConfigSettings } from '../components/plugins/settings/PluginConfigSettings'
import { PluginSettingsSection } from '../components/plugins/settings/PluginSettingsSection'
import { usePluginConfig, type PluginConfigState } from '../components/plugins/settings/usePluginConfig'
import { useConnectionStore } from '../stores/connectionStore'
import { installDesktopApiMock } from './desktopApiMock'

const snapshot = {
  schema: {
    fields: [
      { key: 'endpoint', type: 'text' as const, title: 'Endpoint' },
      { key: 'limit', type: 'number' as const, title: 'Limit', min: 1, max: 10 }
    ]
  },
  personal: { limit: 5 },
  workspace: { endpoint: 'https://example.test' },
  value: { endpoint: 'https://example.test', limit: 5 },
  writableScopes: ['personal', 'workspace'] as const
}

function formState(overrides: Partial<PluginConfigState>): PluginConfigState {
  return {
    declared: true,
    snapshot,
    loading: false,
    failed: false,
    pendingChange: null,
    set: vi.fn(),
    resetAll: vi.fn(),
    retry: vi.fn(),
    ...overrides
  }
}

function notDeclared(): Error {
  return Object.assign(new Error('not declared'), { rpcCode: -32099, data: { code: 'PluginConfigurationNotDeclared' } })
}

beforeEach(() => {
  useConnectionStore.setState((state) => ({
    capabilities: { ...state.capabilities, pluginConfiguration: true } as typeof state.capabilities,
    connectionEpoch: state.connectionEpoch + 1,
    connectionId: null,
    connectionKey: null
  }))
})

describe('plugin configuration settings', () => {
  it('stays hidden for a plugin without a settings schema', async () => {
    const sendRequestRaw = vi.fn(async () => { throw notDeclared() })
    installDesktopApiMock({ appServer: { sendRequestRaw, onNotificationRaw: () => () => {} } })

    const { result } = renderHook(() => usePluginConfig('acme', true))

    await waitFor(() => expect(sendRequestRaw).toHaveBeenCalledWith('plugin/config/get', { id: 'acme' }))
    await waitFor(() => expect(result.current.loading).toBe(false))
    expect(result.current.declared).toBe(false)
    expect(result.current.failed).toBe(false)
  })

  it('writes changes to the personal scope', async () => {
    const sendRequestRaw = vi.fn(async (method: string) => method === 'plugin/config/get'
      ? snapshot
      : { ...snapshot, personal: { limit: 7 }, value: { ...snapshot.value, limit: 7 } })
    installDesktopApiMock({ appServer: { sendRequestRaw, onNotificationRaw: () => () => {} } })

    const { result } = renderHook(() => usePluginConfig('acme', true))
    await waitFor(() => expect(result.current.declared).toBe(true))
    result.current.set('limit', 7)

    await waitFor(() => expect(result.current.snapshot?.value.limit).toBe(7))
    expect(sendRequestRaw).toHaveBeenCalledWith('plugin/config/mutate', {
      id: 'acme',
      scope: 'personal',
      operations: [{ op: 'set', key: 'limit', value: 7 }]
    })
  })

  it('ignores a read that finishes after the connection changed', async () => {
    const pending: Array<(value: unknown) => void> = []
    const sendRequestRaw = vi.fn(() => new Promise((resolve) => { pending.push(resolve) }))
    installDesktopApiMock({ appServer: { sendRequestRaw, onNotificationRaw: () => () => {} } })

    const { result } = renderHook(() => usePluginConfig('acme', true))
    await waitFor(() => expect(pending.length).toBeGreaterThan(0))
    const stale = pending.length
    act(() => useConnectionStore.setState((state) => ({ connectionEpoch: state.connectionEpoch + 1 })))
    await waitFor(() => expect(pending.length).toBeGreaterThan(stale))

    const current = { ...snapshot, value: { ...snapshot.value, limit: 9 } }
    await act(async () => { pending.slice(stale).forEach((resolve) => resolve(current)) })
    await act(async () => { pending.slice(0, stale).forEach((resolve) => resolve(snapshot)) })

    expect(result.current.snapshot?.value.limit).toBe(9)
  })

  it('locks workspace-set fields whatever their stored casing', () => {
    const state = formState({
      snapshot: {
        ...snapshot,
        workspace: { Endpoint: 'https://example.test' },
        value: { Endpoint: 'https://example.test', limit: 5 }
      }
    })
    render(<LocaleProvider loadSettings={false}><PluginConfigSettings state={state} /></LocaleProvider>)

    expect(screen.getByLabelText('Endpoint')).toBeDisabled()
    expect(screen.getByLabelText('Endpoint')).toHaveValue('https://example.test')
  })

  it('restores every personal override in one change', async () => {
    const stored = { ...snapshot, personal: { LIMIT: 5, endpoint: 'https://personal.test' } }
    const sendRequestRaw = vi.fn(async (method: string) => method === 'plugin/config/get'
      ? stored
      : { ...snapshot, personal: {} })
    installDesktopApiMock({ appServer: { sendRequestRaw, onNotificationRaw: () => () => {} } })

    const { result } = renderHook(() => usePluginConfig('acme', true))
    await waitFor(() => expect(result.current.snapshot).not.toBeNull())
    act(() => result.current.resetAll())

    await waitFor(() => expect(result.current.snapshot?.personal).toEqual({}))
    expect(sendRequestRaw).toHaveBeenCalledWith('plugin/config/mutate', {
      id: 'acme',
      scope: 'personal',
      operations: [{ op: 'unset', key: 'endpoint' }, { op: 'unset', key: 'limit' }]
    })
  })

  it('leaves an untouched list alone when focus moves away', () => {
    const tags = [' a ', '']
    const state = formState({
      snapshot: {
        schema: { fields: [{ key: 'tags', type: 'stringList' as const, title: 'Tags' }] },
        personal: { tags },
        workspace: {},
        value: { tags },
        writableScopes: ['personal']
      }
    })
    render(<LocaleProvider loadSettings={false}><PluginConfigSettings state={state} /></LocaleProvider>)

    const [first] = screen.getAllByPlaceholderText('Value')
    fireEvent.focus(first)
    fireEvent.blur(first, { relatedTarget: document.body })

    expect(state.set).not.toHaveBeenCalled()
  })

  it.each([false, true])('skips channel credentials and discovers only active MCP settings (active: %s)', async (active) => {
    const sendRequestRaw = vi.fn(async () => snapshot)
    const sendConnectionRequest = vi.fn(async () => ({ data: [] }))
    installDesktopApiMock({ appServer: { sendRequestRaw, sendConnectionRequest } })
    useConnectionStore.setState({ status: 'connected', connectionKey: 'local', connectionId: 'fixture-connection' })

    render(<LocaleProvider loadSettings={false}><PluginSettingsSection plugin={{
      id: 'fixture', key: 'fixture', displayName: 'Fixture', source: 'userglobal', rootPath: '/fixtures',
      installed: true, enabled: true, installable: false, removable: true,
      skills: [], functions: [], lspServers: [],
      mcpServers: [{ name: 'api', runtimeName: 'fixture-api', transport: 'stdio', enabled: true, active }],
      channel: {
        moduleId: 'fixture-standard', channelName: 'fixture', displayName: 'Fixture',
        packageName: '@example/channel', variant: 'standard', requiresInteractiveSetup: false,
        supportedTransports: ['websocket']
      }
    }} /></LocaleProvider>)

    if (active) {
      await waitFor(() => expect(sendConnectionRequest).toHaveBeenCalledWith(
        'local', 'mcpServerStatus/list', { detail: 'toolsAndAuthOnly', serverName: 'fixture-api' },
        expect.any(Number), { connectionId: 'fixture-connection' }
      ))
    } else {
      expect(sendConnectionRequest).not.toHaveBeenCalled()
    }
    expect(sendRequestRaw).not.toHaveBeenCalled()
  })

  it('validates typed numbers and JSON before saving', () => {
    const limit = snapshot.schema.fields[1]
    expect(parseConfigInput(limit, '3')).toEqual({ value: 3 })
    expect(parseConfigInput(limit, '12')).toEqual({ error: 'range' })
    expect(parseConfigInput({ key: 'advanced', type: 'json' }, '{"a":')).toEqual({ error: 'json' })
  })
})
