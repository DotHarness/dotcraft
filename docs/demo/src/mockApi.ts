/**
 * Mock `window.api` preload bridge, installed before any renderer module
 * evaluates. Methods that feed render-critical data return canned values;
 * everything else falls back to an inert default.
 */
import { normalizeLocale } from '../../../desktop/src/shared/locales'
import type { AppLocale } from '../../../desktop/src/shared/locales'
import { VOICE_SESSION_CAPACITY } from '../../../desktop/src/shared/voice'
import type { VoiceApi, VoiceRuntimeSnapshot } from '../../../desktop/src/shared/voice'
import { demoProfileInsights, demoUsageHistory } from './data/demoUsage'

const params = new URLSearchParams(window.location.search)

export const demoTheme: 'dark' | 'light' = params.get('theme') === 'light' ? 'light' : 'dark'
export const demoLocale: AppLocale = normalizeLocale(params.get('lang') ?? 'en')

export const DEMO_WORKSPACE_PATH = '/home/dev/projects/orbit'
export const DEMO_WORKSPACE_NAME = 'orbit'
export const DEMO_PROVIDER_ID = 'custom'
export const DEMO_MODEL = 'Opus 5.5'
export const DEMO_REASONING = { enabled: true, effort: 'medium', output: 'full' }
export const threadConfigurations = new Map<string, Record<string, unknown>>()

const noop = (): void => {}
const unsubscribe = (): (() => void) => noop

export const connectionStatusPayload = {
  status: 'connected' as const,
  connectionKey: DEMO_WORKSPACE_PATH,
  connectionId: 'web-demo',
  serverInfo: { name: 'DotCraft AppServer', version: 'web-demo', protocolVersion: '1.0' },
  capabilities: {
    threadManagement: true,
    approvalFlow: true,
    modeSwitch: true,
    modelCatalogManagement: true,
    providerManagement: true,
    workspaceConfigManagement: true,
    threadGoals: true,
    manualCompaction: true,
    usageTelemetry: true
  }
}

const workspaceStatusPayload = {
  status: 'ready' as const,
  workspacePath: DEMO_WORKSPACE_PATH,
  hasUserConfig: true,
  providers: []
}

const workspaceProjectsPayload = {
  foregroundWorkspacePath: DEMO_WORKSPACE_PATH,
  foregroundProjectId: DEMO_WORKSPACE_PATH,
  secondaryLimit: 8,
  projects: [
    {
      projectId: DEMO_WORKSPACE_PATH,
      kind: 'local' as const,
      path: DEMO_WORKSPACE_PATH,
      name: DEMO_WORKSPACE_NAME,
      state: 'foreground' as const,
      running: true,
      loaded: true,
      threadCount: 0,
      threads: []
    }
  ]
}

const demoReasoningCapability = {
  supportsDisable: true,
  supportedEfforts: [{ effort: 'low' }, { effort: 'medium' }, { effort: 'high' }],
  defaultEffort: 'medium',
  supportedOutputs: ['none', 'summary', 'full'],
  defaultOutput: 'full'
}

const modelListPayload = {
  success: true,
  models: [DEMO_MODEL, 'GPT 6 Sol'].map((id) => ({ id, ownedBy: DEMO_PROVIDER_ID, reasoning: demoReasoningCapability }))
}

const providerListPayload = {
  providers: [{ id: DEMO_PROVIDER_ID, displayName: 'Custom', protocol: 'openai-responses', authMethod: 'apiKey' }]
}

const settingsPayload = {
  theme: demoTheme,
  locale: demoLocale,
  showThinkingContent: true,
  connectionMode: 'local' as const
}

const voiceSnapshot = {
  model: {
    phase: 'missing',
    bytesDownloaded: 0,
    bytesTotal: null
  },
  cloud: { providers: [], selectedId: null },
  sessions: [],
  capacity: VOICE_SESSION_CAPACITY
} satisfies VoiceRuntimeSnapshot

