import { afterEach, expect, it, vi } from 'vitest'
import { DesktopApplication } from '../desktopApplication'
import type { HubEvent, HubProject } from '../desktopHub'
import type { DesktopWindowRuntime } from '../windows/windowRuntime'
import { normalizeWorkspaceProjectKey } from '../../shared/workspaceProjectKey'
import { createManualModelPreference } from '../../shared/modelPreference'

const fixture = vi.hoisted(() => ({
  hub: {
    listProjects: vi.fn(),
    subscribeEvents: vi.fn()
  }
}))

vi.mock('electron', () => ({
  app: { getPath: () => '/unused', isPackaged: false },
  ipcMain: { handle: vi.fn() },
  nativeTheme: { shouldUseDarkColors: false }
}))
vi.mock('../AppServerManager', () => ({}))
vi.mock('../appUpdate', () => ({}))
vi.mock('../browserUseManager', () => ({ browserUseManager: { setPolicyHost: vi.fn() } }))
vi.mock('../browserUseManagers', () => ({ browserUseManagers: {} }))
vi.mock('../computerUse/runtime', () => ({
  setComputerUseRuntimeHost: vi.fn(), disposeComputerUse: vi.fn()
}))
vi.mock('../desktopHub', () => ({
  createDesktopHubClient: () => fixture.hub,
  DesktopHubError: class extends Error {}
}))
vi.mock('../desktopMenu', () => ({
  registerDesktopApplicationIpc: vi.fn(), refreshDesktopMenu: vi.fn()
}))
vi.mock('../desktopWindowManager', () => ({
  DesktopWindowManager: class {
    windows = new Map()
    routeLaunch = async () => {}
    dispose = async () => {}
  }
}))
vi.mock('../codexRemote/codexRemoteHubBridge', () => ({ disposeCodexRemoteHubBridge: vi.fn() }))
vi.mock('../mobile/mobileHubBridge', () => ({ disposeMobileHubBridge: vi.fn() }))
vi.mock('../nativeThemeSource', () => ({ applyNativeThemeSource: vi.fn() }))
vi.mock('../nodeReplManager', () => ({ nodeReplManager: { disposeAll: vi.fn() } }))
vi.mock('../repl/nodeReplMcpServer', () => ({ nodeReplMcpServer: { dispose: vi.fn(async () => {}) } }))
vi.mock('../satellites/satellitesHubBridge', () => ({ disposeSatellitesHubBridge: vi.fn() }))
vi.mock('../screenView/screenViewManager', () => ({ closeAllScreenViews: vi.fn() }))
vi.mock('../settings', () => ({
  loadSettings: () => ({ connectionMode: 'remote' }), saveSettings: vi.fn()
}))
vi.mock('../threadTasks/threadTasksIpc', () => ({ createDesktopThreadTasks: () => ({}) }))
vi.mock('../trayManager', () => ({
  createDesktopTray: () => ({ refresh: async () => {}, dispose: vi.fn() })
}))
vi.mock('../voice/voiceIpc', () => ({
  refreshVoiceChatGptAvailability: vi.fn(), shutdownVoiceService: vi.fn()
}))
vi.mock('../windowAttentionNotifier', () => ({ createWindowAttentionNotifier: vi.fn() }))
vi.mock('../windowTheme', () => ({}))
vi.mock('../newThreadDeepLink', () => ({ isLocalDirectory: () => true }))
vi.mock('../workspaceSetup', () => ({ getWorkspaceStatus: () => ({ status: 'ready' }) }))

let application: DesktopApplication | undefined
afterEach(async () => {
  await application?.dispose()
  application = undefined
  vi.restoreAllMocks()
  fixture.hub.listProjects.mockReset()
  fixture.hub.subscribeEvents.mockReset()
})

it('loads and watches local projects when the saved foreground connection is remote', async () => {
  const project: HubProject = {
    path: '/work/one', displayName: 'one', addedAt: '2026-11-05T00:00:00Z',
    lastOpenedAt: '2026-11-05T00:00:00Z', running: false
  }
  let projects = [project]
  let emit!: (event: HubEvent) => void
  let subscribed!: () => void
  const watching = new Promise<void>((resolve) => { subscribed = resolve })
  fixture.hub.listProjects.mockImplementation(async () => projects)
  fixture.hub.subscribeEvents.mockImplementation((listener, signal: AbortSignal) => {
    emit = listener
    subscribed()
    return new Promise<void>((resolve) => signal.addEventListener('abort', () => resolve(), { once: true }))
  })

  application = new DesktopApplication()
  await application.start([])
  await watching
  expect(application.localProjects.list()).toEqual([project])

  let refreshed!: () => void
  const changed = new Promise<void>((resolve) => { refreshed = resolve })
  const window = {
    emitWorkspaceProjects: () => refreshed(),
    runtimeIsStopping: () => true
  }
  application.windows.set(1, window as never)
  projects = []
  emit({ kind: 'projects.changed', at: '2026-11-05T00:01:00Z' })
  await changed
  expect(application.localProjects.list()).toEqual([])
  expect(fixture.hub.listProjects).toHaveBeenCalledTimes(2)
})

function startupWindow() {
  return {
    argv: [], settings: {}, currentWorkspacePath: '/work/foreground',
    activeRemoteWorkspace: null, lastConnectionStatus: { status: 'connected' },
    runtimeIsStopping: () => false, resolveConnectionMode: () => 'local',
    startupProjectRestore: 'pending',
    startupProjectStates: new Map(), normalizeWorkspaceConnectionKey: normalizeWorkspaceProjectKey,
    emitWorkspaceProjects: vi.fn(), startLocalProjectConnection: vi.fn(async () => {})
  } as unknown as DesktopWindowRuntime
}

