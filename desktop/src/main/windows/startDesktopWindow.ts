import { app } from 'electron'
import { existsSync } from 'node:fs'
import { join } from 'node:path'
import { normalizeLocale } from '../../shared/locales'
import { confirmLeavePage } from '../browserLeavePrompt'
import { knownChatsFolderRootsFromSettings } from '../chatFoldersIpc'
import {
  ensureDefaultChatWorkspace,
  isDefaultChatWorkspace,
  resolveDefaultChatWorkspacePath
} from '../defaultChatWorkspace'
import type { DesktopApplicationServices } from '../desktopApplicationServices'
import { threadTaskConnection } from '../desktopRuntimeThreadTools'
import { registerOratorioIpc } from '../oratorio/oratorioIpc'
import { getLocalProjectDetails } from '../settings'
import { registerThreadTasksIpc } from '../threadTasks/threadTasksIpc'
import { bindViewerWindow, resolveScopedViewerFileForAccess, viewerUrlToPath } from '../viewerFileProtocol'
import { viewerBrowserManager } from '../viewerBrowser'
import { fileURLToPath } from 'node:url'
import { readVoiceCloudAccess } from '../voice/AppServerTranscription'
import { spokenLanguage } from '../voice/spokenLanguage'
import { registerVoiceIpc } from '../voice/voiceIpc'
import { createWindowIpcMain } from '../windowIpc'
import { registerThemeIpc } from '../themes/themeIpc'
import { installThemeNavigationGuard } from '../themes/themeNavigation'
import { shouldRestoreLastSession } from '../startupSessionRestore'
import { hasRemoteEndpointArg, NO_WORKSPACE_ARG, resolveStartupWorkspacePath } from '../workspaceArgs'
import { createWindowRuntime, type DesktopWindowRuntime } from './windowRuntime'
import {
  deleteOwnedMemoryFile,
  deleteOwnedThread,
  ensureOwnedThread,
  listOwnedMemory,
  setOwnedThreadArchived,
  setOwnedThreadPaused
} from '../threadTasks/ownedThreadsWindow'
import {
  attachOwnedThreadNotificationCleanup,
  collectRunningThreadsSnapshot,
  sendOwnedThreadMessage,
  startOwnedThreadBackgroundCheckIn
} from '../threadTasks/ownedThreadCheckIn'
import { remoteViewerFilesFor } from '../remoteViewerFiles'

