import { normalizeLocale, translate } from '../../shared/locales'
import { isRemoteProjectKey } from '../../shared/workspaceProjectKey'
import type { WorkspaceSwitchOptions } from '../../shared/workspaceProjects'
import type { WorkspaceSetupModelListRequest, WorkspaceSetupRequest } from '../../shared/workspaceSetup'
import { ensureDefaultChatWorkspace, isDefaultChatWorkspace } from '../defaultChatWorkspace'
import { DesktopAppServerClient } from '../DesktopAppServerClient'
import { type IpcHandlerCallbacks } from '../ipcBridge'
import { resolveDotCraftRuntimeTools } from '../ripgrepRuntime'
import { registerLocalProject } from '../localProjectOperations'
import { mentionedApps } from '../computerUse/mentionedApps'
import { computerUseManager } from '../computerUse/runtime'
import { recordBrowserPluginInstall, recordBrowserPluginUninstall } from '../plugins/defaultBrowserPlugin'
import { forgetLocalProject, getLocalProjectDetails } from '../settings'
import { discoverThreadPulls } from '../threadPulls/discovery'
import { viewerBrowserManager } from '../viewerBrowser'
import { invalidateForegroundFileAccess, revokeAllWindowFileAccess } from '../windowFileAccess'
import { hasRemoteEndpointArg } from '../workspaceArgs'
import { getForegroundWorkspaceClient } from '../workspaceConnectionRouting'
import { listSetupModels, loginSetupProvider, runWorkspaceSetup } from '../workspaceSetup'
import { beginWorkspaceThreadListRequest } from '../workspaceThreadCache'
import { hideExternalProject } from './windowExternalProjects'
import { startLocalProjectConnection } from './windowSecondaryConnections'
import type { DesktopWindowRuntime } from './windowRuntime'
import { observeLinkedChatNotification, openThreadProject } from './windowThreadProjects'
import { resolveLocalUsageConnection } from './windowUsageStatistics'

export async function removeLocalProject(ctx: DesktopWindowRuntime, workspacePath: string): Promise<void> {
  const entry = ctx.getWorkspaceConnection(workspacePath)
  if (entry?.role === 'secondary') {
    ctx.disposeWorkspaceConnection(entry)
  }
  await ctx.app.localProjects.remove(workspacePath)
  forgetLocalProject(ctx.settings, workspacePath)
  ctx.app.persistWindowSettings(ctx.settings)
  ctx.emitWorkspaceProjects()
}

export async function switchForegroundWorkspace(
  ctx: DesktopWindowRuntime,
  newPath: string,
  connectionKey?: string,
  { existingProjectOnly = false }: WorkspaceSwitchOptions = {}
): Promise<void | false> {
  const generation = ++ctx.deviceOpenGeneration
  const isChat = !connectionKey && isDefaultChatWorkspace(newPath)
  if (existingProjectOnly && !isChat) {
    const projects = ctx.app.localProjects
    const refreshed = await projects.refresh()
    if (generation !== ctx.deviceOpenGeneration) return false
    if (!refreshed || !projects.has(newPath)) {
      throw new Error('The destination project is no longer available in Projects.')
    }
  }
  if (ctx.mainWindow) invalidateForegroundFileAccess(ctx.mainWindow.webContents.id)
  if (connectionKey) {
    const entry = ctx.workspaceConnections.get(connectionKey)
    if (!entry?.initializeResult) throw new Error('Workspace connection is not available.')
    await ctx.promoteWorkspaceConnection(entry)
    return
  }
  ctx.clearPendingDeviceOpenRetry()
  if (ctx.activeRemoteProject || ctx.settings.activeRemoteDevice) {
    const previous = ctx.wireClient ? ctx.findWorkspaceConnectionByClient(ctx.wireClient)
      : ctx.activeRemoteProject ? ctx.workspaceConnections.get(ctx.activeRemoteProject.projectId) : undefined
    if (previous) ctx.demoteWorkspaceConnection(previous)
    ctx.setActiveRemoteProject(null)
    await ctx.updateSettings({
      connectionMode: 'local', activeRemoteDevice: undefined,
      activeRemoteStack: undefined, activeRemoteProject: undefined
    })
    ctx.previousLocalForegroundWorkspacePath = null
  }

  if (isChat) ensureDefaultChatWorkspace()
  ctx.recordForegroundWorkspace(newPath, !existingProjectOnly)
  ctx.emitWorkspaceProjects()
  const connected = await ctx.connectToAppServer(newPath)
  if (existingProjectOnly && !connected) return false
  if (ctx.mainWindow && !ctx.mainWindow.isDestroyed()) {
    const loc = normalizeLocale(ctx.settings.locale)
    ctx.mainWindow.setTitle(
      translate(loc, 'app.titleWithWorkspace', { name: ctx.workspaceTitleName(newPath, loc) })
    )
  }
}

