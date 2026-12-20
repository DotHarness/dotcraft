import {
  externalProjectId,
  validateExternalAppServerEndpoint,
  type ExternalProjectRegistration
} from '../../shared/externalProjects'
import type { WorkspaceRemoteProjectMetadata } from '../../shared/workspaceProjects'
import { REMOTE_INITIALIZE_TIMEOUT_MS } from './windowConstants'
import type { DesktopWindowRuntime } from './windowRuntime'
import type { ActiveRemoteProject } from './windowTypes'

export interface RegisteredExternalProject {
  projectId: string
  pluginId: string
  id: string
  name: string
  safeEndpoint: string
  connectUrl: string
  tokenPresent: boolean
  displayPath: string
  identityWorkspacePath: string
}

export function buildExternalRemoteProject(
  _ctx: DesktopWindowRuntime,
  registered: RegisteredExternalProject,
  localWorkspacePath: string
): ActiveRemoteProject {
  const remote: WorkspaceRemoteProjectMetadata = {
    source: 'plugin',
    pluginId: registered.pluginId,
    remoteProjectId: registered.id,
    projectName: registered.name,
    displayPath: registered.displayPath,
    endpoint: registered.safeEndpoint
  }
  return {
    projectId: registered.projectId,
    source: 'plugin',
    name: registered.name,
    identityWorkspacePath: registered.identityWorkspacePath,
    displayPath: registered.displayPath,
    endpoint: registered.safeEndpoint,
    localWorkspacePath,
    remote,
    status: {
      source: 'plugin',
      projectId: registered.projectId,
      displayName: registered.name,
      appServerWorkspacePath: registered.identityWorkspacePath,
      endpoint: registered.safeEndpoint,
      projectName: registered.name,
      remoteProjectId: registered.id
    }
  }
}

export async function registerExternalProject(
  ctx: DesktopWindowRuntime,
  registration: ExternalProjectRegistration
): Promise<{ projectId: string }> {
  const pluginId = registration.pluginId?.trim() ?? ''
  const id = registration.id?.trim() ?? ''
  const name = registration.name?.trim() ?? ''
  if (!pluginId) throw new Error('External project pluginId is required.')
  if (!id) throw new Error('External project id is required.')
  if (!name) throw new Error('External project name is required.')

  const validated = validateExternalAppServerEndpoint(registration.endpoint, registration.token)
  const projectId = externalProjectId(pluginId, id)
  const displayPath = registration.displayPath?.trim() || validated.safeEndpoint
  const identityWorkspacePath = registration.identityWorkspacePath?.trim() || projectId

  const previous = ctx.externalProjects.get(projectId)
  const next: RegisteredExternalProject = {
    projectId,
    pluginId,
    id,
    name,
    safeEndpoint: validated.safeEndpoint,
    connectUrl: validated.connectUrl,
    tokenPresent: validated.tokenPresent,
    displayPath,
    identityWorkspacePath
  }
  ctx.externalProjects.set(projectId, next)

  const existing = ctx.workspaceConnections.get(projectId)
  const anchorPath = existing?.localWorkspacePath || ctx.remoteForegroundAnchorPath()
  const nextRemoteProject = buildExternalRemoteProject(ctx, next, anchorPath)

  if (ctx.activeRemoteProject?.projectId === projectId) {
    ctx.setActiveRemoteProject(nextRemoteProject)
    ctx.emitCurrentWorkspaceStatus(anchorPath)
  }

  if (existing) {
    existing.displayPath = nextRemoteProject.displayPath
    existing.remote = nextRemoteProject.remote
    existing.remoteProject = nextRemoteProject
    if (previous && existing.wsUrl !== next.connectUrl && !existing.client.isDisposed) {
      await ctx.connectViaWebSocket(anchorPath, next.connectUrl, {
        autoReconnect: true,
        initializeTimeoutMs: REMOTE_INITIALIZE_TIMEOUT_MS,
        initialDisconnectIsError: true,
        projectId,
        projectKind: 'remote',
        identityWorkspacePath: nextRemoteProject.identityWorkspacePath,
        displayPath: nextRemoteProject.displayPath,
        remote: nextRemoteProject.remote,
        remoteDiagnostic: {
          stage: 'external-plugin',
          hostName: next.pluginId,
          tokenPresent: next.tokenPresent
        },
        role: existing.role,
        existingEntry: existing,
        remoteProject: nextRemoteProject
      })
    }
  }

  ctx.emitWorkspaceProjects()
  return { projectId }
}

export async function unregisterExternalProject(
  ctx: DesktopWindowRuntime,
  pluginId: string,
  id: string
): Promise<void> {
  const projectId = externalProjectId(pluginId, id)
  const removed = ctx.externalProjects.delete(projectId)
  const entry = ctx.workspaceConnections.get(projectId)

  if (ctx.activeRemoteProject?.projectId === projectId) {
    await ctx.disconnectActiveRemoteProject({ restorePreviousLocal: true })
  } else if (entry) {
    ctx.disposeWorkspaceConnection(entry)
  }

  if (removed || entry) {
    ctx.emitWorkspaceProjects()
  }
}

export async function hideExternalProject(ctx: DesktopWindowRuntime, projectId: string): Promise<void> {
  if (!ctx.externalProjects.has(projectId)) return
  await ctx.disconnectRemoteProject(projectId)
  const hidden = new Set(ctx.settings.hiddenExternalProjectIds)
  hidden.add(projectId)
  ctx.settings.hiddenExternalProjectIds = [...hidden]
  ctx.app.persistWindowSettings(ctx.settings)
  ctx.app.broadcastWorkspaceProjects()
}

export async function openExternalProject(
  ctx: DesktopWindowRuntime,
  projectId: string
): Promise<void> {
  if (ctx.argv.some((arg) => arg === '--remote' || arg.startsWith('--remote='))) {
    throw new Error('External projects cannot be opened while Desktop was launched with --remote.')
  }

  const registered = ctx.externalProjects.get(projectId)
  if (!registered) {
    throw new Error(`External project '${projectId}' is not registered.`)
  }

  const hidden = ctx.settings.hiddenExternalProjectIds
  if (hidden?.includes(projectId)) {
    ctx.settings.hiddenExternalProjectIds = hidden.filter(id => id !== projectId)
    ctx.app.persistWindowSettings(ctx.settings)
    ctx.app.broadcastWorkspaceProjects()
  }

  const existing = ctx.workspaceConnections.get(projectId)
  if (existing?.connected) {
    await ctx.promoteWorkspaceConnection(existing)
    return
  }

  const anchorPath = ctx.remoteForegroundAnchorPath()
  const project = buildExternalRemoteProject(ctx, registered, anchorPath)
  ctx.prepareRemoteForeground(project)
  ctx.emitCurrentWorkspaceStatus(anchorPath)

  await ctx.connectViaWebSocket(anchorPath, registered.connectUrl, {
    autoReconnect: true,
    initializeTimeoutMs: REMOTE_INITIALIZE_TIMEOUT_MS,
    initialDisconnectIsError: true,
    projectId: project.projectId,
    projectKind: 'remote',
    identityWorkspacePath: project.identityWorkspacePath,
    displayPath: project.displayPath,
    remote: project.remote,
    remoteDiagnostic: {
      stage: 'external-plugin',
      hostName: registered.pluginId,
      tokenPresent: registered.tokenPresent
    },
    role: 'foreground',
    existingEntry: existing,
    remoteProject: project
  })
  ctx.enforceSecondaryWorkspaceBudget()
}
