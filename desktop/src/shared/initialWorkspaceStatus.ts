import { tryNormalizeProviderProtocol } from './providerProtocols'

export type InitialWorkspaceSetupState = 'no-workspace' | 'needs-setup' | 'ready'

export interface InitialWorkspaceProviderSummary {
  id: string
  displayName: string
  protocol: string
  backendId?: string
  hasApiKey: boolean
  endPoint: string
  networkTimeoutSeconds?: number | null
  authMethod?: string
}

export interface InitialWorkspaceUserConfigDefaults {
  providerId?: string
  model?: string
}

export interface InitialWorkspaceStatusPayload {
  status: InitialWorkspaceSetupState
  workspacePath: string
  hasUserConfig: boolean
  userConfigDefaults?: InitialWorkspaceUserConfigDefaults
  providers: InitialWorkspaceProviderSummary[]
  remote?: InitialRemoteWorkspaceStatusPayload
}

export interface InitialRemoteWorkspaceStatusPayload {
  source?: 'servers' | 'ssh' | 'device' | 'manual' | 'cli' | 'plugin'
  projectId?: string
  displayName?: string
  endpoint?: string
  hostId?: string
  stackId?: string
  serverName?: string
  stackName?: string
  workspaceDir?: string
  appServerWorkspacePath?: string
  composeDir?: string
  projectName?: string
  remoteProjectId?: string
}

export const INITIAL_WORKSPACE_STATUS_ARG_PREFIX = '--dotcraft-initial-workspace-status='

export const DEFAULT_INITIAL_WORKSPACE_STATUS: InitialWorkspaceStatusPayload = {
  status: 'no-workspace',
  workspacePath: '',
  hasUserConfig: false,
  providers: []
}

export function encodeInitialWorkspaceStatusArg(status: InitialWorkspaceStatusPayload): string {
  return `${INITIAL_WORKSPACE_STATUS_ARG_PREFIX}${encodeURIComponent(JSON.stringify(status))}`
}

export function readInitialWorkspaceStatusFromArgv(argv: readonly string[]): InitialWorkspaceStatusPayload {
  const arg = argv.find((value) => value.startsWith(INITIAL_WORKSPACE_STATUS_ARG_PREFIX))
  if (!arg) return DEFAULT_INITIAL_WORKSPACE_STATUS

  const raw = arg.slice(INITIAL_WORKSPACE_STATUS_ARG_PREFIX.length)
  try {
    const parsed = JSON.parse(decodeURIComponent(raw)) as unknown
    return normalizeInitialWorkspaceStatus(parsed) ?? DEFAULT_INITIAL_WORKSPACE_STATUS
  } catch {
    return DEFAULT_INITIAL_WORKSPACE_STATUS
  }
}

function normalizeInitialWorkspaceStatus(value: unknown): InitialWorkspaceStatusPayload | null {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return null

  const raw = value as Record<string, unknown>
  if (!isWorkspaceSetupState(raw.status)) return null
  if (raw.status !== 'no-workspace' && typeof raw.workspacePath !== 'string') return null
  if (typeof raw.hasUserConfig !== 'boolean') return null
  if (!Array.isArray(raw.providers)) return null

  const providers = raw.providers
    .map(normalizeProviderSummary)
    .filter((provider): provider is InitialWorkspaceProviderSummary => provider != null)

  const normalized: InitialWorkspaceStatusPayload = {
    status: raw.status,
    workspacePath: typeof raw.workspacePath === 'string' ? raw.workspacePath : '',
    hasUserConfig: raw.hasUserConfig === true,
    providers
  }

  const userConfigDefaults = normalizeUserConfigDefaults(raw.userConfigDefaults)
  if (userConfigDefaults) {
    normalized.userConfigDefaults = userConfigDefaults
  }

  const remote = normalizeRemoteWorkspaceStatus(raw.remote)
  if (remote) {
    normalized.remote = remote
  }

  return normalized
}

