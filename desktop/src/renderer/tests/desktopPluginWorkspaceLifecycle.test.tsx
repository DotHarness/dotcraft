import type { DesktopPluginActivation, DesktopPluginHost } from '@dotcraft/plugin'
import { waitFor } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { DesktopPluginSource } from '../../shared/desktopPluginSource'
import { DesktopPluginRuntime } from '../plugins/desktopPluginLifecycle'
import { clearDesktopPluginRegistry, useDesktopPluginRegistry } from '../plugins/desktopPluginRegistry'
import { clearDesktopPluginError, observeDesktopPluginSource, prepareDesktopPluginWorkspaceChange, reportDesktopPluginError, retryDesktopPlugins, useDesktopPluginSource } from '../plugins/desktopPluginSource'
import { useConnectionStore } from '../stores/connectionStore'
import { usePluginStore, type PluginEntry } from '../stores/pluginStore'
import { useWorkspaceProjectsStore } from '../stores/workspaceProjectsStore'
import { installDesktopApiMock } from './desktopApiMock'

const revision = 'a'.repeat(64)
const localSourceKey = 'c'.repeat(64)
const plugin: PluginEntry = {
  id: 'sample-extension', key: 'sample-extension', displayName: 'Sample', version: '1.0.0', installed: true, enabled: true,
  installable: false, removable: true, source: 'local', rootPath: 'X:\\plugins\\sample-extension',
  desktop: { revision, entry: './desktop/dist/index.mjs' },
  functions: [], skills: [], mcpServers: [], lspServers: []
}
const localSource = (key: string): DesktopPluginSource => ({
  sourceKey: localSourceKey, workspacePath: `X:\\workspace-${key}`, remote: false, trusted: true, supported: true
})
function deferred<T>() {
  let resolve!: (value: T) => void
  const promise = new Promise<T>(accept => { resolve = accept })
  return { promise, resolve }
}
const icon = () => null
const activation = (dispose = vi.fn()): DesktopPluginActivation => ({
  mainViews: [{ id: 'main', label: { default: 'Sample' }, icon, component: () => null }], dispose
})
let source: DesktopPluginSource
let activate: ReturnType<typeof vi.fn>
let runtime: DesktopPluginRuntime
let stop: (() => void) | undefined
const sendRequest = vi.fn()
const oldDispose = vi.fn()
const removeModule = vi.fn()

beforeEach(() => {
  clearDesktopPluginRegistry()
  oldDispose.mockClear()
  removeModule.mockReset().mockResolvedValue({ ok: true })
  source = localSource('a')
  activate = vi.fn(() => activation(oldDispose))
  sendRequest.mockReset().mockResolvedValue({ plugins: [plugin], snapshotRevision: 0 })
  installDesktopApiMock({
    desktopPlugins: { context: async () => source },
    appServer: { sendRequest, sendRequestRaw: async () => ({ workspacePath: source.workspacePath, plugins: [], snapshotRevision: 0 }) }
  })
  usePluginStore.getState().resetForWorkspaceChange()
  usePluginStore.setState({ plugins: [plugin], catalogStatus: 'ready', hasCompleteCatalog: true })
  useConnectionStore.setState({ status: 'connected', connectionEpoch: 1, connectionKey: null, connectionId: null })
  useWorkspaceProjectsStore.setState({ foregroundWorkspacePath: source.workspacePath })
  useDesktopPluginSource.setState({ source: null, busy: false, errors: {} })
  runtime = new DesktopPluginRuntime({
    registerModule: async () => ({ entryUrl: 'sample.mjs', styleUrls: [] }),
    removeModule,
    importModule: async () => ({ activate: (host: DesktopPluginHost) => activate(host) })
  })
})
afterEach(async () => {
  stop?.()
  stop = undefined
  await runtime.stop()
  clearDesktopPluginRegistry()
  useWorkspaceProjectsStore.getState().reset()
})
async function start(): Promise<void> {
  stop = observeDesktopPluginSource(runtime)
  await waitFor(() => expect(useDesktopPluginRegistry.getState().generations.size).toBe(1))
}
function promote(key: string): void {
  source = localSource(key)
  useWorkspaceProjectsStore.setState({ foregroundWorkspacePath: source.workspacePath })
  useConnectionStore.getState().setStatus({ status: 'connected' })
}

