import { beforeEach, describe, expect, it, vi } from 'vitest'
import { installDesktopApiMock } from './desktopApiMock'
import { act, fireEvent, render, screen, waitFor, within } from '@testing-library/react'
import { LocaleProvider } from '../contexts/LocaleContext'
import { SettingsView } from '../components/settings/SettingsView'
import { SettingsSidebar } from '../components/layout/SettingsSidebar'
import { useConnectionStore } from '../stores/connectionStore'
import { applyMcpNotification } from '../stores/mcpNotifications'
import { useMcpStore } from '../stores/mcpStore'
import { useConfigStore } from '../stores/configStore'
import { useModelCatalogStore } from '../stores/modelCatalogStore'
import { useProvidersStore } from '../stores/providersStore'
import { activateTestWorkspace, testWorkspaceScope } from './workspaceResourceFixtures'
import { activateWorkspaceResources } from '../stores/providerConnectionScope'
import { chooseValueIn } from './selectHarness'
import { usePendingRestartStore } from '../stores/pendingRestartStore'
import { useToastStore } from '../stores/toastStore'
import { useUIStore } from '../stores/uiStore'
import { useWorkspaceProjectsStore } from '../stores/workspaceProjectsStore'
import type { ModelPreference } from '../../shared/modelPreference'

vi.mock('../components/conversation/AnimatedEffortLabel', () => ({
  AnimatedEffortLabel: ({ label }: { label: string }) => <span>{label}</span>
}))

const settingsGet = vi.fn()
const settingsSet = vi.fn()
const appServerSendRequest = vi.fn()
const appServerRestartManaged = vi.fn()
const appServerApplyConnectionSettings = vi.fn()

const providerListResult = {
  providers: [
    {
      id: 'openai',
      displayName: 'OpenAI',
      protocol: 'openai-chat-completions',
      hasApiKey: true,
      endPoint: 'https://api.deepseek.com/v1',
      networkTimeoutSeconds: null,
    },
    {
      id: 'openai-chat',
      displayName: 'OpenAI Chat',
      protocol: 'openai-chat-completions',
      hasApiKey: true,
      endPoint: 'https://api.openai.com/v1',
      networkTimeoutSeconds: null,
    },
    {
      id: 'openai-responses',
      displayName: 'OpenAI Responses',
      protocol: 'openai-responses',
      hasApiKey: true,
      endPoint: '',
      networkTimeoutSeconds: null,
      supportsImageGeneration: true,
    },
    {
      id: 'anthropic-main',
      displayName: 'Anthropic',
      protocol: 'anthropic-messages',
      hasApiKey: true,
      endPoint: 'https://api.anthropic.com',
      networkTimeoutSeconds: null,
    }
  ]
}

function preference(model: string): ModelPreference {
  return {
    model,
    reasoning: { enabled: false, effort: 'medium', output: 'full' },
    speed: 'standard',
  }
}

let serverConfig: Record<string, any> = {}

function writeServerConfig(keyPath: string, value: unknown): void {
  const segments = keyPath.split('.')
  let target = serverConfig
  for (const segment of segments.slice(0, -1)) {
    target[segment] = { ...(target[segment] ?? {}) }
    target = target[segment]
  }
  target[segments[segments.length - 1]] = value
}

function expectWrite(keyPath: string, value: unknown): void {
  expect(appServerSendRequest).toHaveBeenCalledWith(
    'config/value/write',
    { keyPath, value, mergeStrategy: 'replace' },
    20_000
  )
}

function expectBatchWrite(edits: Record<string, unknown>): void {
  expect(appServerSendRequest).toHaveBeenCalledWith('config/batchWrite', {
    edits: Object.entries(edits).map(([keyPath, value]) => ({ keyPath, value, mergeStrategy: 'replace' }))
  }, 20_000)
}