it('broadcasts a saved conductor model and a reset to the other window', async () => {
  application = new DesktopApplication()
  const owner = startupWindow()
  const send = vi.fn()
  const other = Object.assign(startupWindow(), {
    mainWindow: { isDestroyed: () => false, webContents: { send } }
  })
  application.windows.set(1, owner)
  application.windows.set(2, other)

  const model = { providerId: 'second', preference: createManualModelPreference('small') }
  await application.updateSharedSettings({ conductorModel: model }, owner)
  expect(send).toHaveBeenCalledWith('settings:composer-preferences-changed', expect.objectContaining({ conductorModel: model }))

  await application.updateSharedSettings({ conductorModel: null }, owner)
  expect(send).toHaveBeenCalledWith('settings:composer-preferences-changed', expect.objectContaining({ conductorModel: null }))
})

it('restores only once for the initial window without marking background projects as opened', async () => {
  application = new DesktopApplication()
  const window = startupWindow()
  application.manager.initialWindow = window
  fixture.hub.listProjects.mockResolvedValue(Array.from({ length: 6 }, (_, index) => ({
    path: `/work/${index}`, displayName: `${index}`, addedAt: '2026-11-01T00:00:00Z',
    lastOpenedAt: `2026-11-0${index + 1}T00:00:00Z`, running: false
  })))
  await application.restoreRecentProjects(startupWindow())
  expect(fixture.hub.listProjects).not.toHaveBeenCalled()
  await application.restoreRecentProjects(window)
  expect(window.startLocalProjectConnection).toHaveBeenCalledTimes(3)
  expect(window.startLocalProjectConnection).toHaveBeenNthCalledWith(1, '/work/5', expect.any(Function))
  expect(window.startupProjectStates.size).toBe(0)
  await application.restoreRecentProjects(window)
  expect(window.startLocalProjectConnection).toHaveBeenCalledTimes(3)
  expect(fixture.hub.listProjects).toHaveBeenCalledTimes(1)
})

it('continues the startup restore queue while another local project is connecting', async () => {
  function signal() {
    let resolve!: () => void
    const promise = new Promise<void>((done) => { resolve = done })
    return { promise, resolve }
  }
  const started = signal()
  const release = signal()
  const completedWhileConnecting: boolean[] = []
  application = new DesktopApplication()
  const window = startupWindow()
  application.manager.initialWindow = window
  fixture.hub.listProjects.mockResolvedValue(Array.from({ length: 3 }, (_, index) => ({
    path: `/work/background-${index}`, displayName: `${index}`, addedAt: '2026-11-01T00:00:00Z',
    lastOpenedAt: `2026-11-0${index + 1}T00:00:00Z`, running: false
  })))
  const start = vi.mocked(window.startLocalProjectConnection)
  start.mockImplementation(async (_path, canContinue) => {
    const index = start.mock.calls.length - 1
    if (index === 2) return
    if (index === 1) started.resolve()
    await release.promise
    completedWhileConnecting[index] = canContinue!() && window.lastConnectionStatus.status === 'connecting'
  })

  const restoring = application.restoreRecentProjects(window)
  await started.promise
  expect(window.startLocalProjectConnection).toHaveBeenCalledTimes(2)
  window.currentWorkspacePath = '/work/selected'
  const navigation = { projectKey: '/work/selected', threadId: 'selected-thread' }
  window.pendingWorkspaceOpenThread = navigation
  window.lastConnectionStatus = { status: 'connecting' }
  release.resolve()
  await restoring

  expect(completedWhileConnecting).toEqual([true, true])
  expect(window.startLocalProjectConnection).toHaveBeenNthCalledWith(3, '/work/background-0', expect.any(Function))
  expect(window.currentWorkspacePath).toBe('/work/selected')
  expect(window.pendingWorkspaceOpenThread).toEqual(navigation)
  expect(window.lastConnectionStatus.status).toBe('connecting')
  expect(window.startupProjectRestore).toBeUndefined()
})

it('restores four local projects when the launch foreground is a remote project', async () => {
  application = new DesktopApplication()
  const window = startupWindow()
  Object.assign(window, { activeRemoteWorkspace: { source: 'device' }, resolveConnectionMode: () => 'remote' })
  application.manager.initialWindow = window
  fixture.hub.listProjects.mockResolvedValue(Array.from({ length: 6 }, (_, index) => ({
    path: index === 5 ? window.currentWorkspacePath : `/work/${index}`, displayName: `${index}`, addedAt: '2026-11-01T00:00:00Z',
    lastOpenedAt: `2026-11-0${index + 1}T00:00:00Z`, running: false
  })))
  await application.restoreRecentProjects(window)
  expect(vi.mocked(window.startLocalProjectConnection).mock.calls.map(([path]) => path))
    .toEqual([window.currentWorkspacePath, '/work/4', '/work/3', '/work/2'])
})

it.each(['transient', 'welcome', 'welcome-without-workspace', 'closed'])(
  'does not restore projects for %s startup', async (reason) => {
    application = new DesktopApplication()
    const window = startupWindow()
    application.manager.initialWindow = window
    if (reason === 'transient') window.argv = ['--remote', 'ws://remote']
    if (reason === 'welcome') window.argv = ['--no-workspace']
    if (reason === 'welcome-without-workspace') window.startupProjectRestore = undefined
    if (reason === 'closed') window.runtimeIsStopping = () => true
    await application.restoreRecentProjects(window)
    expect(window.startLocalProjectConnection).not.toHaveBeenCalled()
    expect(fixture.hub.listProjects).not.toHaveBeenCalled()
  }
)
