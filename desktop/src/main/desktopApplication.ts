import { hostname, release } from 'os'
import { app, BrowserWindow, nativeTheme } from 'electron'
import { join } from 'node:path'
import { normalizeNewTaskPromptMode } from '../shared/threadTasks'
import { resolveBinaryLocation } from './AppServerManager'
import { AppUpdateService } from './appUpdate'
import { isIdleForAutomaticUpdate } from './appUpdateIdle'
import { browserUseManager } from './browserUseManager'
import { disposeComputerUse, setComputerUseRuntimeHost } from './computerUse/runtime'
import type { DesktopApplicationServices } from './desktopApplicationServices'
import { createDesktopHubClient, resolveDesktopBinarySource, type DesktopHubClient } from './desktopHub'
import { createDesktopLifecycle } from './desktopLifecycle'
import { refreshDesktopMenu, registerDesktopApplicationIpc } from './desktopMenu'
import { DesktopUpdatePreparation } from './desktopUpdatePreparation'
import { DesktopWindowManager } from './desktopWindowManager'
import { LocalProjectList } from './localProjects'
import { DesktopToolConfirmManager } from './desktopToolConfirm'
import { isDefaultChatWorkspace } from './defaultChatWorkspace'
import { isLocalDirectory } from './newThreadDeepLink'
import { restoreRecentProjects } from './recentProjectRestore'
import { getWorkspaceStatus } from './workspaceSetup'
import { disposeCodexRemoteHubBridge } from './codexRemote/codexRemoteHubBridge'
import { disposeMobileHubBridge } from './mobile/mobileHubBridge'
import { broadcastPairedComputerEvent } from './pairedComputers/pairedComputersIpc'
import { PairedComputersManager } from './pairedComputers/pairedComputersManager'
import { createFileStorage, createSafeStorageVault } from './pairedComputers/pairedComputersStorage'
import { openPinnedWebSocket, pinnedRequest } from './pairedComputers/pinnedTransport'
import { applyNativeThemeSource } from './nativeThemeSource'
import { nodeReplManager } from './nodeReplManager'
import { nodeReplMcpServer } from './repl/nodeReplMcpServer'
import { devServerManager } from './devServers/devServerManager'
import { disposeSatellitesHubBridge } from './satellites/satellitesHubBridge'
import { closeAllScreenViews } from './screenView/screenViewManager'
import { getLocalProjectDetails, loadSettings, notificationsSilent, saveSettings, type AppSettings } from './settings'
import { mergeUpdatedSettings } from './settingsMerge'
import { createDesktopThreadTasks } from './threadTasks/threadTasksIpc'
import { createDesktopTray, type DesktopTray } from './trayManager'
import { refreshVoiceAvailability, shutdownVoiceService } from './voice/voiceIpc'
import { AttentionClaims } from './attentionClaims'
import { createWindowAttentionNotifier } from './windowAttentionNotifier'
import type { DesktopWindowRuntime } from './windows/windowRuntime'
import { applyNativeChromeTheme, resolveInitialTheme, resolveThemeSurface } from './windowTheme'
import { DesktopLinkedChats } from './threadTasks/linkedChats'
import { setDesktopLinkedChatsSource } from './threadTasks/linkedChatsContext'
import { setConductorSpaceSource } from './threadTasks/conductorSpaces'
import { createDesktopNotification, withdrawChatNotification } from './desktopNotification'
import { forgeReferences } from './forgeReferences'
import { sendDesktopAppServerRequest } from './desktopRuntimeThreadTools'
import { setDesktopPullWatchesSource } from './pullWatch/pullWatchContext'
import { registerPullWatchIpc } from './pullWatch/pullWatchIpc'
import { DesktopPullWatches, type PullWatchAttention } from './pullWatch/pullWatchService'
import { openThreadProject } from './windows/windowThreadProjects'
import { ThreadPullRemovals } from './threadPulls/removals'
import { threadRepositories } from './threadPulls/repositories'
import { forgeRefNumberLabel } from '../shared/forgeReferences'
import { REMOVED_THREAD_PULLS_CHANGED_CHANNEL, THREAD_PULL_CHECKOUTS_CHANGED_CHANNEL } from '../shared/threadPulls'
import { DEFAULT_LOCALE, ensureLocaleLoaded, normalizeLocale, translate } from '../shared/locales'
import { normalizePullRequestAutoFixSettings, PULL_WATCHES_CHANGED_CHANNEL } from '../shared/pullRequestAutoFix'
import { DesktopOwnedThreads } from './threadTasks/ownedThreads'
import { DesktopOwnedChannelStore } from './threadTasks/ownedChannelStore'
import { OwnedChannelMcpServer, type OwnedChannelReplyInvocation, type OwnedChannelReplyOutcome } from './threadTasks/ownedChannelMcpServer'
import { registerOwnedChannelMcpProvider } from './threadTasks/ownedChannelBindings'
import { showOwnedChannelNotification } from './threadTasks/ownedThreadCheckIn'
import { registerCreatorModeIpc } from './creatorMode'
import {
  LINKED_CHATS_CHANGED_CHANNEL,
  OWNED_CHANNEL_CHANGED_CHANNEL,
  OWNED_THREADS_CHANGED_CHANNEL,
  setOwnedChannelThreadIds,
  setOwnedThreadIds
} from '../shared/ownedThreads'
import { buildWorkspaceOpenDeepLink } from '../shared/desktopDeepLink'
import type { OpenNewWindowOptions } from '../shared/workspaceProjects'
import { hasRemoteEndpointArg, NO_WORKSPACE_ARG } from './workspaceArgs'