export function buildCallbacks(ctx: DesktopWindowRuntime): IpcHandlerCallbacks {
  const browserPluginSettings = () => ({ settings: ctx.settings, persist: ctx.app.persistWindowSettings })
  return {
    onSwitchWorkspace: ctx.switchForegroundWorkspace,
    onOpenDesktopLink: async (url: string) => {
      const handled = ctx.handleDesktopDeepLink(url)
      if (!handled) throw new Error('Unsupported DotCraft link')
      await handled
    },
    onClearWorkspaceSelection: async () => {
      await ctx.clearWorkspaceSelection()
    },
    onRunWorkspaceSetup: async (request: WorkspaceSetupRequest) => {
      if (!ctx.currentWorkspacePath) {
        throw new Error('Open a workspace before running setup.')
      }
      await runWorkspaceSetup(ctx.currentWorkspacePath, request, ctx.settings)
      ctx.emitCurrentWorkspaceStatus(ctx.currentWorkspacePath)
      await ctx.connectToAppServer(ctx.currentWorkspacePath)
    },
    onListSetupModels: async (request: WorkspaceSetupModelListRequest) => {
      return listSetupModels(request, { settings: ctx.settings })
    },
    onLoginSetupProvider: async (request: WorkspaceSetupModelListRequest) =>
      loginSetupProvider(request, { settings: ctx.settings }),
    onOpenNewWindow: (options) => {
      ctx.app.openNewWindow(options)
    },
    onRestartManagedAppServer: ctx.restartCurrentManagedAppServer,
    onRetryAppServerConnection: ctx.retryCurrentAppServerConnection,
    onApplyConnectionSettings: ctx.applyConnectionSettings,
    getSshMachinesManager: ctx.getSshMachinesManager,
    onConnectDockerDeployment: ctx.connectDockerDeployment,
    onDisconnectDockerDeployment: ctx.disconnectDockerDeployment,
    onOpenRemoteProject: ctx.openSshRemoteProject,
    onLeaveRemoteProject: ctx.leaveSshRemoteProject,
    getPairedComputersManager: () => ctx.app.pairedComputers,
    onOpenPairedComputerProject: ctx.openPairedComputerProject,
    onLeavePairedComputerProject: ctx.leavePairedComputerProject,
    onDisconnectRemoteProject: (projectId) => ctx.disconnectRemoteProject(projectId),
    registerExternalProject: (registration) => ctx.registerExternalProject(registration),
    unregisterExternalProject: (pluginId, id) => ctx.unregisterExternalProject(pluginId, id),
    openExternalProject: (projectId) => ctx.openExternalProject(projectId),
    getSettings: () => ctx.settings,
    updateSettings: ctx.updateSettings,
    getHubClient: () => ctx.app.createHubClient(ctx.settings),
    localImportAvailable: !hasRemoteEndpointArg(ctx.argv),
    getLocalProjectPaths: () => ctx.app.localProjects.list().map((project) => project.path),
    getThreadPulls: async (threadId, connectionKey) => {
      const entry = ctx.workspaceConnections.get(connectionKey)
      if (!entry?.connected || entry.kind === 'chat') return []
      const { workspacePath } = entry
      const project = entry.kind === 'local' ? getLocalProjectDetails(ctx.settings, workspacePath) : undefined
      const watches = ctx.app.pullWatches.watchesForThread(threadId).map(watch => watch.pull)
      const pulls = await discoverThreadPulls(entry.client, threadId, {
        workspacePath, primaryFolder: project?.primaryFolder, secondaryFolders: project?.secondaryFolders,
        remote: entry.kind === 'remote'
      }, watches, ctx.app.removedPulls)
      ctx.app.tasks.linkedChats?.setPulls(entry.projectId, threadId, pulls)
      return pulls
    },
    getWorkspaceProjects: ctx.getWorkspaceProjectsPayload,
    removeProject: async (pathOrId: string) => {
      if (pathOrId.startsWith('remote:plugin:')) return hideExternalProject(ctx, pathOrId)
      if (ctx.isWorkspaceForeground(pathOrId)) {
        throw new Error('Cannot remove the foreground project from Projects.')
      }
      await ctx.removeLocalProject(pathOrId)
    },
    saveLocalProject: async (params) => {
      await registerLocalProject({
        openInHub: (projectPath) => ctx.app.localProjects.open(projectPath),
        settings: ctx.settings,
        persistSettings: ctx.app.persistWindowSettings,
        broadcastProjects: ctx.app.broadcastWorkspaceProjects
      }, params)
    },
    respondDesktopToolConfirm: (requestId, confirmed) => {
      const ownerId = ctx.mainWindow?.webContents.id
      return ownerId !== undefined && ctx.app.toolConfirm.respond(ownerId, requestId, confirmed)
    },
    restartWorkspace: async (workspacePath: string) => {
      const hubClient = ctx.app.createHubClient(ctx.settings)
      await hubClient.restartAppServer(workspacePath, resolveDotCraftRuntimeTools())
    },
    stopWorkspace: async (workspacePath: string) => {
      const hubClient = ctx.app.createHubClient(ctx.settings)
      await hubClient.stopAppServer(workspacePath)
    },
    startProject: (workspacePath: string) => startLocalProjectConnection(ctx, workspacePath),
    archiveThreadInWorkspace: async (workspacePath: string, threadId: string, connectionKey?: string) => {
      const id = threadId.trim()
      if (!id) throw new Error('A thread id is required to archive.')
      const open = connectionKey ? ctx.workspaceConnections.get(connectionKey) : ctx.getWorkspaceConnection(workspacePath)
      const entry = open?.connected || isRemoteProjectKey(connectionKey) ? open : await openThreadProject(ctx, {
        id: connectionKey ?? ctx.localProjectId(workspacePath), name: workspacePath, path: workspacePath
      })
      if (!entry || !entry.connected) {
        throw new Error('Workspace connection is not available for archiving.')
      }
      await entry.client.sendRequest('thread/archive', { threadId: id })
      if (ctx.workspaceConnections.get(entry.key) === entry) {
        ctx.applyWorkspaceThreadNotification(entry, 'thread/archived', { threadId: id })
        observeLinkedChatNotification(ctx, entry, 'thread/archived', { threadId: id })
      }
    },
    getUsageConnection: () => resolveLocalUsageConnection(ctx),
    getConnectionKey: (client) => ctx.findWorkspaceConnectionByClient(client)?.key ?? null,
    getConnectionClient: (key) => {
      const entry = ctx.workspaceConnections.get(key)
      return entry?.connected ? entry.client : null
    },
    getConnectionContext: client => {
      const entry = ctx.findWorkspaceConnectionByClient(client)
      return entry ? {
        workspacePath: entry.workspacePath,
        remote: entry.kind === 'remote',
        capabilities: entry.initializeResult?.capabilities
      } : null
    },
    onAppServerRequestStarted: (client, method, params) => {
      const entry = ctx.findWorkspaceConnectionByClient(client)
      if (entry && entry.kind !== 'remote') {
        recordBrowserPluginUninstall(browserPluginSettings(), method, params)
      }
      return entry ? beginWorkspaceThreadListRequest(entry, method, params) : undefined
    },
    onAppServerRequestCompleted: (client, method, params, result, requestGeneration) => {
      ctx.observeAppServerRequestCompletion(client, method, params, result, requestGeneration)
      if (ctx.findWorkspaceConnectionByClient(client)?.kind !== 'remote') {
        recordBrowserPluginInstall(browserPluginSettings(), method, params)
        const mentioned = mentionedApps(params)
        if (mentioned) computerUseManager.approveForThread(mentioned.threadId, mentioned.appIds)
      }
      const unarchivedIn = method === 'thread/unarchive' ? ctx.findWorkspaceConnectionByClient(client) : undefined
      if (unarchivedIn) observeLinkedChatNotification(ctx, unarchivedIn, 'thread/unarchived', params)
      ctx.getThreadTasks().observeUserRequest(method, params)
      ctx.app.toolConfirm.observeUserRequest(method, params)
    },
    getUserInputAutoResolutionSnapshot: () => ctx.userInputAutoResolution.getSnapshot(),
    onUserInputConversationPresented: (threadId) => {
      ctx.userInputAutoResolution.setPresentedThread(threadId)
    },
    onUserInputConversationActivity: (threadId) => {
      ctx.userInputAutoResolution.recordConversationActivity(threadId)
    },
    onUserInputAutoResolutionSnoozed: (threadId, requestId) => {
      ctx.userInputAutoResolution.snooze(threadId, requestId)
    },
    getConnectionStatus: () => ctx.lastConnectionStatus,
    getWorkspaceStatus: () => ctx.getWorkspaceStatusForRenderer(ctx.currentWorkspacePath)
  }
}