const voiceApi = {
  getMicrophonePermissionStatus: async () => 'unknown',
  requestMicrophonePermission: async () => 'unknown',
  openMicrophoneSettings: async () => {},
  getSnapshot: async () => voiceSnapshot,
  installModel: async () => {},
  cancelModelInstall: async () => {},
  removeModel: async () => {},
  repairModel: async () => {},
  beginStream: async () => null,
  appendStream: noop,
  finishStream: async () => {},
  submitTranscription: async () => ({ sessionId: 'demo-voice-session' }),
  retryTranscription: async () => {},
  discardSession: async () => {},
  onSnapshot: unsubscribe,
  onSessionEvent: unsubscribe
} satisfies VoiceApi

const workspaceConfig = {
  ProviderId: DEMO_PROVIDER_ID,
  ProviderPreferences: {
    [DEMO_PROVIDER_ID]: { Model: DEMO_MODEL, Reasoning: DEMO_REASONING, Speed: 'standard' }
  },
  Permissions: { DefaultApprovalPolicy: 'default' }
}

function handleAppServerRequest(method: string, params?: { threadId?: string; config?: Record<string, unknown> }): unknown {
  switch (method) {
    case 'model/list':
      return modelListPayload
    case 'provider/list':
      return providerListPayload
    case 'config/read':
      return { config: workspaceConfig, origins: {} }
    case 'thread/read':
      return { thread: { id: params?.threadId, configuration: threadConfigurations.get(params?.threadId ?? '') ?? {} } }
    case 'thread/config/update':
      if (params?.threadId && params.config) threadConfigurations.set(params.threadId, params.config)
      return {}
    case 'thread/list':
      return { threads: [] }
    case 'skills/list':
      return { skills: [] }
    case 'mcp/list':
      return { servers: [] }
    case 'workflow/run/list':
      return { runs: [] }
    case 'terminal/list':
      return { terminals: [] }
    case 'automation/list':
      return { automations: [] }
    case 'automation/presets/list':
      return { presets: [] }
    case 'usage/history':
      return demoUsageHistory()
    case 'profile/insights':
      return demoProfileInsights(DEMO_MODEL)
    default:
      return {}
  }
}