async function chooseModelPickerValue(label: string, model: string): Promise<void> {
  const trigger = await screen.findByRole('button', { name: label })
  await waitFor(() => expect(trigger).not.toBeDisabled())
  fireEvent.click(trigger)
  const panel = await screen.findByRole('dialog', { name: 'Select model' })
  const [modelButton] = within(panel).getAllByRole('button').filter((button) => button.getAttribute('aria-haspopup') === 'menu')
  fireEvent.click(modelButton)
  fireEvent.click(within(panel).getByRole('menuitem', { name: /Model/ }))
  fireEvent.click(await screen.findByRole('option', { name: model }))
}

function PendingRestartHarness(): JSX.Element | null {
  const visible = usePendingRestartStore((s) => s.visible)
  const applying = usePendingRestartStore((s) => s.applying)
  const messageKey = usePendingRestartStore((s) => s.messageKey)
  const applyKey = usePendingRestartStore((s) => s.applyKey)
  const apply = usePendingRestartStore((s) => s.apply)
  const ignore = usePendingRestartStore((s) => s.ignore)
  if (!visible) return null
  const message = messageKey === 'settings.pendingReconnect.message'
    ? 'Connection changes are staged. Apply them to connect to the remote AppServer.'
    : 'Changes require a service restart to take effect'
  const applyLabel = applyKey === 'settings.pendingReconnect.apply' ? 'Apply & Connect' : 'Apply & Restart'
  return (
    <div role="status">
      <span>{message}</span>
      <button type="button" onClick={() => ignore()} disabled={applying}>Ignore</button>
      <button type="button" onClick={() => void apply()} disabled={applying}>{applyLabel}</button>
    </div>
  )
}

function renderView() {
  return render(
    <LocaleProvider>
      <PendingRestartHarness />
      <div style={{ display: 'flex', height: 800 }}>
        <SettingsSidebar />
        <SettingsView workspacePath="C:\\sample\\workspace" />
      </div>
    </LocaleProvider>
  )
}

function enableProviderManagement(): void {
  useConnectionStore.setState({
    status: 'connected',
    capabilities: {
      workspaceConfigManagement: true,
      memoryManagement: true,
      providerManagement: true,
      modelCatalogManagement: true
    }
  })
}