const WINDOW_CONNECTION_SETTINGS = new Set<keyof AppSettings>([
  'connectionMode',
  'remote',
  'activeRemoteProject',
  'activeRemoteDevice',
  'activeRemoteStack'
])

export class DesktopApplication implements DesktopApplicationServices {
  settings = loadSettings()
  readonly lifecycle = createDesktopLifecycle()
  readonly manager: DesktopWindowManager = new DesktopWindowManager(this)
  readonly windows: Map<number, DesktopWindowRuntime> = this.manager.windows
  readonly attentionClaims = new AttentionClaims()
  readonly notifyWindowAttention = createWindowAttentionNotifier(
    () => Promise.resolve(this.tray?.visible === true),
    this.attentionClaims
  )
  readonly localProjects = new LocalProjectList(
    () => this.createHubClient(this.settings),
    () => {
      for (const window of this.windows.values()) {
        window.emitWorkspaceProjects()
        if (!window.runtimeIsStopping()) window.scheduleSecondaryWorkspaceRefresh()
      }
    },
    { isActive: () => !this.lifecycle.isStopping }
  )
  readonly toolConfirm = new DesktopToolConfirmManager()
  readonly ownedThreads = new DesktopOwnedThreads(join(app.getPath('userData'), 'owned-threads.json'), (records) => {
    setOwnedThreadIds(records.map((record) => record.threadId))
    setOwnedChannelThreadIds(records.filter((record) => record.presentation === 'chat').map((record) => record.threadId))
    this.broadcast(OWNED_THREADS_CHANGED_CHANNEL, records)
  })
  readonly ownedChannels = new DesktopOwnedChannelStore(join(app.getPath('userData'), 'owned-channels.json'), (snapshot) => {
    this.broadcast(OWNED_CHANNEL_CHANGED_CHANNEL, snapshot)
  })
  readonly ownedChannelMcp = new OwnedChannelMcpServer({
    onReply: (invocation) => this.handleOwnedChannelReply(invocation)
  })
  private readonly viewingChannelByWindow = new Map<number, string | null>()
  readonly tasks = createDesktopThreadTasks({
    linkedChats: new DesktopLinkedChats(
      join(app.getPath('userData'), 'linked-chats.json'),
      () => {
        for (const window of this.windows.values()) {
          if (!window.runtimeIsStopping()) window.scheduleSecondaryWorkspaceRefresh()
        }
      },
      () => this.broadcast(LINKED_CHATS_CHANGED_CHANNEL, null),
      { isParentPaused: (parent) => this.ownedThreads.isPaused(parent.threadId) }
    ),
    filePath: join(app.getPath('userData'), 'thread-tasks.json'),
    getNewTaskPrompt: () => normalizeNewTaskPromptMode(this.settings.newTaskPrompt),
    notifyOffer: (task, ownerId) => {
      if (ownerId !== undefined) this.windows.get(ownerId)?.notifyNewTaskOffer(task)
    },
    notifyWrapUpQuestion: (threadId, turnId, callId, ownerId) => {
      if (ownerId !== undefined) this.windows.get(ownerId)?.notifyWrapUpQuestion(threadId, turnId, callId)
    }
  })
  readonly removedPulls: ThreadPullRemovals = new ThreadPullRemovals(
    join(app.getPath('userData'), 'removed-pulls.json'),
    () => this.broadcast(REMOVED_THREAD_PULLS_CHANGED_CHANNEL, this.removedPulls.view()),
    threadId => this.broadcast(THREAD_PULL_CHECKOUTS_CHANGED_CHANNEL, threadId)
  )
  readonly pullWatches: DesktopPullWatches = new DesktopPullWatches({
    filePath: join(app.getPath('userData'), 'pull-watches.json'),
    readSnapshot: (target) => forgeReferences.readPullSnapshot(target),
    readRepositories: ({ workspacePath, remote }, thread) => threadRepositories(thread, {
      workspacePath,
      remote,
      ...(!remote && getLocalProjectDetails(this.settings, workspacePath))
    }),
    onChanged: () => this.broadcast(PULL_WATCHES_CHANGED_CHANNEL, this.pullWatches.getViews()),
    onEnabled: ({ chat, pull }) => this.removedPulls.restore(chat.threadId, pull),
    onAttention: (attention) => this.notifyPullWatchAttention(attention),
    openLocalProject: (workspacePath) => this.openLocalProjectForPullWatch(workspacePath),
    isFocused: () => [...this.windows.values()].some(
      (window) => window.mainWindow && !window.mainWindow.isDestroyed() && window.mainWindow.isFocused()
    )
  })
  private readonly hubs = new Map<string, DesktopHubClient>()
  private updater: AppUpdateService | null = null
  private tray: DesktopTray | null = null
  private updateTimer: ReturnType<typeof setTimeout> | null = null
  private pairedComputersManager: PairedComputersManager | null = null
  private disposing: Promise<void> | null = null

