import { act, renderHook, waitFor } from '@testing-library/react'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { useMcpManagementData } from '../components/settings/panels/mcp/useMcpManagementData'
import { useConnectionStore } from '../stores/connectionStore'
import { useMcpStore, type McpServerStatusWire } from '../stores/mcpStore'
import { applyMcpNotification } from '../stores/mcpNotifications'
import { installDesktopApiMock } from './desktopApiMock'

function deferred<T>() {
  let resolve!: (value: T) => void
  const promise = new Promise<T>((done) => { resolve = done })
  return { promise, resolve }
}

function status(name: string) {
  return { name, enabled: true, startupState: 'ready' as const, transport: 'stdio' as const }
}

beforeEach(() => {
  localStorage.clear()
  useMcpStore.getState().reset()
  useConnectionStore.getState().setStatus({ status: 'connected', connectionKey: 'A', connectionId: 'A1' })
})

describe('MCP management scope', () => {
  it('shares discovery across remounts and keeps the last catalog visible while refreshing after five minutes', async () => {
    const first = deferred<{ data: McpServerStatusWire[] }>()
    const next = deferred<{ data: McpServerStatusWire[] }>()
    const discover = vi.fn().mockReturnValueOnce(first.promise).mockReturnValueOnce(next.promise)
    const sendConnectionRequest = vi.fn(async (_key: string, method: string) =>
      method === 'mcp/list' ? { servers: [status('api')] } : discover())
    installDesktopApiMock({ appServer: { sendConnectionRequest } })
    const open = () => renderHook(() => useMcpManagementData(true))

    open().unmount()
    const pending = open()
    expect(discover).toHaveBeenCalledTimes(1)
    await act(async () => first.resolve({ data: [{ ...status('api'), toolCount: 9 }] }))
    pending.unmount()

    const fresh = open()
    expect(fresh.result.current.mcpStatuses.api.toolCount).toBe(9)
    expect(sendConnectionRequest).toHaveBeenCalledTimes(2)
    fresh.unmount()

    const later = Date.now() + 5 * 60_000
    const clock = vi.spyOn(Date, 'now').mockReturnValue(later)
    const { result } = open()
    clock.mockRestore()
    expect(discover).toHaveBeenCalledTimes(2)
    expect(result.current.mcpLoading).toBe(false)
    expect(result.current.mcpStatuses.api.toolCount).toBe(9)
    await act(async () => next.resolve({ data: [{ ...status('api'), toolCount: 10 }] }))
    expect(result.current.mcpStatuses.api.toolCount).toBe(10)
  })

  it('retries failed discovery on reopen without losing the last successful catalog', async () => {
    const discover = vi.fn()
      .mockResolvedValueOnce({ data: [status('api')] })
      .mockRejectedValueOnce(new Error('disconnected'))
      .mockResolvedValueOnce({ data: [] })
    installDesktopApiMock({ appServer: { sendConnectionRequest: async (_key: string, method: string) =>
      method === 'mcp/list' ? { servers: [] } : discover() } })
    const { result, rerender } = renderHook((active: boolean) => useMcpManagementData(active), { initialProps: true })
    await waitFor(() => expect(result.current.mcpStatuses.api).toBeDefined())
    await act(async () => useMcpStore.getState().invalidateCatalog())
    expect(result.current.mcpStatuses.api).toBeDefined()
    rerender(false)
    rerender(true)
    await waitFor(() => expect(result.current.mcpStatuses).toEqual({}))
    expect(discover).toHaveBeenCalledTimes(3)
  })

  it('loads the new connection and discards old connection responses', async () => {
    const oldServers = deferred<{ servers: Array<{ name: string }> }>()
    const oldStatuses = deferred<{ data: Array<ReturnType<typeof status>> }>()
    const sendConnectionRequest = vi.fn((key: string, method: string) => {
      if (key === 'A') return method === 'mcp/list' ? oldServers.promise : oldStatuses.promise
      return Promise.resolve(method === 'mcp/list' ? { servers: [{ name: 'new' }] } : { data: [status('new')] })
    })
    installDesktopApiMock({ appServer: { sendConnectionRequest } })
    const { result } = renderHook(() => useMcpManagementData(true))
    await waitFor(() => expect(sendConnectionRequest).toHaveBeenCalledTimes(2))

    act(() => useConnectionStore.getState().setStatus({ status: 'connected', connectionKey: 'B', connectionId: 'B1' }))
    await waitFor(() => expect(result.current.mcpServers.map(server => server.name)).toEqual(['new']))
    await act(async () => {
      oldServers.resolve({ servers: [{ name: 'old' }] })
      oldStatuses.resolve({ data: [status('old')] })
    })

    expect(result.current.mcpServers.map(server => server.name)).toEqual(['new'])
    expect(Object.keys(result.current.mcpStatuses)).toEqual(['new'])
    expect(sendConnectionRequest).toHaveBeenCalledWith('B', 'mcp/list', {}, undefined, { connectionId: 'B1' })
  })

  it('discards an older refresh after newer results arrive on the same connection', async () => {
    const oldServers = deferred<{ servers: Array<{ name: string; command: string }> }>()
    const oldStatuses = deferred<{ data: McpServerStatusWire[] }>()
    let initialLoad = true
    const sendConnectionRequest = vi.fn((_key: string, method: string) => {
      if (initialLoad) return method === 'mcp/list' ? oldServers.promise : oldStatuses.promise
      return Promise.resolve(method === 'mcp/list'
        ? { servers: [{ name: 'server', command: 'new' }] }
        : { data: [status('server')] })
    })
    installDesktopApiMock({ appServer: { sendConnectionRequest } })
    const { result } = renderHook(() => useMcpManagementData(true))
    await waitFor(() => expect(sendConnectionRequest).toHaveBeenCalledTimes(2))

    initialLoad = false
    act(() => {
      applyMcpNotification({
        method: 'mcpServer/startupStatus/updated', connectionKey: 'A', connectionId: 'A1',
        params: { name: 'server', status: 'ready' }
      }, 'en')
    })
    await waitFor(() => expect(result.current.mcpServers[0]?.command).toBe('new'))
    await waitFor(() => expect(result.current.mcpStatuses.server?.startupState).toBe('ready'))
    await act(async () => {
      oldServers.resolve({ servers: [{ name: 'server', command: 'old' }] })
      oldStatuses.resolve({ data: [{ ...status('server'), startupState: 'starting' }] })
    })

    expect(result.current.mcpServers[0]?.command).toBe('new')
    expect(result.current.mcpStatuses.server?.startupState).toBe('ready')
  })

  it('refreshes authentication only after successful workspace OAuth on the current connection', async () => {
    let authStatus = 'notLoggedIn'
    const sendConnectionRequest = vi.fn(async (_key: string, method: string) => method === 'mcp/list'
      ? { servers: [] }
      : { data: [{ ...status('api'), authStatus }] })
    installDesktopApiMock({ appServer: { sendConnectionRequest } })
    const { result } = renderHook(() => useMcpManagementData(true))
    await waitFor(() => expect(result.current.mcpStatuses.api?.authStatus).toBe('notLoggedIn'))

    const method = 'mcpServer/oauthLogin/completed'
    const scope = { connectionKey: 'A', connectionId: 'A1' }
    const params = { name: 'api', success: true }
    act(() => {
      applyMcpNotification({ method, ...scope, connectionId: 'old', params }, 'en')
      applyMcpNotification({ method, ...scope, params: { ...params, threadId: 'thread' } }, 'en')
      applyMcpNotification({ method, ...scope, params: { ...params, success: false } }, 'en')
    })
    expect(sendConnectionRequest).toHaveBeenCalledTimes(2)

    authStatus = 'oAuth'
    act(() => { applyMcpNotification({ method, ...scope, params }, 'en') })
    await waitFor(() => expect(result.current.mcpStatuses.api?.authStatus).toBe('oAuth'))
  })

  it('refreshes management data only for current unscoped terminal notifications', async () => {
    let currentName = 'initial'
    const sendConnectionRequest = vi.fn(async (_key: string, method: string) =>
      method === 'mcp/list' ? { servers: [] } : { data: [status(currentName)] })
    installDesktopApiMock({ appServer: { sendConnectionRequest } })
    const { result } = renderHook(() => useMcpManagementData(true))
    await waitFor(() => expect(Object.keys(result.current.mcpStatuses)).toEqual(['initial']))

    const method = 'mcpServer/startupStatus/updated'
    const params = { name: 'initial', status: 'failed', durationMs: 12, threadId: 'thread-A', origin: { kind: 'plugin' } }
    act(() => {
      applyMcpNotification({ method, connectionKey: 'A', connectionId: 'A1', params }, 'en')
      applyMcpNotification({
        method, connectionKey: 'A', connectionId: 'A1',
        params: { ...params, origin: { kind: 'thread' }, durationMs: 47 }
      }, 'en')
      applyMcpNotification({ method, connectionKey: 'A', connectionId: 'old', params: { ...params, durationMs: 99 } }, 'en')
      applyMcpNotification({ method, connectionKey: 'B', connectionId: 'B1', params: { ...params, threadId: null } }, 'en')
    })
    expect(sendConnectionRequest).toHaveBeenCalledTimes(2)
    const measured = result.current.mcpStartupStats.initial
    expect(measured).toMatchObject({ status: 'failed', durationMs: 12 })
    expect(result.current.mcpStatuses.initial.startupState).toBe('ready')

    currentName = 'refreshed'
    act(() => {
      applyMcpNotification({
        method, connectionKey: 'A', connectionId: 'A1',
        params: { name: 'initial', status: 'ready' }
      }, 'en')
    })
    await waitFor(() => expect(Object.keys(result.current.mcpStatuses)).toEqual(['refreshed']))
    expect(result.current.mcpStartupStats.initial).toEqual(measured)
  })

  it('restores the last measurement by workspace and runtime name after reconnect', async () => {
    const sendConnectionRequest = vi.fn(async (_key: string, method: string) =>
      method === 'mcp/list' ? { servers: [] } : { data: [status('Local-API')] })
    installDesktopApiMock({ appServer: { sendConnectionRequest } })
    const notify = (name: string, status: string, durationMs?: number | null) =>
      applyMcpNotification({
        method: 'mcpServer/startupStatus/updated', connectionKey: 'A', connectionId: 'A1',
        params: { threadId: 'thread-A', name, status, durationMs }
      }, 'en')

    notify('Local-API', 'failed', 42)
    notify('local-api', 'ready', 0)
    notify('local-api', 'ready', null)
    notify('remote-api', 'failed', 15)
    notify('remote-api', 'cancelled')
    notify('unmeasured', 'starting')
    notify('unmeasured', 'ready')

    useMcpStore.getState().reset()
    useConnectionStore.getState().setStatus({ status: 'connected', connectionKey: 'B', connectionId: 'B1' })
    const { result } = renderHook(() => useMcpManagementData(true))
    await waitFor(() => expect(result.current.mcpStatuses['local-api']).toEqual(status('Local-API')))
    expect(result.current.mcpStartupStats).toEqual({})

    act(() => useConnectionStore.getState().setStatus({ status: 'connected', connectionKey: 'A', connectionId: 'A2' }))
    await waitFor(() => expect(result.current.mcpStatuses['local-api']).toEqual(status('Local-API')))
    expect(result.current.mcpStartupStats).toEqual({
      'local-api': { status: 'ready', durationMs: 0, receivedAtMs: expect.any(Number) },
      'remote-api': { status: 'failed', durationMs: 15, receivedAtMs: expect.any(Number) }
    })
  })
})