export function getForegroundWireClient(ctx: DesktopWindowRuntime): DesktopAppServerClient | null {
  return getForegroundWorkspaceClient({
    appQuitting: ctx.runtimeIsStopping(),
    mainWindow: ctx.mainWindow,
    wireClient: ctx.wireClient,
    connection: ctx.workspaceConnections.get(
      ctx.activeRemoteProject?.projectId ?? ctx.localProjectId(ctx.currentWorkspacePath)
    )
  })
}

export function reregisterIpcForWorkspace(ctx: DesktopWindowRuntime, workspacePath: string): void {
  ctx.registerDesktopIpcHandlers(workspacePath, ctx.getForegroundWireClient)
  ctx.oratorio?.contextChanged()
}

export async function openWorkspaceWithoutConnection(
  ctx: DesktopWindowRuntime,
  workspacePath: string
): Promise<void> {
  if (ctx.runtimeIsStopping()) {
    return
  }

  await ctx.teardownRuntime('switch to setup-required workspace')
  ctx.closeActiveRemoteForwards()
  ctx.currentWorkspacePath = workspacePath

  ctx.reregisterIpcForWorkspace(workspacePath)

  const win = ctx.mainWindow
  if (!win || win.isDestroyed()) {
    return
  }

  ctx.emitWorkspaceStatus(win, ctx.getWorkspaceStatusForRenderer(workspacePath))
  ctx.emitConnectionStatus(win, { status: 'disconnected' })
}

export async function clearWorkspaceSelection(ctx: DesktopWindowRuntime): Promise<void> {
  if (ctx.mainWindow) revokeAllWindowFileAccess(ctx.mainWindow.webContents.id)
  if (ctx.currentWorkspacePath) {
    await ctx.teardownRuntime('clear workspace selection', { clearWorkspace: true })
  }
  ctx.closeActiveRemoteForwards()

  if (ctx.mainWindow && !ctx.mainWindow.isDestroyed()) {
    viewerBrowserManager.destroyAllTabs(ctx.mainWindow)
  }

  ctx.currentWorkspacePath = ''

  ctx.settings.lastForegroundEntry = 'welcome'
  ctx.settings.lastSessionTarget = undefined
  ctx.app.persistWindowSettings(ctx.settings)

  const win = ctx.mainWindow
  if (!win || win.isDestroyed()) {
    return
  }

  ctx.reregisterIpcForWorkspace('')
  const loc = normalizeLocale(ctx.settings.locale)
  win.setTitle(translate(loc, 'app.brandSubtitle'))
  ctx.emitWorkspaceStatus(win, ctx.getWorkspaceStatusForRenderer(''))
  ctx.emitConnectionStatus(win, { status: 'disconnected' })
}