  constructor() {
    browserUseManager.setPolicyHost({
      getSettings: () => this.settings,
      updateSettings: this.updateSharedSettings
    })
    setComputerUseRuntimeHost({ getSettings: () => this.settings, updateSettings: this.updateSharedSettings })
    setDesktopLinkedChatsSource(this.tasks.linkedChats ?? null)
    setConductorSpaceSource(this.ownedThreads)
    setDesktopPullWatchesSource({
      watchesForThread: (threadId) => this.pullWatches.watchesForThread(threadId),
      getPreferences: () => normalizePullRequestAutoFixSettings(this.settings.pullRequestAutoFix)
    })
    const initialOwned = this.ownedThreads.list()
    setOwnedThreadIds(initialOwned.map((record) => record.threadId))
    setOwnedChannelThreadIds(initialOwned.filter((record) => record.presentation === 'chat').map((record) => record.threadId))
    registerOwnedChannelMcpProvider({
      prepare: () => this.ownedChannelMcp.ensureStarted(),
      getServerConfig: () => this.ownedChannelMcp.getServerConfig(),
      getRevision: () => this.ownedChannelMcp.getRevision()
    })
  }

  setWindowViewingOwnedChannel(windowId: number, threadId: string | null): void {
    if (threadId) {
      this.viewingChannelByWindow.set(windowId, threadId)
      const runtime = this.windows.get(windowId)
      if (runtime?.mainWindow && !runtime.mainWindow.isDestroyed() && runtime.mainWindow.isFocused()) {
        this.markOwnedChannelRead(threadId)
      }
    } else {
      this.viewingChannelByWindow.delete(windowId)
    }
  }

  markOwnedChannelRead(threadId: string): void {
    this.ownedChannels.markRead(threadId)
    withdrawChatNotification(threadId)
  }

  private handleOwnedChannelReply(invocation: OwnedChannelReplyInvocation): OwnedChannelReplyOutcome {
    let focusedViewing = false
    for (const [windowId, viewingThreadId] of this.viewingChannelByWindow.entries()) {
      if (viewingThreadId !== invocation.threadId) continue
      const runtime = this.windows.get(windowId)
      if (runtime?.mainWindow && !runtime.mainWindow.isDestroyed() && runtime.mainWindow.isFocused()) {
        focusedViewing = true
        break
      }
    }
    const result = this.ownedChannels.appendMessage({
      threadId: invocation.threadId,
      turnId: invocation.turnId,
      callId: invocation.callId,
      text: invocation.text,
      markUnread: !focusedViewing
    })
    if (!result.deduplicated && !focusedViewing) {
      const record = this.ownedThreads.findByThreadId(invocation.threadId)
      if (record) {
        for (const runtime of this.windows.values()) {
          if (runtime.mainWindow && !runtime.mainWindow.isDestroyed()) {
            showOwnedChannelNotification(runtime, record, invocation.text)
            break
          }
        }
      }
    }
    return { messageId: result.message.id }
  }