describe('SettingsView', () => {
  beforeEach(() => {
    vi.clearAllMocks()
    usePendingRestartStore.getState().clear()
    useToastStore.setState({ toasts: [] })
    useUIStore.setState({
      settingsOpen: true,
      activeSettingsTab: 'general',
      sidebarCollapsed: false
    })
    useUIStore.getState().setShowThinkingContent(true)
    delete (window as Window & { __confirmDialog?: unknown }).__confirmDialog

    serverConfig = {
      ProviderId: 'openai',
      ProviderPreferences: {},
      InstantInterruptEnabled: true,
      PromptSuggestions: { Enabled: true },
      Memory: { Enabled: true },
      Skills: { IncludeSharedSkills: true },
      Dreams: { Enabled: true, Interval: '1.00:00:00' },
      Permissions: { DefaultApprovalPolicy: 'default' },
      Tools: { CodeMode: { Mode: 'Only' }, ImageGeneration: { Enabled: true, Provider: null } }
    }

    settingsGet.mockResolvedValue({ locale: 'en', connectionMode: 'stdio' })
    settingsSet.mockResolvedValue(undefined)
    appServerSendRequest.mockImplementation(async (method: string, params?: Record<string, unknown>) => {
      if (method === 'config/read') {
        return {
          config: structuredClone(serverConfig),
          origins: {},
          ...(params?.includeLayers === true
            ? { layers: [{ name: { type: 'user' }, version: 'sha256:user', config: structuredClone(serverConfig) }] }
            : {})
        }
      }
      if (method === 'config/value/write' || method === 'config/batchWrite') {
        const edits = method === 'config/batchWrite'
          ? params?.edits as Array<{ keyPath: string; value: unknown }>
          : [params as { keyPath: string; value: unknown }]
        for (const edit of edits) writeServerConfig(edit.keyPath, edit.value)
        return { status: 'ok', version: 'sha256:test', filePath: 'C:\\sample\\workspace\\.craft\\config.json' }
      }
      if (method === 'dreams/list') {
        return { runs: [] }
      }
      if (method === 'channel/list') {
        return { channels: [] }
      }
      if (method === 'provider/list') {
        return providerListResult
      }
      if (method === 'model/list') {
        return {
          success: true,
          models: [
            { id: params?.providerId === 'anthropic-main' ? 'claude-sonnet-4-5' : 'deepseek-v4-pro' }
          ]
        }
      }
      if (method === 'provider/test') {
        return {
          success: true,
          protocol: 'anthropic-messages',
          models: [
            { id: 'claude-sonnet-4-5' },
            { id: 'claude-opus-4-1' }
          ]
        }
      }
      return {}
    })
    appServerRestartManaged.mockResolvedValue(undefined)
    appServerApplyConnectionSettings.mockResolvedValue(undefined)

    installDesktopApiMock({
      platform: 'win32',
      settings: { get: settingsGet, set: settingsSet, areSystemNotificationsOff: vi.fn().mockResolvedValue(false) },
      appServer: {
        sendRequest: appServerSendRequest,
        onNotification: () => () => undefined,
        restartManaged: appServerRestartManaged,
        applyConnectionSettings: appServerApplyConnectionSettings,
        getResolvedBinary: vi.fn().mockResolvedValue({ path: null }),
        pickBinary: vi.fn()
      },
      workspace: {
        pickFolder: vi.fn(),
        viewer: { browserUse: { clearData: vi.fn() } }
      },
      shell: { openExternal: vi.fn() },
      updates: { getState: vi.fn().mockResolvedValue({ status: 'unsupported', currentVersion: '0.0.0' }) }
    })

    useConnectionStore.getState().reset()
    useMcpStore.getState().reset()
    useConnectionStore.setState({
      status: 'connected',
      capabilities: {
        workspaceConfigManagement: true,
        memoryManagement: true
      }
    })
    activateTestWorkspace()
  })

  it('discovers MCP servers only while the MCP tab is open', async () => {
    useConnectionStore.setState({ capabilities: { mcpManagement: true } })
    renderView()
    const queries = () => appServerSendRequest.mock.calls.filter(([method]) => method === 'mcpServerStatus/list')
    expect(queries()).toHaveLength(0)

    await act(async () => useUIStore.getState().setActiveSettingsTab('mcp'))
    expect(queries()).toEqual([['mcpServerStatus/list', { detail: 'toolsAndAuthOnly' }, expect.any(Number)]])
    expect(queries()[0][2]).toBeGreaterThan(30_000)
    expect(appServerSendRequest).toHaveBeenCalledWith('mcp/list', {})

    await act(async () => useUIStore.getState().setActiveSettingsTab('general'))
    await act(async () => useConnectionStore.setState({ connectionId: 'next' }))
    expect(queries()).toHaveLength(1)
  })

  it('offers plugin navigation only after discovery identifies the configured plugin', async () => {
    useConnectionStore.setState({ capabilities: { mcpManagement: true, mcpServerOrigins: true } })
    useUIStore.getState().setActiveSettingsTab('mcp')
    const discovery = Promise.withResolvers<{ data: unknown[] }>()
    const server = { name: 'fixture', enabled: true, transport: 'stdio', origin: { kind: 'plugin', pluginId: 'example' } }
    const request = appServerSendRequest.getMockImplementation()!
    appServerSendRequest.mockImplementation(async (method, params) => {
      if (method === 'mcp/list') return { servers: [server, { name: 'local', enabled: true, transport: 'stdio' }] }
      if (method === 'mcpServerStatus/list') return discovery.promise
      return request(method, params)
    })
    renderView()
    await screen.findByRole('switch', { name: 'Toggle MCP server local' })
    const viewPlugin = () => screen.queryByRole('button', { name: 'View plugin' })
    expect(viewPlugin()).toBeNull()
    await act(async () => discovery.resolve({ data: [{ ...server, startupState: 'error' }] }))
    expect(viewPlugin()).toBeEnabled()
  })

  it('keeps toggles usable through discovery failure and refreshes once per change or manual reload', async () => {
    useConnectionStore.setState({ capabilities: { mcpManagement: true } })
    useUIStore.getState().setActiveSettingsTab('mcp')
    const discovery = Promise.withResolvers<never>()
    const server = { name: 'api', transport: 'stdio', command: 'server', enabled: true }
    const request = appServerSendRequest.getMockImplementation()!
    appServerSendRequest.mockImplementation(async (method, params) => {
      if (method === 'mcp/list') return { servers: [{ ...server }] }
      if (method === 'mcpServerStatus/list') return discovery.promise
      if (method === 'mcp/upsert') {
        server.enabled = params.server.enabled
        applyMcpNotification({
          method: 'config/changed', ...testWorkspaceScope, params: { source: method, regions: ['mcp'] }
        }, 'en')
        return { server }
      }
      return request(method, params)
    })
    renderView()
    const toggle = () => screen.getByRole('switch', { name: 'Toggle MCP server api' })
    await waitFor(() => expect(toggle()).toBeEnabled())
    await act(async () => discovery.reject(new Error('Discovery failed')))
    expect(toggle()).toBeEnabled()

    await act(async () => fireEvent.click(toggle()))
    expect(toggle()).toHaveAttribute('aria-checked', 'false')
    const calls = (method: string) => appServerSendRequest.mock.calls.filter(([name]) => name === method)
    expect(calls('mcp/upsert')).toHaveLength(1)
    expect(calls('mcp/list')).toHaveLength(2)
    expect(calls('mcpServerStatus/list')).toHaveLength(2)

    await act(async () => fireEvent.click(screen.getByRole('button', { name: 'Reload MCP servers' })))
    expect(calls('config/mcpServer/reload')).toHaveLength(1)
    expect(calls('mcp/list')).toHaveLength(3)
    expect(calls('mcpServerStatus/list')).toHaveLength(3)
  })

  it('saves the shared skills toggle and restarts managed AppServer', async () => {
    renderView()

    fireEvent.click(await screen.findByRole('button', { name: 'General' }))
    const toggle = await screen.findByRole('switch', { name: 'Use shared skills' })
    await waitFor(() => expect(toggle).toHaveAttribute('aria-checked', 'true'))

    fireEvent.click(toggle)

    await waitFor(() => {
      expectWrite('Skills.IncludeSharedSkills', false)
    })

    fireEvent.click(await screen.findByRole('button', { name: 'Apply & Restart' }))

    await waitFor(() => {
      expect(appServerRestartManaged).toHaveBeenCalledOnce()
    })
  })

  it('does not restart the local managed AppServer from shared skills while an external plugin project is foreground', async () => {
    useWorkspaceProjectsStore.setState({ foregroundProjectId: 'remote:plugin:acme.team:payments' })
    try {
      renderView()

      fireEvent.click(await screen.findByRole('button', { name: 'General' }))
      const toggle = await screen.findByRole('switch', { name: 'Use shared skills' })
      await waitFor(() => expect(toggle).toHaveAttribute('aria-checked', 'true'))

      fireEvent.click(toggle)

      await waitFor(() => {
        expectWrite('Skills.IncludeSharedSkills', false)
      })

      fireEvent.click(await screen.findByRole('button', { name: 'Apply & Restart' }))

      await waitFor(() => {
        expect(screen.queryByRole('button', { name: 'Apply & Restart' })).toBeNull()
      })
      expect(appServerRestartManaged).not.toHaveBeenCalled()
    } finally {
      useWorkspaceProjectsStore.getState().reset()
    }
  })

  it('auto-selects the first listed model when switching provider invalidates the workspace model', async () => {
    enableProviderManagement()
    renderView()

    fireEvent.click(await screen.findByRole('button', { name: 'Model providers' }))
    await chooseModelPickerValue('Main model', 'deepseek-v4-pro')

    await waitFor(() => {
      expectWrite('ProviderPreferences.openai', preference('deepseek-v4-pro'))
    })
    appServerSendRequest.mockClear()

    fireEvent.click(screen.getByRole('button', { name: 'Providers' }))
    fireEvent.click(screen.getByRole('button', { name: 'Use provider Anthropic' }))

    await waitFor(() => {
      expectBatchWrite({
        ProviderId: 'anthropic-main',
        'ProviderPreferences.anthropic-main': preference('claude-sonnet-4-5')
      })
    })
  })

  it('shows a page segment from the top after scrolling another one', async () => {
    enableProviderManagement()
    renderView()
    fireEvent.click(await screen.findByRole('button', { name: 'Model providers' }))
    const page = screen.getByRole('main')
    page.scrollTop = 300
    fireEvent.click(await screen.findByRole('button', { name: 'Providers' }))
    expect(page.scrollTop).toBe(0)
  })

  it('saves the endpoint of the preset a saved provider switches to', async () => {
    enableProviderManagement()
    renderView()
    fireEvent.click(await screen.findByRole('button', { name: 'Model providers' }))
    fireEvent.click(await screen.findByRole('button', { name: 'Providers' }))
    fireEvent.click(await screen.findByRole('button', { name: 'Edit provider Anthropic' }))
    await chooseValueIn(await screen.findByRole('combobox', { name: 'Provider' }), 'deepseek')
    appServerSendRequest.mockClear()
    fireEvent.click(screen.getByRole('button', { name: 'Update provider' }))

    await waitFor(() => expect(appServerSendRequest).toHaveBeenCalledWith('config/batchWrite', {
      edits: [{ keyPath: 'Providers.anthropic-main', value: { EndPoint: 'https://api.deepseek.com/anthropic' }, mergeStrategy: 'upsert' }]
    }, 20_000))
  })

  it('removes a saved provider key only when it is cleared', async () => {
    enableProviderManagement()
    renderView()
    fireEvent.click(await screen.findByRole('button', { name: 'Model providers' }))
    fireEvent.click(await screen.findByRole('button', { name: 'Providers' }))
    fireEvent.click(await screen.findByRole('button', { name: 'Edit provider Anthropic' }))
    const key = await screen.findByLabelText('API key')
    expect(key).toHaveValue('')
    fireEvent.change(key, { target: { value: 'sk-new' } })
    fireEvent.change(key, { target: { value: '' } })
    fireEvent.click(screen.getByRole('button', { name: 'Clear saved value' }))
    fireEvent.click(screen.getByRole('button', { name: 'Update provider' }))
    await waitFor(() => expect(appServerSendRequest).toHaveBeenCalledWith('config/batchWrite', {
      edits: [{ keyPath: 'Providers.anthropic-main', value: { ApiKey: null }, mergeStrategy: 'upsert' }]
    }, 20_000))
  })

  it('keeps a saved web search key through a blank edit and removes it when cleared', async () => {
    enableProviderManagement()
    serverConfig.Tools = { Web: { ExaApiKey: '***' } }
    renderView()
    fireEvent.click(await screen.findByRole('button', { name: 'Model providers' }))
    await screen.findByRole('button', { name: 'Clear saved value' })
    const key = screen.getByLabelText('Exa API key')
    fireEvent.change(key, { target: { value: 'typed' } })
    fireEvent.change(key, { target: { value: '' } })
    fireEvent.keyDown(key, { key: 'Enter' })
    fireEvent.click(screen.getByRole('button', { name: 'Clear saved value' }))
    await waitFor(() => expectWrite('Tools.Web.ExaApiKey', null))
    expect(appServerSendRequest.mock.calls.filter(([, params]) => params?.keyPath === 'Tools.Web.ExaApiKey')).toHaveLength(1)
  })

  describe('provider sign-in', () => {
    let account: Record<string, unknown> | null
    let notify: (payload: unknown) => void
    const login = (status: string) => ({
      loginId: 'login-1', providerId: 'chatgpt', status, revision: status === 'waiting' ? 1 : 2, event: null, prompt: null, promptId: null
    })
    const providerWrites = () => appServerSendRequest.mock.calls
      .filter(([method]) => method === 'config/batchWrite')
      .flatMap(([, params]) => params.edits as Array<{ keyPath: string; value: Record<string, unknown> | null }>)
      .filter((edit) => edit.keyPath.startsWith('Providers.'))

    beforeEach(() => {
      account = null
      enableProviderManagement()
      const request = appServerSendRequest.getMockImplementation()!
      appServerSendRequest.mockImplementation(async (method: string, params?: Record<string, any>) => {
        if (method === 'provider/list') return { providers: [...providerListResult.providers, ...(account ? [account] : [])] }
        if (method === 'provider/auth/status') return { isAuthenticated: false }
        if (method === 'provider/auth/login') return login('waiting')
        if (method === 'provider/auth/state') return login('waiting')
        if (method === 'provider/auth/cancel') {
          queueMicrotask(() => notify({ method: 'provider/auth/updated', params: login('cancelled') }))
          return {}
        }
        if (method === 'config/batchWrite') {
          const edit = params!.edits.find((entry: { keyPath: string }) => entry.keyPath === 'Providers.chatgpt')
          if (edit) {
            account = edit.value && {
              id: 'chatgpt', displayName: 'ChatGPT', protocol: 'openai-responses', hasApiKey: false, endPoint: '',
              authMethod: 'chatgptOAuth', isAuthenticated: false
            }
          }
        }
        return request(method, params)
      })
      const listeners = new Set<(payload: unknown) => void>()
      notify = (payload) => act(() => listeners.forEach((listener) => listener(payload)))
      window.api.appServer.onNotification = ((listener: (payload: unknown) => void) => {
        listeners.add(listener)
        return () => listeners.delete(listener)
      }) as typeof window.api.appServer.onNotification
    })

    async function openProviders(): Promise<void> {
      renderView()
      fireEvent.click(await screen.findByRole('button', { name: 'Model providers' }))
      fireEvent.click(await screen.findByRole('button', { name: 'Providers' }))
    }

    async function startNewSignIn(): Promise<void> {
      await openProviders()
      fireEvent.click(await screen.findByRole('button', { name: 'New provider' }))
      await chooseValueIn(await screen.findByRole('combobox', { name: 'Provider' }), 'chatgpt')
      fireEvent.click(screen.getByRole('button', { name: 'Sign in' }))
      await waitFor(() => expect(appServerSendRequest).toHaveBeenCalledWith(
        'provider/auth/login', expect.objectContaining({ providerId: 'chatgpt' }), expect.any(Number)
      ))
    }

    it.each(['cancelled', 'failed'])('removes a new provider once and keeps the default when its sign-in is %s', async (outcome) => {
      await startNewSignIn()
      const cancel = await screen.findByRole('button', { name: 'Cancel' })
      if (outcome === 'cancelled') fireEvent.click(cancel)
      else notify({ method: 'provider/auth/updated', params: login('failed') })

      await screen.findByRole('button', { name: 'Sign in' })
      await waitFor(() => expect(account).toBeNull())
      expect(providerWrites().map(({ keyPath, value }) => [keyPath, value === null])).toEqual([
        ['Providers.chatgpt', false], ['Providers.chatgpt', true]
      ])
      expect(serverConfig.ProviderId).toBe('openai')
    })

    it('keeps the new provider and returns to the list once signed in', async () => {
      await startNewSignIn()
      await screen.findByRole('button', { name: 'Cancel' })
      account = { ...account, isAuthenticated: true }
      notify({ method: 'provider/auth/updated', params: { ...login('completed'), authentication: { isAuthenticated: true } } })

      await screen.findByRole('button', { name: 'Edit provider ChatGPT' })
      expect(providerWrites()).toHaveLength(1)
      expect(serverConfig.ProviderId).toBe('openai')
    })

    it('keeps a saved provider when signing in to it again is cancelled', async () => {
      account = {
        id: 'chatgpt', displayName: 'ChatGPT', protocol: 'openai-responses', hasApiKey: false, endPoint: '',
        authMethod: 'chatgptOAuth', isAuthenticated: false
      }
      await openProviders()
      fireEvent.click(await screen.findByRole('button', { name: 'Edit provider ChatGPT' }))
      fireEvent.click(await screen.findByRole('button', { name: 'Sign in' }))
      fireEvent.click(await screen.findByRole('button', { name: 'Cancel' }))

      await screen.findByRole('button', { name: 'Update provider' })
      expect(providerWrites()).toEqual([])
    })
  })

  it('restores each provider remembered model when switching back and forth', async () => {
    enableProviderManagement()
    renderView()

    fireEvent.click(await screen.findByRole('button', { name: 'Model providers' }))

    await chooseModelPickerValue('Main model', 'deepseek-v4-pro')
    await waitFor(() => {
      expectWrite('ProviderPreferences.openai', preference('deepseek-v4-pro'))
    })

    appServerSendRequest.mockClear()
    fireEvent.click(screen.getByRole('button', { name: 'Providers' }))
    fireEvent.click(screen.getByRole('button', { name: 'Use provider Anthropic' }))
    await waitFor(() => {
      expectBatchWrite({
        ProviderId: 'anthropic-main',
        'ProviderPreferences.anthropic-main': preference('claude-sonnet-4-5')
      })
    })

    appServerSendRequest.mockClear()
    fireEvent.click(screen.getByRole('button', { name: 'Use provider OpenAI' }))
    await waitFor(() => {
      expectBatchWrite({
        ProviderId: 'openai',
        'ProviderPreferences.openai': preference('deepseek-v4-pro')
      })
    })
  })

  it('reuses loaded workspace configuration, provider details and models when Settings remounts', async () => {
    enableProviderManagement()
    serverConfig.ProviderPreferences = { openai: preference('deepseek-v4-pro') }
    const first = renderView()
    await waitFor(() => {
      expect(useConfigStore.getState().confirmed).toBe(true)
      expect(useProvidersStore.getState().status).toBe('ready')
      expect(useModelCatalogStore.getState().getCatalog('openai').status).toBe('ready')
    })
    const resourceReads = () => appServerSendRequest.mock.calls
      .filter(([method]) => ['config/read', 'provider/list', 'model/list'].includes(method)).map(([method]) => method)
    const reads = resourceReads()
    first.unmount()

    renderView()
    fireEvent.click(await screen.findByRole('button', { name: 'Model providers' }))

    expect(resourceReads()).toEqual(reads)
    expect(reads.filter((method) => method === 'config/read')).toHaveLength(1)
    expect(reads.filter((method) => method === 'provider/list')).toHaveLength(1)
    const requestedProviders = appServerSendRequest.mock.calls
      .filter(([method]) => method === 'model/list')
      .map(([, params]) => params.providerId)
    expect(requestedProviders).toContain('openai')
    expect(new Set(requestedProviders).size).toBe(requestedProviders.length)
  })

  it('does not seed a missing model preference from an unconfirmed cached configuration', async () => {
    enableProviderManagement()
    await useConfigStore.getState().refresh()
    await useProvidersStore.getState().reload()
    await useModelCatalogStore.getState().loadIfNeeded(false, 'openai')
    activateWorkspaceResources(null)
    activateWorkspaceResources(testWorkspaceScope)
    appServerSendRequest.mockClear()

    renderView()
    fireEvent.click(await screen.findByRole('button', { name: 'Model providers' }))
    expect(useConfigStore.getState().confirmed).toBe(false)
    expect(appServerSendRequest.mock.calls.filter(([method]) => method.startsWith('config/'))).toEqual([])

    serverConfig.ProviderPreferences = { openai: preference('deepseek-v4-pro') }
    await act(async () => { await useConfigStore.getState().refresh() })
    expect(appServerSendRequest.mock.calls.filter(([method]) => method === 'config/value/write' || method === 'config/batchWrite'))
      .toEqual([])
  })

  it('offers a retry when the shared provider list fails to load', async () => {
    enableProviderManagement()
    const request = appServerSendRequest.getMockImplementation()!
    let failed = false
    appServerSendRequest.mockImplementation((method: string, ...args: unknown[]) => {
      if (method === 'provider/list' && !failed) {
        failed = true
        return Promise.reject(new Error('provider service unavailable'))
      }
      return request(method, ...args)
    })
    renderView()
    fireEvent.click(await screen.findByRole('button', { name: 'Retry' }))

    await waitFor(() => expect(useProvidersStore.getState()).toMatchObject({ status: 'ready', error: null }))
    expect(appServerSendRequest.mock.calls.filter(([method]) => method === 'provider/list')).toHaveLength(2)
  })

  it('does not persist remote connection edits when connection apply fails', async () => {
    appServerApplyConnectionSettings.mockRejectedValueOnce(new Error('Remote AppServer did not respond within 10 seconds.'))
    renderView()

    fireEvent.click(await screen.findByRole('button', { name: 'Connections' }))
    const modeSelect = await screen.findByRole('combobox', { name: 'Mode' }, { timeout: 5000 }) as HTMLSelectElement
    await chooseValueIn(modeSelect, 'remote')
    fireEvent.change(await screen.findByLabelText('Remote WebSocket URL'), {
      target: { value: 'ws://127.0.0.1:9100/ws' }
    })

    fireEvent.click(await screen.findByRole('button', { name: 'Apply & Connect' }))

    await waitFor(() => {
      expect(appServerApplyConnectionSettings).toHaveBeenCalledOnce()
      expect(settingsSet).not.toHaveBeenCalledWith(expect.objectContaining({
        connectionMode: 'remote'
      }))
      expect(appServerRestartManaged).not.toHaveBeenCalled()
    })
  })

  it('warns and saves full access default approval policy', async () => {
    const confirm = vi.fn().mockResolvedValue(true)
    ;(window as Window & { __confirmDialog?: unknown }).__confirmDialog = confirm

    useUIStore.setState({ activeSettingsTab: 'general' })
    renderView()

    const approvalSelect = await screen.findByRole('combobox', { name: 'Default permissions' }) as HTMLSelectElement
    await waitFor(() => expect(approvalSelect.value).toBe('default'))

    await chooseValueIn(approvalSelect, 'autoApprove')

    await waitFor(() => {
      expect(confirm).toHaveBeenCalledWith(expect.objectContaining({ danger: true }))
      expectWrite('Permissions.DefaultApprovalPolicy', 'autoApprove')
    })
  })

  it('keeps default approval policy when full access warning is cancelled', async () => {
    const confirm = vi.fn().mockResolvedValue(false)
    ;(window as Window & { __confirmDialog?: unknown }).__confirmDialog = confirm

    useUIStore.setState({ activeSettingsTab: 'general' })
    renderView()

    const approvalSelect = await screen.findByRole('combobox', { name: 'Default permissions' }) as HTMLSelectElement
    await waitFor(() => expect(approvalSelect.value).toBe('default'))

    await chooseValueIn(approvalSelect, 'autoApprove')

    await waitFor(() => {
      expect(confirm).toHaveBeenCalledWith(expect.objectContaining({ danger: true }))
    })
    expect(appServerSendRequest).not.toHaveBeenCalledWith('config/value/write', expect.anything(), expect.anything())
    expect(approvalSelect.value).toBe('default')
  })
})