const explicitApi = {
  platform: 'win32' as const,
  initialTheme: demoTheme,
  initialLocale: demoLocale,
  initialWorkspaceStatus: workspaceStatusPayload,
  titleBarOverlayHeight: 0,
  titleBarOverlayRightReserve: 0,
  menu: {
    popupTopLevel: async () => {}
  },
  appServer: {
    getUsageConnection: async () => ({ connectionKey: 'demo-usage', usageTelemetry: true }),
    sendConnectionRequest: async (_key: string, method: string, params?: { threadId?: string; config?: Record<string, unknown> }) =>
      handleAppServerRequest(method, params),
    sendRequest: async (method: string, params?: { threadId?: string; config?: Record<string, unknown> }) =>
      handleAppServerRequest(method, params),
    sendRequestRaw: async (method: string, params?: { threadId?: string; config?: Record<string, unknown> }) =>
      handleAppServerRequest(method, params),
    listModels: async () => modelListPayload,
    getConnectionStatus: async () => connectionStatusPayload,
    getResolvedBinary: async () => ({ source: 'bundled' as const, path: null }),
    pickBinary: async () => null,
    restartManaged: async () => {},
    applyConnectionSettings: async () => {},
    onNotification: unsubscribe,
    onNotificationRaw: unsubscribe,
    onConnectionStatus: unsubscribe,
    onServerRequest: unsubscribe,
    sendServerResponse: noop
  },
  window: {
    setTitle: noop,
    setTitleBarOverlayTheme: async () => {},
    minimize: async () => {},
    toggleMaximize: async () => false,
    close: async () => {},
    isMaximized: async () => false,
    rendererReadyForShow: noop,
    onMaximizedChange: unsubscribe,
    getWorkspacePath: async () => DEMO_WORKSPACE_PATH,
    onOpenChromeSettings: unsubscribe,
    onOpenThread: unsubscribe,
    onOpenNewChat: unsubscribe
  },
  shell: {
    openPath: async () => '',
    openExternal: async () => {},
    openAppHandoff: async () => {},
    getProtocolHandlerName: async () => '',
    listOpenTargets: async () => [],
    openInTarget: async () => {},
    revealLocalPath: async () => {},
    showItemInFolder: async () => {}
  },
  file: {
    writeFile: async () => {},
    readFile: async () => '',
    deleteFile: async () => {},
    exists: async () => false
  },
  git: {
    commit: async () => '',
    getBranch: async () => 'main',
    listBranches: async () => ({
      current: 'main',
      detachedHead: null,
      branches: [{ name: 'main', current: true }]
    }),
    checkoutBranch: async () => {},
    createAndCheckoutBranch: async () => {}
  },
  workspace: {
    pickFolder: async () => null,
    createLocalProject: async () => ({ path: DEMO_WORKSPACE_PATH, gitInitialized: true }),
    pickFiles: async () => [],
    getPathForFile: () => '',
    switch: async () => {},
    clearSelection: async () => {},
    getProjects: async () => workspaceProjectsPayload,
    removeProject: async () => {},
    disconnectRemote: async () => {},
    onProjectsChange: unsubscribe,
    clearProjects: async () => {},
    getStatus: async () => workspaceStatusPayload,
    onStatusChange: unsubscribe,
    listSetupModels: async () => ({ kind: 'unsupported' as const }),
    runSetup: async () => ({}),
    openNewWindow: async () => {},
    checkLock: async () => ({ locked: false }),
    saveImageToTemp: async () => ({ path: '' }),
    readImageAsDataUrl: async () => ({ dataUrl: '' }),
    searchFiles: async () => ({ files: [], indexStatus: 'ready' as const, indexedCount: 0 }),
    viewer: {
      listFiles: async () => ({ files: [], indexStatus: 'ready' as const, indexedCount: 0 }),
      listDir: async () => ({ dirPath: DEMO_WORKSPACE_PATH, entries: [] }),
      classify: async () => ({ contentClass: 'unsupported' as const, mime: '', sizeBytes: 0 }),
      readText: async () => ({ text: '', truncated: false, encoding: 'utf-8' }),
      authorizeFile: async (p: { absolutePath: string }) => ({ absolutePath: p.absolutePath }),
      toViewerUrl: async () => ({ url: '' }),
      browser: {
        create: async (p: { tabId: string }) => ({
          tabId: p.tabId,
          currentUrl: 'about:blank',
          title: '',
          canGoBack: false,
          canGoForward: false,
          loading: false
        }),
        destroy: async () => {},
        navigate: async () => {},
        back: async () => {},
        forward: async () => {},
        reload: async () => {},
        stop: async () => {},
        setBounds: async () => {},
        setVisible: async () => {},
        setActive: async () => {},
        openExternal: async () => {},
        snapshot: async () => null,
        onEvent: unsubscribe
      },
      browserUse: {
        onOpen: unsubscribe,
        onClose: unsubscribe,
        onApprovalRequest: unsubscribe,
        sendApprovalResponse: async () => {},
        clearData: async () => {}
      },
      terminal: {
        create: async (p: { tabId: string }) => ({ tabId: p.tabId, pid: 0, shell: '', cwd: DEMO_WORKSPACE_PATH }),
        attach: async (p: { tabId: string }) => ({
          tabId: p.tabId,
          pid: 0,
          shell: '',
          cwd: DEMO_WORKSPACE_PATH,
          buffer: ''
        }),
        write: async () => {},
        resize: async () => {},
        dispose: async () => {},
        rebindThread: async () => {},
        onData: unsubscribe,
        onExit: unsubscribe
      }
    }
  },
  modules: {
    list: async () => [],
    pickDirectory: async () => null,
    rescan: async () => [],
    setActiveVariant: async () => ({ ok: true }),
    readConfig: async () => ({ exists: false, config: null }),
    writeConfig: async () => ({ ok: true }),
    start: async () => ({ ok: true }),
    stop: async () => ({ ok: true }),
    running: async () => ({}),
    getLogs: async () => ({ lines: [] }),
    qrStatus: async () => ({ active: false, qrDataUrl: null }),
    onStatusChanged: unsubscribe,
    onQrUpdate: unsubscribe,
    onRescanSummary: unsubscribe
  },
  settings: {
    get: async () => settingsPayload,
    set: async () => {},
    onPinnedThreadIdsChanged: unsubscribe
  },
  voice: voiceApi,
  computerUse: {
    getAppIcon: async () => null,
    listApps: async () => []
  },
  skillMarket: {
    search: async () => ({ skills: [], total: 0 }),
    detail: async () => ({}),
    install: async () => ({}),
    prepareDotCraftInstall: async () => ({}),
    bindDotCraftInstall: async () => {},
    cleanupDotCraftInstall: async () => {}
  },
  profile: {
    getGithubIdentity: async () => null
  },
  forge: {
    getThreadPulls: async () => [],
    getRemovedThreadPulls: async () => ({})
  },
  pullWatches: {
    getViews: async () => ({})
  },
  threadTasks: {
    linkedChats: async () => [],
    linkedChatStarts: async () => []
  },
  chrome: {
    checkSetup: async () => ({}),
    defaultBrowser: async () => null,
    installNativeHost: async () => ({}),
    openBrowser: async () => ({})
  },
  desktopPlugins: {
    registerModule: async () => ({ entryUrl: '', styleUrls: [] }),
    removeModule: async () => ({ ok: true }),
    appSurfaceGetJson: async () => ({}),
    appSurfacePostJson: async () => ({}),
    getAppConnectionStatus: async () => ({}),
    startAppConnection: async () => ({}),
    openApp: async () => {}
  },
  updates: {
    getState: async () => ({ status: 'idle' }),
    check: async () => ({ status: 'idle' }),
    downloadAndInstall: async () => ({ status: 'idle' }),
    onStateChanged: unsubscribe
  },
  satellites: {
    // The demo has no paired machines, so the Run on chip stays hidden.
    list: async () => ({ supported: false, satellites: [] }),
    createInvite: async () => null,
    revoke: async () => ({ ok: true }),
    activity: async () => [],
    shareStatus: async () => ({ installed: false, peers: [] }),
    onEvent: unsubscribe,
    onJoinLink: unsubscribe
  },
  remoteServers: {
    list: async () => [],
    sshConfig: async () => ({}),
    create: async () => ({}),
    update: async () => ({}),
    delete: async () => ({ ok: true }),
    test: async () => ({}),
    listStacks: async () => [],
    discoverStacks: async () => [],
    status: async () => ({}),
    logs: async () => ({ text: '', tail: 0 }),
    action: async () => ({}),
    openInDesktop: async () => ({ ok: false, hostId: '', stackId: '', localPort: 0 }),
    openDashboard: async () => ({ ok: false, localPort: 0 }),
    disconnect: async () => ({ ok: true })
  }
}