  async start(argv: string[]): Promise<void> {
    await ensureLocaleLoaded(normalizeLocale(this.settings.locale ?? DEFAULT_LOCALE))
    registerDesktopApplicationIpc(this)
    registerCreatorModeIpc(this)
    registerPullWatchIpc(this)
    applyNativeThemeSource(nativeTheme, this.settings)
    this.refreshAppMenu()
    this.tray = createDesktopTray({
      getSettings: () => this.settings,
      getHubClient: () => this.createHubClient(this.settings),
      openWindow: this.openDesktopWindow,
      newWindow: this.openNewWindow,
      isWorkspaceFocused: (workspace) =>
        [...this.windows.values()].some(
          (window) => window.currentWorkspacePath === workspace && window.mainWindow?.isFocused()
        ),
      isViewingThread: (workspace, threadId) =>
        [...this.windows.values()].some(
          (window) => window.currentWorkspacePath === workspace && window.userInputAutoResolution.isViewing(threadId)
        ),
      getTurnQuestion: (threadId, turnId) => this.tasks.turnQuestion(threadId, turnId),
      claimAttention: (threadId, turnId, requestId) => this.attentionClaims.claim(threadId, turnId, requestId),
      exit: this.exitFromTray
    })
    await this.manager.routeLaunch(argv, true)
    if (!hasRemoteEndpointArg(argv)) this.localProjects.start()
    this.pullWatches.start()
    void this.tray.refresh()
    this.updateTimer = setTimeout(() => this.getAppUpdateService().start(), 1_200)
    this.updateTimer.unref()
  }

  async restoreRecentProjects(window: DesktopWindowRuntime): Promise<void> {
    if (window !== this.manager.initialWindow || window.startupProjectRestore !== 'pending' ||
      window.lastConnectionStatus.status !== 'connected') return
    window.startupProjectRestore = 'running'
    const isActive = (): boolean => window.startupProjectRestore === 'running' &&
      !window.runtimeIsStopping() && Boolean(window.currentWorkspacePath) &&
      !hasRemoteEndpointArg(window.argv) && !window.argv.includes(NO_WORKSPACE_ARG)
    try {
      await restoreRecentProjects({
        foregroundPath: window.activeRemoteWorkspace ? undefined : window.currentWorkspacePath,
        isChatWorkspace: isDefaultChatWorkspace,
        isActive,
        projects: this.localProjects,
        isEligible: (path) => isLocalDirectory(path) && getWorkspaceStatus(path).status === 'ready',
        startProject: (path) => window.startLocalProjectConnection(path, isActive),
        setProjectState: (path, state) => {
          const key = window.normalizeWorkspaceConnectionKey(path)
          if (state) window.startupProjectStates.set(key, state)
          else window.startupProjectStates.delete(key)
          if (!window.runtimeIsStopping()) window.emitWorkspaceProjects()
        }
      })
    } catch (error) {
      console.warn('[desktop] recent project startup restore failed', error)
    } finally {
      window.startupProjectRestore = undefined
    }
  }

  get pairedComputers(): PairedComputersManager {
    this.pairedComputersManager ??= new PairedComputersManager({
      storage: createFileStorage(),
      vault: createSafeStorageVault(),
      native: { request: pinnedRequest },
      openSocket: openPinnedWebSocket,
      ownComputerId: async () => (await this.createHubClient(this.settings).getMobile()).computerId ?? null,
      appVersion: app.getVersion(),
      enforceVersion: app.isPackaged,
      device: {
        displayName: hostname(),
        platform: process.platform === 'win32' ? 'windows' : process.platform === 'darwin' ? 'macos' : 'linux',
        osVersion: release()
      },
      onEvent: (event) => {
        broadcastPairedComputerEvent(event)
        if (event.kind !== 'changed') return
        for (const window of this.windows.values()) {
          window.handlePairedComputerProjectsChanged(event.computers)
          window.emitWorkspaceProjects()
        }
      },
      onRemoved: (computerId) => {
        for (const window of this.windows.values()) window.handlePairedComputerRemoved(computerId)
      }
    })
    return this.pairedComputersManager
  }

  createHubClient = (settings: AppSettings): DesktopHubClient => {
    const key = JSON.stringify([settings.binarySource, settings.appServerBinaryPath])
    let hub = this.hubs.get(key)
    if (!hub) {
      hub = createDesktopHubClient(settings, {
        preferDevBuild: import.meta.env.DEV,
        requireDevBuild: import.meta.env.DEV,
        lifecycle: this.lifecycle
      })
      this.hubs.set(key, hub)
    }
    return hub
  }