export function startDesktopWindow(
  application: DesktopApplicationServices,
  argv: string[]
): DesktopWindowRuntime {
  const ctx = createWindowRuntime(application, argv)
  let workspace = resolveStartupWorkspacePath(
    ctx.settings,
    argv,
    existsSync,
    resolveDefaultChatWorkspacePath(),
    ctx.resolveConnectionMode(ctx.settings)
  )
  if (workspace && isDefaultChatWorkspace(workspace)) workspace = ensureDefaultChatWorkspace()
  const remote = workspace ? ctx.buildInitialRemoteProject(ctx.settings, workspace) : null
  ctx.setActiveRemoteProject(remote)
  ctx.restoreLastSession = shouldRestoreLastSession({
    workspace,
    argv,
    settings: ctx.settings,
    hasPendingNavigation: Boolean(
      ctx.pendingWorkspaceOpenThread ||
      ctx.pendingNewThreadLink ||
      ctx.pendingChromeSettingsDeepLink ||
      ctx.pendingPairingLink ||
      ctx.pendingPluginDeepLink
    )
  })
  const status = ctx.getWorkspaceStatusForRenderer(workspace)
  const win = ctx.createWindow(workspace, status)
  ctx.mainWindow = win
  ctx.disposers.push(installThemeNavigationGuard(win.webContents))
  ctx.currentWorkspacePath = workspace ?? ''
  if (workspace && !hasRemoteEndpointArg(argv) && !argv.includes(NO_WORKSPACE_ARG)) {
    ctx.startupProjectRestore = 'pending'
  }
  viewerBrowserManager.registerPersistenceOwner(win)
  viewerBrowserManager.setRestoreValidator(async (owner, url, scope) => {
    if (!/^(file|dotcraft-viewer):/i.test(url)) return
    const absolutePath = url.startsWith('file:') ? fileURLToPath(url) : viewerUrlToPath(url)
    await resolveScopedViewerFileForAccess(absolutePath, scope.workspacePath, owner.webContents.id)
  })
  viewerBrowserManager.setLeavePrompt(owner => confirmLeavePage(owner, normalizeLocale(ctx.settings.locale)))
  ctx.disposers.push(
    bindViewerWindow(win, {
      getWorkspaceRoot: () => ctx.currentWorkspacePath,
      getReplyImageConnection: key => ctx.workspaceConnections.get(key),
      getWorkspaceRoots: (root) => {
        if (!application.localProjects.has(root)) return [root]
        const details = getLocalProjectDetails(ctx.settings, root)
        return [details?.primaryFolder ?? root, ...(details?.secondaryFolders ?? [])]
      },
      getChatFolderRoots: (root) =>
        isDefaultChatWorkspace(root ?? ctx.currentWorkspacePath) ? knownChatsFolderRootsFromSettings(ctx.settings) : [],
      getRemoteFiles: () => remoteViewerFilesFor(ctx.getForegroundWireClient())
    })
  )
  const features = createWindowIpcMain(win)
  registerThemeIpc(features)
  ctx.disposers.push(() => features.dispose())
  const releaseVoice = registerVoiceIpc(
    {
      webContents: win.webContents,
      getCloudAccessScope: () => {
        const connection = ctx.lastConnectionStatus
        if (!ctx.wireClient || connection.status !== 'connected' || connection.capabilities?.transcription !== true) {
          return null
        }
        const connectionKey = connection.connectionKey
        if (!connectionKey) return null
        const preference = ctx.settings.voice ?? {}
        const localOnly = !preference.transcriptionProvider && preference.chatGptTranscription === false
        const language = spokenLanguage(ctx.settings.locale ?? 'en', app.getPreferredSystemLanguages()) ?? ''
        return {
          key: `${connectionKey}\0${connection.connectionId ?? ''}\0${preference.transcriptionProvider ?? ''}\0${localOnly ? 'local' : 'cloud'}\0${language}`,
          localOnly
        }
      },
      captureCloudAccess: () => {
        const captured = ctx.wireClient
        const connection = ctx.lastConnectionStatus
        const preference = ctx.settings.voice ? { ...ctx.settings.voice } : undefined
        const language = spokenLanguage(ctx.settings.locale ?? 'en', app.getPreferredSystemLanguages())
        const client = captured && (() => ctx.workspaceConnections.get(connection.connectionKey!)?.client ?? captured)
        return () => readVoiceCloudAccess(client, connection, preference, language)
      }
    },
    features
  )
  ctx.disposers.push(() => {
    application.setWindowViewingOwnedChannel(win.id, null)
    void releaseVoice()
  })
  registerThreadTasksIpc(
    {
      tasks: application.tasks,
      ownedThreads: application.ownedThreads,
      ownedChannels: application.ownedChannels,
      markOwnedChannelRead: (threadId) => application.markOwnedChannelRead(threadId),
      setViewingOwnedChannel: (threadId) => application.setWindowViewingOwnedChannel(win.id, threadId),
      ensureOwnedThread: (request) => ensureOwnedThread(ctx, application.ownedThreads, request),
      setOwnedThreadPaused: (threadId, paused) => setOwnedThreadPaused(ctx, application.ownedThreads, threadId, paused),
      setOwnedThreadArchived: (threadId, archived) => setOwnedThreadArchived(ctx, application.ownedThreads, threadId, archived),
      listOwnedMemory: (threadId) => listOwnedMemory(application.ownedThreads, threadId),
      deleteOwnedMemoryFile: (threadId, fileName) => deleteOwnedMemoryFile(application.ownedThreads, threadId, fileName),
      deleteOwnedThread: (threadId) => deleteOwnedThread(ctx, application.ownedThreads, threadId),
      listRunningThreads: (options) => collectRunningThreadsSnapshot(ctx, options),
      startOwnedCheckIn: (request) => startOwnedThreadBackgroundCheckIn(ctx, application.ownedThreads, request),
      sendOwnedMessage: (message) => sendOwnedThreadMessage(ctx, application.ownedThreads, message),
      getConnection: (threadId) => {
        const entry = threadId
          ? [...ctx.workspaceConnections.values()].find(
              (candidate) =>
                candidate.connected &&
                candidate.threads.some(
                  (value) => value && typeof value === 'object' && (value as { id?: unknown }).id === threadId
                )
            )
          : undefined
        const client = entry?.client ?? ctx.getForegroundWireClient()
        return client
          ? threadTaskConnection(
              client,
              entry?.workspacePath ?? ctx.getProtocolWorkspacePath(),
              ctx.desktopThreadToolOptions(entry)
            )
          : null
      }
    },
    features
  )
  ctx.oratorio = registerOratorioIpc(
    () => ctx.getProtocolWorkspacePath() || null,
    () => application.createHubClient(ctx.settings),
    async () => {
      if (ctx.resolveConnectionMode(ctx.settings) !== 'remote') return null
      const active = ctx.resolveActiveRemoteStack(ctx.settings)
      if (!active) return null
      const [oratorio, appServer] = await Promise.all([
        ctx.getSshMachinesManager().docker.openOratorioTunnel(active.host, active.stack),
        ctx.getSshMachinesManager().docker.openAppServerTunnel(active.host, active.stack)
      ])
      const workspacePath = active.stack.appServerWorkspacePath?.trim() || '/workspace'
      return {
        endpoint: oratorio.endpoint,
        accessToken: oratorio.token,
        workspacePath,
        appServerEndpoint: appServer.wsUrl,
        appServerIdentity: `remote:${active.host.id}:${active.stack.id}:${workspacePath}`
      }
    },
    features,
    win.webContents
  )
  ctx.disposers.push(() => ctx.oratorio?.dispose())
  ctx.registerDesktopIpcHandlers(workspace ?? '', ctx.getForegroundWireClient)
  if (workspace) ctx.recordForegroundWorkspace(workspace, !remote)
  if (
    workspace &&
    status.status === 'ready' &&
    existsSync(join(workspace, '.craft', 'config.json')) &&
    ctx.resolveConnectionMode(ctx.settings) !== 'remote' &&
    !hasRemoteEndpointArg(argv)
  )
    ctx.prewarmLocalAppServer(workspace)
  win.on('focus', () => {
    application.refreshAppMenu()
    application.pullWatches.handleWindowFocused()
  })
  ctx.disposers.push(attachOwnedThreadNotificationCleanup(ctx))
  win.webContents.once('did-finish-load', () => {
    ctx.emitWorkspaceStatus(win, status)
    ctx.getSshMachinesManager().connectAutoMachines()
    if (workspace && status.status === 'ready')
      void ctx.connectWorkspaceForLoadedWindow(win, workspace).then(ctx.flushPendingNewThreadLink)
    else {
      ctx.emitConnectionStatus(win, { status: 'disconnected' })
      ctx.flushPendingNewThreadLink()
    }
    if (ctx.pendingChromeSettingsDeepLink) ctx.openChromeSettingsFromDeepLink()
    if (ctx.pendingPairingLink) ctx.openPairingDeepLink(ctx.pendingPairingLink)
    if (ctx.pendingPluginDeepLink) ctx.openPluginDeepLink(ctx.pendingPluginDeepLink)
  })
  if (import.meta.env.DEV) {
    void win.loadURL('http://localhost:5173')
    win.webContents.once('did-finish-load', () => win.webContents.openDevTools())
  } else void win.loadFile(join(__dirname, '../renderer/index.html'))
  return ctx
}