/**
 * Fallback for API the demo does not model: a callable that doubles as a
 * thenable (an `await`ed result), an unsubscribe function, and a namespace at
 * any depth.
 */
function inertResult(): unknown {
  const fn = (..._args: unknown[]): unknown => inertResult()
  fn.then = (onFulfilled?: (value: unknown) => unknown): Promise<unknown> =>
    Promise.resolve(undefined).then(onFulfilled)
  fn.catch = (): unknown => fn
  fn.finally = (onFinally?: () => void): unknown => {
    onFinally?.()
    return fn
  }
  return new Proxy(fn, {
    get(target, prop, receiver) {
      if (prop in target) return Reflect.get(target, prop, receiver)
      if (typeof prop === 'symbol') return undefined
      return inertResult()
    }
  })
}

function withInertFallback<T extends object>(target: T): T {
  return new Proxy(target, {
    get(obj, prop, receiver) {
      if (prop in obj) {
        const value = Reflect.get(obj, prop, receiver)
        return typeof value === 'object' && value !== null && !Array.isArray(value)
          ? withInertFallback(value as object)
          : value
      }
      if (typeof prop === 'symbol' || prop === 'then') return undefined
      return inertResult()
    }
  })
}

export function installMockApi(): void {
  ;(window as unknown as { api: unknown }).api = withInertFallback(
    explicitApi
  ) as unknown as Window['api']
}
