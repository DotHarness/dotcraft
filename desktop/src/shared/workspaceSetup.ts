import type { ModelPreference } from './modelPreference'
import type { ModelServiceConnection } from './modelService'
import type { DesktopProviderProtocol } from './providerProtocols'

export type WorkspaceSetupState = 'no-workspace' | 'needs-setup' | 'ready'
export type WorkspaceSetupProviderProtocol = DesktopProviderProtocol
export type WorkspaceSetupProviderMode = 'existing' | 'create' | 'skip'

/** Built-in methods are `apiKey` and `chatgptOAuth`; backend providers use their backend's method ids. */
export type ProviderAuthMethod = string

export interface WorkspaceSetupProviderSummary {
  id: string
  displayName: string
  serviceName?: string
  /** A built-in API format, or the backend's own protocol id when `backendId` is set. */
  protocol: string
  backendId?: string
  hasApiKey: boolean
  endPoint: string
  networkTimeoutSeconds?: number | null
  authMethod?: ProviderAuthMethod
}

export interface WorkspaceUserConfigDefaults {
  providerId?: string
  model?: string
  preference?: ModelPreference
}

export interface RemoteWorkspaceStatusPayload {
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

export interface WorkspaceStatusPayload {
  status: WorkspaceSetupState
  workspacePath: string
  hasUserConfig: boolean
  userConfigDefaults?: WorkspaceUserConfigDefaults
  providers: WorkspaceSetupProviderSummary[]
  modelService?: ModelServiceConnection
  remote?: RemoteWorkspaceStatusPayload
}

export interface WorkspaceSetupProviderDraft {
  id: string
  displayName: string
  protocol: string
  backendId?: string | null
  apiKey: string
  endPoint: string
  networkTimeoutSeconds?: number | null
  authMethod?: ProviderAuthMethod
}

export interface WorkspaceSetupRequest {
  model: string
  preference: ModelPreference
  providerMode: WorkspaceSetupProviderMode
  providerId?: string
  provider?: WorkspaceSetupProviderDraft
}

export type WorkspaceSetupModelListRequest =
  | { providerId: string }
  | { provider: WorkspaceSetupProviderDraft }

export interface WorkspaceSetupSignInResult {
  kind: 'success' | 'error'
  errorCode?: string
  errorMessage?: string
}

export type WorkspaceSetupModelListResult =
  | { kind: 'success'; models: WorkspaceSetupModelCatalogItem[] }
  | { kind: 'auth-required' }
  | { kind: 'unsupported' }
  | { kind: 'missing-key' }
  | { kind: 'error'; retryable?: boolean }

export interface WorkspaceSetupModelCatalogItem {
  id: string
  ownedBy?: string
  createdAt?: string
  reasoning?: {
    supportsDisable: boolean
    supportedEfforts: Array<{
      effort: 'low' | 'medium' | 'high' | 'extraHigh' | 'max' | 'ultra' | 'persistent'
      label: string
      description: string
    }>
    defaultEffort: 'low' | 'medium' | 'high' | 'extraHigh' | 'max' | 'ultra' | 'persistent'
    supportedOutputs: Array<'none' | 'summary' | 'full'>
    defaultOutput: 'none' | 'summary' | 'full'
  } | null
  speed?: {
    supportedModes: Array<'standard' | 'fast' | 'ultrafast'>
    defaultMode: 'standard' | 'fast' | 'ultrafast'
  } | null
  contextWindow?: number | null
}