  updateSharedSettings = async (
    partial: Partial<AppSettings>,
    owner?: DesktopWindowRuntime
  ): Promise<void> => {
    Object.assign(this.settings, mergeUpdatedSettings(this.settings, partial))
    saveSettings(this.settings)
    if ('followUpQueueMode' in partial || 'newTaskPrompt' in partial || 'newChatApprovalPolicy' in partial
      || 'visibleReasoningEfforts' in partial || 'tokenHudVisible' in partial) {
      this.broadcast('settings:composer-preferences-changed', {
        followUpQueueMode: this.settings.followUpQueueMode,
        newTaskPrompt: this.settings.newTaskPrompt,
        newChatApprovalPolicy: this.settings.newChatApprovalPolicy,
        visibleReasoningEfforts: this.settings.visibleReasoningEfforts,
        tokenHudVisible: this.settings.tokenHudVisible
      })
    }
    const quietOnly =
      Object.keys(partial).length > 0 &&
      Object.keys(partial).every((key) => key === 'composerTextDrafts' || key === 'lastSessionTarget')
    if (!quietOnly && partial.theme !== undefined) applyNativeThemeSource(nativeTheme, this.settings)
    for (const window of this.windows.values()) {
      const update =
        window === owner
          ? partial
          : Object.fromEntries(
              Object.entries(partial).filter(
                ([key]) => !WINDOW_CONNECTION_SETTINGS.has(key as keyof AppSettings)
              )
            )
      Object.assign(window.settings, mergeUpdatedSettings(window.settings, update))
      const win = window.mainWindow
      if (win && !win.isDestroyed() && (partial.theme !== undefined || partial.themeSeeds !== undefined)) {
        const theme = resolveInitialTheme(this.settings, nativeTheme.shouldUseDarkColors)
        applyNativeChromeTheme(win, theme, resolveThemeSurface(this.settings, theme))
      }
      if (!quietOnly) window.emitWorkspaceProjects()
    }
    if (quietOnly) return
    if (partial.locale !== undefined) {
      await ensureLocaleLoaded(normalizeLocale(this.settings.locale ?? DEFAULT_LOCALE))
    }
    if (partial.voice !== undefined || partial.locale !== undefined) refreshVoiceAvailability()
    if (partial.autoInstallUpdates !== undefined) this.updater?.refreshAutoInstall()
    if (!this.lifecycle.isStopping) void this.tray?.refresh()
    this.refreshAppMenu()
  }

  persistWindowSettings = (settings: AppSettings): void => {
    Object.assign(this.settings, settings)
    saveSettings(this.settings)
    for (const window of this.windows.values()) {
      if (window.settings === settings) continue
      const shared = Object.fromEntries(
        Object.entries(this.settings).filter(
          ([key]) => !WINDOW_CONNECTION_SETTINGS.has(key as keyof AppSettings)
        )
      )
      Object.assign(window.settings, shared)
    }
  }

  broadcastWorkspaceProjects = (): void => {
    for (const window of this.windows.values()) {
      window.emitWorkspaceProjects()
    }
  }

  hasTray(): boolean {
    return this.tray?.visible === true
  }

  focusedWindow = (): DesktopWindowRuntime | undefined => this.manager.focused()
  windowFor = (window: BrowserWindow): DesktopWindowRuntime | undefined =>
    this.windows.get(window.webContents.id)
  openNewWindow = (options?: OpenNewWindowOptions): void => {
    const workspacePath = options?.workspacePath?.trim()
    if (workspacePath) {
      this.manager.open([buildWorkspaceOpenDeepLink(workspacePath, options?.threadId)])
      return
    }
    this.manager.open([NO_WORKSPACE_ARG])
  }
  openDesktopWindow = (workspacePath?: string | null, threadId?: string | null): Promise<void> =>
    this.manager.openWorkspace(workspacePath, threadId)
  refreshAppMenu = (): void => refreshDesktopMenu(this)
  broadcastPinnedThreadIdsChanged = (payload: { workspacePath: string; threadIds: string[] }): void =>
    this.broadcast('settings:pinned-thread-ids-changed', payload)