function normalizeRemoteWorkspaceStatus(value: unknown): InitialRemoteWorkspaceStatusPayload | null {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return null

  const raw = value as Record<string, unknown>
  const source = raw.source === 'manual' || raw.source === 'cli' || raw.source === 'servers' || raw.source === 'ssh' || raw.source === 'device' || raw.source === 'plugin'
    ? raw.source
    : undefined
  const projectId = typeof raw.projectId === 'string' ? raw.projectId.trim() : ''
  const displayName = typeof raw.displayName === 'string' ? raw.displayName.trim() : ''
  const endpoint = typeof raw.endpoint === 'string' ? raw.endpoint.trim() : ''
  const hostId = typeof raw.hostId === 'string' ? raw.hostId.trim() : ''
  const stackId = typeof raw.stackId === 'string' ? raw.stackId.trim() : ''
  const serverName = typeof raw.serverName === 'string' ? raw.serverName.trim() : ''
  const stackName = typeof raw.stackName === 'string' ? raw.stackName.trim() : ''
  const workspaceDir = typeof raw.workspaceDir === 'string' ? raw.workspaceDir.trim() : ''
  const appServerWorkspacePath =
    typeof raw.appServerWorkspacePath === 'string' ? raw.appServerWorkspacePath.trim() : ''
  const composeDir = typeof raw.composeDir === 'string' ? raw.composeDir.trim() : ''
  const remoteProjectId = typeof raw.remoteProjectId === 'string' ? raw.remoteProjectId.trim() : ''
  if (source === 'manual' || source === 'cli') {
    if (!projectId || !displayName || !endpoint) return null
  } else if (source === 'ssh') {
    if (!projectId || !displayName || !hostId || !remoteProjectId || !appServerWorkspacePath) return null
  } else if (!hostId || !stackId || !serverName || !stackName || !workspaceDir || !composeDir) {
    return null
  }

  const projectName = typeof raw.projectName === 'string' ? raw.projectName.trim() : ''
  return {
    ...(source ? { source } : {}),
    ...(projectId ? { projectId } : {}),
    ...(displayName ? { displayName } : {}),
    ...(endpoint ? { endpoint } : {}),
    ...(hostId ? { hostId } : {}),
    ...(stackId ? { stackId } : {}),
    ...(serverName ? { serverName } : {}),
    ...(stackName ? { stackName } : {}),
    ...(workspaceDir ? { workspaceDir } : {}),
    ...(appServerWorkspacePath ? { appServerWorkspacePath } : {}),
    ...(composeDir ? { composeDir } : {}),
    ...(remoteProjectId ? { remoteProjectId } : {}),
    ...(projectName ? { projectName } : {})
  }
}

function normalizeProviderSummary(value: unknown): InitialWorkspaceProviderSummary | null {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return null

  const raw = value as Record<string, unknown>
  const backendId = typeof raw.backendId === 'string' && raw.backendId ? raw.backendId : undefined
  const protocol = backendId
    ? typeof raw.protocol === 'string' ? raw.protocol : null
    : tryNormalizeProviderProtocol(raw.protocol)
  if (
    typeof raw.id !== 'string' ||
    typeof raw.displayName !== 'string' ||
    protocol == null ||
    typeof raw.endPoint !== 'string'
  ) {
    return null
  }

  const provider: InitialWorkspaceProviderSummary = {
    id: raw.id,
    displayName: raw.displayName,
    protocol,
    ...(backendId ? { backendId } : {}),
    hasApiKey: raw.hasApiKey === true,
    endPoint: raw.endPoint
  }
  if (typeof raw.authMethod === 'string') provider.authMethod = raw.authMethod

  if (typeof raw.networkTimeoutSeconds === 'number' || raw.networkTimeoutSeconds === null) {
    provider.networkTimeoutSeconds = raw.networkTimeoutSeconds
  }

  return provider
}

function normalizeUserConfigDefaults(value: unknown): InitialWorkspaceUserConfigDefaults | null {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return null

  const raw = value as Record<string, unknown>
  const defaults: InitialWorkspaceUserConfigDefaults = {}
  if (typeof raw.providerId === 'string') {
    defaults.providerId = raw.providerId
  }
  if (typeof raw.model === 'string') {
    defaults.model = raw.model
  }

  return Object.keys(defaults).length > 0 ? defaults : null
}

function isWorkspaceSetupState(value: unknown): value is InitialWorkspaceSetupState {
  return value === 'no-workspace' || value === 'needs-setup' || value === 'ready'
}