describe('plugin workspace lifecycle', () => {
  it('keeps the same local generation through both resets and uses the target workspace', async () => {
    await start()
    const original = useDesktopPluginRegistry.getState().generations.get(plugin.id)!
    const host = activate.mock.calls[0][0] as DesktopPluginHost
    const list = deferred<unknown>()
    sendRequest.mockReturnValueOnce(list.promise)
    prepareDesktopPluginWorkspaceChange(true)
    usePluginStore.getState().resetForWorkspaceChange()
    promote('b')
    const loading = usePluginStore.getState().fetchPlugins()
    expect(useDesktopPluginRegistry.getState().generations.get(plugin.id)).toBe(original)
    list.resolve({ plugins: [plugin], snapshotRevision: 0 })
    await loading
    await waitFor(() => expect(useDesktopPluginSource.getState().busy).toBe(false))
    expect(useDesktopPluginRegistry.getState().generations.get(plugin.id)).toBe(original)
    expect(activate).toHaveBeenCalledOnce()
    expect(oldDispose).not.toHaveBeenCalled()
    expect(removeModule).not.toHaveBeenCalled()
    expect(host.session.workspacePath).toBe(source.workspacePath)
    expect(await host.appServer.request('plugin/list', { includeDisabled: true })).toMatchObject({ workspacePath: source.workspacePath })
    sendRequest.mockResolvedValueOnce({ plugins: [], snapshotRevision: 0 })
    await usePluginStore.getState().fetchPlugins()
    await waitFor(() => expect(oldDispose).toHaveBeenCalledOnce())
    expect(removeModule).toHaveBeenCalledWith({ pluginId: plugin.id, revision, sourceKey: localSourceKey })
  })

  it('keeps the local owner settings on its own external project without using the remote catalog or credentials', async () => {
    const sendRequestRaw = vi.fn()
    const sendConnectionRequest = vi.fn().mockResolvedValue({ value: { account: 'local' } })
    const listener = vi.fn()
    const connectionKey = 'remote:plugin:sample-extension:team'
    installDesktopApiMock({
      desktopPlugins: { context: async () => source },
      workspace: { registerExternalProject: async () => ({ projectId: connectionKey }) },
      appServer: { sendRequestRaw, sendConnectionRequest }
    })
    const local = { connectionKey: 'local-workspace', connectionId: 'local-id' }
    useConnectionStore.getState().setStatus({ status: 'connected', ...local })
    usePluginStore.setState({ plugins: [plugin, { ...plugin, id: 'unrelated' }] })
    let owner!: DesktopPluginHost
    activate.mockImplementation((host: DesktopPluginHost) => {
      if (host.plugin.id !== plugin.id) return activation()
      owner = host
      host.settings.onChange(listener)
      host.workspaces.registerExternalProject({ id: 'team', name: 'Team', endpoint: 'wss://example.org/team' })
      return { settingsPages: [{ id: 'account', label: { default: 'Account' }, component: () => null }] }
    })
    stop = observeDesktopPluginSource(runtime)
    const registry = () => useDesktopPluginRegistry.getState()
    await waitFor(() => expect(registry().generations.size).toBe(2))
    const page = registry().settingsPages[0]
    expect(page.pluginId).toBe(plugin.id)
    source = { sourceKey: 'external', workspacePath: '/team', remote: true, trusted: false, supported: false }
    prepareDesktopPluginWorkspaceChange(true)
    usePluginStore.getState().resetForWorkspaceChange()
    useConnectionStore.getState().setStatus({ status: 'connecting', connectionKey })
    await waitFor(() => expect(registry().generations.size).toBe(1))
    useConnectionStore.getState().setStatus({ status: 'connected', connectionKey, connectionId: 'external-id' })
    await waitFor(() => expect(useDesktopPluginSource.getState().source).toEqual(source))
    expect(registry().settingsPages[0]).toBe(page)
    source = { ...source, trusted: true, supported: true }
    usePluginStore.setState({
      plugins: [{ ...plugin, rootPath: '/remote/same-id' }], catalogStatus: 'ready', hasCompleteCatalog: true
    })
    await waitFor(() => expect(useDesktopPluginSource.getState().source).toEqual(source))
    expect(registry().settingsPages[0]).toBe(page)
    await owner.settings.get()
    expect(sendConnectionRequest).toHaveBeenLastCalledWith(local.connectionKey, 'plugin/config/get',
      { id: plugin.id }, undefined, { connectionId: local.connectionId })
    const operations = [{ op: 'set', key: 'account', value: 'new' }] as const
    sendConnectionRequest.mockResolvedValueOnce({ value: { account: 'new' } })
    await owner.settings.mutate('personal', operations)
    expect(sendConnectionRequest).toHaveBeenLastCalledWith(local.connectionKey, 'plugin/config/mutate',
      { id: plugin.id, scope: 'personal', operations }, undefined, { connectionId: local.connectionId })
    expect(listener).toHaveBeenCalledWith({ value: { account: 'new' } })
    sendConnectionRequest.mockRejectedValueOnce(new Error('Local connection closed'))
    await expect(owner.settings.mutate('personal', operations)).rejects.toThrow('Local connection closed')
    expect(sendRequestRaw).not.toHaveBeenCalled()

    useConnectionStore.getState().setStatus({
      status: 'connected', connectionKey: 'remote:plugin:sample-extension:unregistered', connectionId: 'other'
    })
    await waitFor(() => expect(registry().generations.size).toBe(0))
  })

  it('rebinds the settings listener when switching local workspaces', async () => {
    const sendConnectionRequest = vi.fn()
      .mockResolvedValueOnce({ value: { name: 'first' } })
      .mockResolvedValueOnce({ value: { name: 'second' } })
    installDesktopApiMock({
      desktopPlugins: { context: async () => source },
      appServer: { sendConnectionRequest }
    })
    const listener = vi.fn()
    activate.mockImplementation((host: DesktopPluginHost) => {
      host.settings.onChange(listener)
      return activation()
    })
    useConnectionStore.getState().setStatus({ status: 'connected', connectionKey: 'first', connectionId: 'id-1' })
    await start()
    source = localSource('b')
    useConnectionStore.getState().setStatus({ status: 'connected', connectionKey: 'second', connectionId: 'id-2' })
    usePluginStore.setState({ plugins: [plugin], catalogStatus: 'ready', hasCompleteCatalog: true })
    await waitFor(() => expect(listener).toHaveBeenCalledWith({ value: { name: 'second' } }))
    expect(sendConnectionRequest).toHaveBeenLastCalledWith('second', 'plugin/config/get',
      { id: plugin.id }, undefined, { connectionId: 'id-2' })
    expect(activate).toHaveBeenCalledOnce()
  })

  it('applies a successful disable after a catalog refresh failure', async () => {
    await start()
    sendRequest.mockRejectedValueOnce(new Error('Refresh unavailable'))
    await usePluginStore.getState().fetchPlugins()
    sendRequest.mockResolvedValueOnce({ plugin: { ...plugin, enabled: false }, snapshotRevision: 1, outcome: 'applied' })
    await usePluginStore.getState().togglePluginEnabled(plugin.id, false)
    await waitFor(() => expect(oldDispose).toHaveBeenCalledOnce())
    expect(useDesktopPluginRegistry.getState().generations.size).toBe(0)
  })

  it('disposes a late activation instead of publishing it into another workspace', async () => {
    await start()
    const intermediate = deferred<DesktopPluginActivation>()
    activate.mockReturnValueOnce(intermediate.promise)
    sendRequest.mockResolvedValueOnce({ plugins: [{ ...plugin, version: '2.0.0' }], snapshotRevision: 0 })
    promote('b')
    await usePluginStore.getState().fetchPlugins()
    await waitFor(() => expect(activate).toHaveBeenCalledTimes(2))
    const final = deferred<DesktopPluginActivation>()
    activate.mockReturnValueOnce(final.promise)
    promote('c')
    await usePluginStore.getState().fetchPlugins()
    await waitFor(() => expect(activate).toHaveBeenCalledTimes(3))
    const staleDispose = vi.fn()
    intermediate.resolve(activation(staleDispose))
    await waitFor(() => expect(staleDispose).toHaveBeenCalledOnce())
    expect(useDesktopPluginRegistry.getState().generations.size).toBe(0)
    final.resolve(activation())
    await waitFor(() => expect(useDesktopPluginRegistry.getState().generations.size).toBe(1))
  })

  it('uses a fresh attempt URL namespace when a workspace switch interrupts an in-flight import', async () => {
    const baseUrl = `dotcraft-plugin://${plugin.id}/source/${localSourceKey}/${revision}/index.mjs`
    let rejectFirstImport!: (reason: unknown) => void
    const firstImport = new Promise<unknown>((_resolve, reject) => { rejectFirstImport = reject })
    const importedUrls: string[] = []
    const importModule = vi.fn((url: string) => {
      importedUrls.push(url)
      if (importedUrls.length === 1) return firstImport
      return Promise.resolve({ activate: (host: DesktopPluginHost) => activate(host) })
    })
    runtime = new DesktopPluginRuntime({
      registerModule: async () => ({ entryUrl: baseUrl, styleUrls: [] }),
      removeModule,
      onError: reportDesktopPluginError,
      onActivated: clearDesktopPluginError,
      importModule
    })

    stop = observeDesktopPluginSource(runtime)
    await waitFor(() => expect(importModule).toHaveBeenCalledTimes(1))
    expect(importedUrls[0]).toBe(baseUrl)

    prepareDesktopPluginWorkspaceChange(true)
    usePluginStore.getState().resetForWorkspaceChange()
    promote('b')
    await usePluginStore.getState().fetchPlugins()

    await waitFor(() => expect(useDesktopPluginRegistry.getState().generations.size).toBe(1))
    expect(importedUrls).toEqual([
      baseUrl,
      `dotcraft-plugin://${plugin.id}/source/${localSourceKey}/attempt/1/${revision}/index.mjs`
    ])

    rejectFirstImport(new TypeError(`Failed to fetch dynamically imported module: ${baseUrl}`))
    await Promise.resolve()
    expect(useDesktopPluginSource.getState().errors).toEqual({})
  })

  it('advances the retry URL namespace after an import failure so retry recovers cleanly', async () => {
    const errorSpy = vi.spyOn(console, 'error').mockImplementation(() => {})
    const baseUrl = `dotcraft-plugin://${plugin.id}/source/${localSourceKey}/${revision}/index.mjs`
    const importedUrls: string[] = []
    const importModule = vi.fn(async (url: string) => {
      importedUrls.push(url)
      if (importedUrls.length === 1) {
        throw new TypeError(`Failed to fetch dynamically imported module: ${url}`)
      }
      return { activate: (host: DesktopPluginHost) => activate(host) }
    })
    runtime = new DesktopPluginRuntime({
      registerModule: async () => ({ entryUrl: baseUrl, styleUrls: [] }),
      removeModule,
      onError: reportDesktopPluginError,
      onActivated: clearDesktopPluginError,
      importModule
    })

    try {
      stop = observeDesktopPluginSource(runtime)
      await waitFor(() => expect(useDesktopPluginSource.getState().errors[plugin.id]).toContain('Failed to fetch'))
      expect(useDesktopPluginRegistry.getState().generations.size).toBe(0)

      retryDesktopPlugins()
      await waitFor(() => expect(useDesktopPluginRegistry.getState().generations.size).toBe(1))
      expect(importedUrls).toEqual([
        baseUrl,
        `dotcraft-plugin://${plugin.id}/source/${localSourceKey}/attempt/1/${revision}/index.mjs`
      ])
      expect(useDesktopPluginSource.getState().errors).toEqual({})
    } finally {
      errorSpy.mockRestore()
    }
  })

  it('advances the retry URL namespace when asynchronous activation fails or is interrupted by a workspace switch', async () => {
    const errorSpy = vi.spyOn(console, 'error').mockImplementation(() => {})
    const baseUrl = `dotcraft-plugin://${plugin.id}/source/${localSourceKey}/${revision}/index.mjs`
    const importedUrls: string[] = []
    let rejectInterruptedActivation!: (reason: unknown) => void
    const interruptedActivation = new Promise<DesktopPluginActivation>((_resolve, reject) => {
      rejectInterruptedActivation = reject
    })
    const importModule = vi.fn(async (url: string) => {
      importedUrls.push(url)
      const call = importedUrls.length
      return {
        activate: async (host: DesktopPluginHost) => {
          if (call === 1) throw new TypeError(`Failed to fetch dynamically imported module: ${new URL('./feature.mjs', url).toString()}`)
          if (call === 2) return interruptedActivation
          return activate(host)
        }
      }
    })
    runtime = new DesktopPluginRuntime({
      registerModule: async () => ({ entryUrl: baseUrl, styleUrls: [] }),
      removeModule,
      onError: reportDesktopPluginError,
      onActivated: clearDesktopPluginError,
      importModule
    })

    try {
      stop = observeDesktopPluginSource(runtime)
      await waitFor(() => expect(useDesktopPluginSource.getState().errors[plugin.id]).toContain('Failed to fetch'))
      expect(useDesktopPluginRegistry.getState().generations.size).toBe(0)

      retryDesktopPlugins()
      await waitFor(() => expect(importModule).toHaveBeenCalledTimes(2))

      prepareDesktopPluginWorkspaceChange(true)
      usePluginStore.getState().resetForWorkspaceChange()
      promote('b')
      await usePluginStore.getState().fetchPlugins()

      await waitFor(() => expect(useDesktopPluginRegistry.getState().generations.size).toBe(1))
      expect(importedUrls).toEqual([
        baseUrl,
        `dotcraft-plugin://${plugin.id}/source/${localSourceKey}/attempt/1/${revision}/index.mjs`,
        `dotcraft-plugin://${plugin.id}/source/${localSourceKey}/attempt/2/${revision}/index.mjs`
      ])

      rejectInterruptedActivation(new TypeError('Failed to fetch dynamically imported module'))
      await Promise.resolve()
      expect(useDesktopPluginSource.getState().errors).toEqual({})
    } finally {
      errorSpy.mockRestore()
    }
  })
})