  getAppUpdateService = (): AppUpdateService =>
    (this.updater ??= new AppUpdateService({
      onStateChanged: (state) => this.broadcast('app:update-state-changed', state),
      isAutoInstallEnabled: () => this.settings.autoInstallUpdates !== false,
      isIdleForAutoInstall: () => isIdleForAutomaticUpdate({
        listAppServers: () => this.createHubClient(this.settings).listAppServers()
      }),
      beforeInstall: async () => {
        const runtimeExecutable =
          resolveDesktopBinarySource(this.settings) === 'bundled'
            ? (resolveBinaryLocation({ binarySource: 'bundled' }).path ?? undefined)
            : undefined
        await new DesktopUpdatePreparation({
          lifecycle: this.lifecycle,
          runtimeExecutable,
          stopBackgroundWork: this.stopBackgroundWork,
          disposeRuntime: () => this.manager.dispose()
        }).prepare()
      }
    }))

  private broadcast(channel: string, payload: unknown): void {
    for (const window of this.windows.values())
      if (window.mainWindow && !window.mainWindow.isDestroyed())
        window.mainWindow.webContents.send(channel, payload)
  }

  private notifyPullWatchAttention({ watch, progress }: PullWatchAttention): void {
    if (this.settings.notifications?.questions === false) return
    const focusedViewing = [...this.windows.values()].some((runtime) =>
      runtime.mainWindow && !runtime.mainWindow.isDestroyed() && runtime.mainWindow.isFocused()
      && runtime.userInputAutoResolution.isViewing(watch.chat.threadId)
    )
    if (focusedViewing) return
    const locale = normalizeLocale(this.settings.locale ?? DEFAULT_LOCALE)
    const cli = watch.pull.provider === 'gitlab' ? 'GitLab CLI' : 'GitHub CLI'
    const body = translate(locale, `autoFix.reason.${progress.reason}`, { cli })
    const label = `${watch.pull.host}/${watch.pull.path}${forgeRefNumberLabel(watch.pull)}`
    const notification = createDesktopNotification(
      { title: [label, watch.chat.title].filter(Boolean).join(' · '), body, silent: notificationsSilent(this.settings) },
      { open: () => { void this.openDesktopWindow(watch.chat.workspacePath, watch.chat.threadId) } },
      { threadId: watch.chat.threadId, until: 'nextTurn' }
    )
    notification?.show()
  }

  private async openLocalProjectForPullWatch(workspacePath: string) {
    const runtime = this.focusedWindow() ?? [...this.windows.values()].find((w) => !w.runtimeIsStopping())
    if (!runtime) return null
    try {
      const id = runtime.localProjectId(workspacePath)
      const entry = await openThreadProject(runtime, { id, name: workspacePath, path: workspacePath })
      return {
        projectId: entry.projectId,
        request: <T = unknown>(method: string, params?: unknown) => method === 'turn/startOrEnqueue'
          ? sendDesktopAppServerRequest<T>(entry.client, method, params, undefined, runtime.desktopThreadToolOptions(entry))
          : entry.client.sendRequest<T>(method, params)
      }
    } catch (error) {
      console.warn('[pullWatches] failed to open local project', workspacePath, error)
      return null
    }
  }

  private stopBackgroundWork = (): void => {
    if (this.updateTimer) clearTimeout(this.updateTimer)
    this.updateTimer = null
    this.pullWatches.dispose()
    this.tray?.dispose()
    this.localProjects.stop()
    this.toolConfirm.abandonAll()
    disposeCodexRemoteHubBridge()
    disposeMobileHubBridge()
    disposeSatellitesHubBridge()
    this.pairedComputersManager?.dispose()
  }

  private exitFromTray = async (): Promise<void> => {
    this.lifecycle.stop()
    this.stopBackgroundWork()
    let timer: ReturnType<typeof setTimeout> | undefined
    try {
      await Promise.race([
        Promise.allSettled([this.manager.dispose(), createDesktopHubClient(this.settings).shutdownHub()]),
        new Promise<void>((resolve) => {
          timer = setTimeout(resolve, 5_000)
        })
      ])
    } finally {
      if (timer) clearTimeout(timer)
      app.quit()
    }
  }

  dispose(): Promise<void> {
    return (this.disposing ??= (async () => {
      this.lifecycle.stop()
      this.stopBackgroundWork()
      await Promise.allSettled([
        this.manager.dispose(),
        shutdownVoiceService(),
        this.ownedChannelMcp.dispose(),
        nodeReplMcpServer.dispose(),
        nodeReplManager.disposeAll(),
        devServerManager.disposeAll(),
        disposeComputerUse()
      ])
      registerOwnedChannelMcpProvider(null)
      closeAllScreenViews()
    })())
  }
}
