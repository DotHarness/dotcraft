import { execFile, spawn } from 'child_process'
import { existsSync, readFileSync } from 'fs'
import { homedir } from 'os'
import { join } from 'path'
import { resolveBinaryLocation } from './AppServerManager'
import { parseJsonConfig } from '../shared/jsonConfig'
import type { AppSettings } from './settings'
import { suppliedByModelService, type ModelServiceConnection } from '../shared/modelService'
import { normalizeProviderProtocol } from '../shared/providerProtocols'
import {
  findProviderPreference,
  readProviderPreferences,
  type ModelPreference
} from '../shared/modelPreference'
import type {
  WorkspaceSetupModelCatalogItem,
  WorkspaceSetupModelListRequest,
  WorkspaceSetupModelListResult,
  WorkspaceSetupProviderDraft,
  WorkspaceSetupProviderSummary,
  WorkspaceSetupRequest,
  WorkspaceSetupSignInResult,
  WorkspaceSetupState,
  WorkspaceStatusPayload
} from '../shared/workspaceSetup'

function normalizeSetupModelListResult(value: unknown): WorkspaceSetupModelListResult {
  if (!value || typeof value !== 'object') return { kind: 'error' }

  const result = value as {
    kind?: unknown
    models?: unknown
    retryable?: unknown
  }
  if (result.kind !== 'success') {
    if (result.kind === 'auth-required' || result.kind === 'unsupported' || result.kind === 'missing-key') {
      return { kind: result.kind }
    }
    return {
      kind: 'error',
      ...(typeof result.retryable === 'boolean' ? { retryable: result.retryable } : {})
    }
  }

  if (!Array.isArray(result.models)) return { kind: 'error' }
  const models = result.models
    .map((item): WorkspaceSetupModelCatalogItem | null => {
      if (typeof item === 'string') {
        const id = item.trim()
        return id ? { id } : null
      }
      if (!item || typeof item !== 'object' || Array.isArray(item)) return null
      const record = item as Record<string, unknown>
      const rawId = record.id ?? record.Id
      const id = typeof rawId === 'string' ? rawId.trim() : ''
      return id ? { ...record, id } as WorkspaceSetupModelCatalogItem : null
    })
    .filter((item): item is WorkspaceSetupModelCatalogItem => item != null)

  return { kind: 'success', models }
}


function buildBinaryResolutionError(settings: AppSettings): Error {
  const resolved = resolveBinaryLocation({
    binarySource: settings.binarySource,
    binaryPath: settings.appServerBinaryPath,
    preferDevBuild: import.meta.env.DEV,
    requireDevBuild: import.meta.env.DEV
  })

  if (resolved.path) {
    return new Error('DotCraft binary resolved unexpectedly.')
  }

  if (resolved.source === 'custom') {
    const configuredPath = settings.appServerBinaryPath?.trim()
    return new Error(
      configuredPath
        ? `Configured DotCraft binary not found: ${configuredPath}`
        : 'Custom DotCraft binary path is empty. Please choose a binary or switch to another source.'
    )
  }

  if (resolved.source === 'path') {
    return new Error(
      'DotCraft binary not found on PATH. Install dotcraft or switch to the bundled binary in Settings.'
    )
  }

  return new Error(
    import.meta.env.DEV
      ? 'Local DotCraft build not found. Run build_app.bat from the repository root before starting Desktop dev.'
      : 'Bundled DotCraft binary not found. Reinstall DotCraft or switch to another binary source in Settings.'
  )
}

function resolveDesktopBinary(settings: AppSettings): string {
  const resolved = resolveBinaryLocation({
    binarySource: settings.binarySource,
    binaryPath: settings.appServerBinaryPath,
    preferDevBuild: import.meta.env.DEV,
    requireDevBuild: import.meta.env.DEV
  })

  if (resolved.path) {
    return resolved.path
  }

  throw buildBinaryResolutionError(settings)
}

function getConfigValueCaseInsensitive(
  config: Record<string, unknown>,
  key: string
): unknown {
  const loweredKey = key.toLowerCase()
  const matchedKey = Object.keys(config).find((candidate) => candidate.toLowerCase() === loweredKey)
  return matchedKey ? config[matchedKey] : undefined
}

function readJsonObject(path: string): Record<string, unknown> | null {
  if (!existsSync(path)) {
    return null
  }

  try {
    const rawContent = readFileSync(path, 'utf8')
    return parseJsonConfig<Record<string, unknown> | null>(rawContent, null)
  } catch {
    return null
  }
}

function normalizeOptionalString(value: unknown): string | undefined {
  return typeof value === 'string' && value.trim() ? value.trim() : undefined
}

function readConfigString(
  config: Record<string, unknown> | null,
  key: string
): { present: boolean; value: string } {
  if (!config) return { present: false, value: '' }
  const matchedKey = Object.keys(config).find((candidate) => candidate.toLowerCase() === key.toLowerCase())
  if (!matchedKey) return { present: false, value: '' }
  const value = config[matchedKey]
  return { present: true, value: typeof value === 'string' ? value.trim() : '' }
}

function normalizeBuiltInAuthMethod(value: string | undefined): 'apiKey' | 'chatgptOAuth' {
  return value?.toLowerCase() === 'chatgptoauth' ? 'chatgptOAuth' : 'apiKey'
}

function normalizeOptionalNumber(value: unknown): number | null {
  return typeof value === 'number' && Number.isFinite(value) ? value : null
}

function readExplicitProviders(config: Record<string, unknown>): WorkspaceSetupProviderSummary[] {
  const providers = getConfigValueCaseInsensitive(config, 'Providers')
  if (providers == null || typeof providers !== 'object' || Array.isArray(providers)) {
    return []
  }

  return Object.entries(providers as Record<string, unknown>)
    .map(([rawId, rawProvider]): WorkspaceSetupProviderSummary | null => {
      const id = rawId.trim()
      if (!id || rawProvider == null || typeof rawProvider !== 'object' || Array.isArray(rawProvider)) {
        return null
      }

      const provider = rawProvider as Record<string, unknown>
      const displayName = normalizeOptionalString(getConfigValueCaseInsensitive(provider, 'DisplayName')) ?? id
      const apiKey = normalizeOptionalString(getConfigValueCaseInsensitive(provider, 'ApiKey'))
      const backendId = normalizeOptionalString(getConfigValueCaseInsensitive(provider, 'BackendId'))
      const protocol = getConfigValueCaseInsensitive(provider, 'Protocol')
      const authMethod = normalizeOptionalString(getConfigValueCaseInsensitive(provider, 'AuthMethod'))
      return {
        id,
        displayName,
        protocol: backendId ? normalizeOptionalString(protocol) ?? '' : normalizeProviderProtocol(protocol),
        ...(backendId ? { backendId } : {}),
        hasApiKey: apiKey != null,
        endPoint: normalizeOptionalString(getConfigValueCaseInsensitive(provider, 'EndPoint')) ?? '',
        networkTimeoutSeconds: normalizeOptionalNumber(getConfigValueCaseInsensitive(provider, 'NetworkTimeoutSeconds')),
        authMethod: backendId ? authMethod ?? 'apiKey' : normalizeBuiltInAuthMethod(authMethod)
      }
    })
    .filter((provider): provider is WorkspaceSetupProviderSummary => provider != null)
    .sort((a, b) => a.displayName.localeCompare(b.displayName))
}

function readModelService(config: Record<string, unknown> | null): ModelServiceConnection | null {
  const raw = config ? getConfigValueCaseInsensitive(config, 'ModelService') : null
  if (raw == null || typeof raw !== 'object' || Array.isArray(raw)) return null
  const service = raw as Record<string, unknown>
  const endpoint = normalizeOptionalString(getConfigValueCaseInsensitive(service, 'Endpoint'))
  if (!endpoint) return null
  return {
    id: normalizeOptionalString(getConfigValueCaseInsensitive(service, 'Id')) ?? '',
    displayName: normalizeOptionalString(getConfigValueCaseInsensitive(service, 'DisplayName')) ?? '',
    endpoint
  }
}

function maySupplyProvider(service: ModelServiceConnection | null, providerId: string): boolean {
  return service != null && providerId !== '' && (service.id === '' || suppliedByModelService(service.id, providerId))
}

function getUserConfigStatusFromParsed(
  parsed: Record<string, unknown> | null
): Pick<WorkspaceStatusPayload, 'hasUserConfig' | 'userConfigDefaults' | 'providers' | 'modelService'> {
  if (!parsed) {
    return {
      hasUserConfig: false,
      providers: []
    }
  }

  const providers = readExplicitProviders(parsed)
  const providerId = normalizeOptionalString(getConfigValueCaseInsensitive(parsed, 'ProviderId'))
  const preference = providerId ? readProviderPreference(parsed, providerId) : null
  const modelService = readModelService(parsed)
  const explicitProviderIds = new Set(providers.map((provider) => provider.id.toLowerCase()))
  return {
    hasUserConfig: true,
    userConfigDefaults: {
      providerId:
        providerId && (explicitProviderIds.has(providerId.toLowerCase()) || maySupplyProvider(modelService, providerId))
          ? providerId
          : undefined,
      model: preference?.model,
      preference: preference ?? undefined
    },
    providers,
    ...(modelService ? { modelService } : {})
  }
}

function mergeProviderSummaries(
  ...providerGroups: WorkspaceSetupProviderSummary[][]
): WorkspaceSetupProviderSummary[] {
  const merged = new Map<string, WorkspaceSetupProviderSummary>()
  for (const providers of providerGroups) {
    for (const provider of providers) {
      merged.set(provider.id.toLowerCase(), provider)
    }
  }
  return [...merged.values()].sort((a, b) => a.displayName.localeCompare(b.displayName))
}

function resolveEffectiveProviderId(
  workspaceConfig: Record<string, unknown> | null,
  userConfig: Record<string, unknown> | null
): string {
  const workspaceProviderId = readConfigString(workspaceConfig, 'ProviderId')
  if (workspaceProviderId.present) return workspaceProviderId.value

  const userProviderId = readConfigString(userConfig, 'ProviderId')
  return userProviderId.present ? userProviderId.value : ''
}

function readProviderPreference(
  config: Record<string, unknown> | null,
  providerId: string
): ModelPreference | null {
  if (!config || !providerId.trim()) return null
  return findProviderPreference(
    readProviderPreferences(getConfigValueCaseInsensitive(config, 'ProviderPreferences')),
    providerId
  )
}

function resolveEffectiveModel(
  workspaceConfig: Record<string, unknown> | null,
  userConfig: Record<string, unknown> | null
): ModelPreference | null {
  const providerId = resolveEffectiveProviderId(workspaceConfig, userConfig)
  return readProviderPreference(workspaceConfig, providerId) ?? readProviderPreference(userConfig, providerId)
}

function hasConfiguredProvider(
  providerId: string,
  providers: WorkspaceSetupProviderSummary[]
): boolean {
  if (!providerId) return false
  return providers.some((provider) => provider.id.toLowerCase() === providerId.toLowerCase())
}

function normalizeProviderForModelList(
  request: WorkspaceSetupModelListRequest,
  options?: { userConfigPath?: string }
): WorkspaceSetupProviderDraft | null {
  if ('provider' in request) {
    const backendId = request.provider.backendId?.trim() || null
    return {
      ...request.provider,
      id: request.provider.id.trim(),
      displayName: request.provider.displayName.trim(),
      backendId,
      protocol: backendId ? request.provider.protocol.trim() : normalizeProviderProtocol(request.provider.protocol),
      apiKey: request.provider.apiKey.trim(),
      endPoint: request.provider.endPoint.trim(),
      authMethod: backendId ? request.provider.authMethod?.trim() || 'apiKey' : normalizeBuiltInAuthMethod(request.provider.authMethod)
    }
  }

  const globalConfigPath = options?.userConfigPath ?? join(homedir(), '.craft', 'config.json')
  const parsed = readJsonObject(globalConfigPath)
  if (!parsed) return null
  const providerId = request.providerId.trim()
  const provider = readExplicitProviders(parsed).find((item) => item.id === providerId)
  if (!provider) return null

  const providers = getConfigValueCaseInsensitive(parsed, 'Providers') as Record<string, unknown> | undefined
  const providerKey = providers
    ? Object.keys(providers).find((key) => key.toLowerCase() === provider.id.toLowerCase())
    : undefined
  const rawProvider = providerKey ? providers?.[providerKey] : undefined
  const rawProviderRecord =
    rawProvider != null && typeof rawProvider === 'object' && !Array.isArray(rawProvider)
      ? rawProvider as Record<string, unknown>
      : {}
  return {
    id: provider.id,
    displayName: provider.displayName,
    protocol: provider.protocol,
    backendId: provider.backendId ?? null,
    apiKey: normalizeOptionalString(getConfigValueCaseInsensitive(rawProviderRecord, 'ApiKey')) ?? '',
    endPoint: provider.endPoint,
    networkTimeoutSeconds: provider.networkTimeoutSeconds,
    authMethod: provider.authMethod
  }
}

export async function listSetupModels(
  request: WorkspaceSetupModelListRequest,
  options?: {
    userConfigPath?: string
    settings?: AppSettings
    runBackend?: (args: string[], stdin?: string, timeoutMs?: number) => Promise<WorkspaceSetupModelListResult>
  }
): Promise<WorkspaceSetupModelListResult> {
  const args = ['model-catalog']
  let stdin: string | undefined
  if ('providerId' in request) args.push('--provider-id', request.providerId)
  else {
    const provider = normalizeProviderForModelList(request, options)
    if (!provider) return { kind: 'error' }
    args.push('--stdin')
    stdin = JSON.stringify(provider)
  }
  const result = options?.runBackend
    ? await options.runBackend(args, stdin, 30_000)
    : await runSetupBackend(resolveDesktopBinary(options?.settings ?? ({} as AppSettings)), args, stdin, 30_000)
  return normalizeSetupModelListResult(result)
}

export async function loginSetupProvider(
  request: WorkspaceSetupModelListRequest,
  options?: {
    userConfigPath?: string
    settings?: AppSettings
    runBackend?: (args: string[], stdin?: string, timeoutMs?: number) => Promise<WorkspaceSetupModelListResult>
  }
): Promise<WorkspaceSetupSignInResult> {
  const provider = normalizeProviderForModelList(request, options)
  if (!provider) return { kind: 'error', errorCode: 'provider_not_configured' }
  const args = ['auth', 'login', '--stdin']
  const stdin = JSON.stringify(provider)
  try {
    if (options?.runBackend) await options.runBackend(args, stdin, 15 * 60_000)
    else await runSetupBackend(resolveDesktopBinary(options?.settings ?? ({} as AppSettings)), args, stdin, 15 * 60_000, false)
    return { kind: 'success' }
  } catch (error) {
    const cancelled = error instanceof SetupBackendExitError && error.exitCode === 130
    return {
      kind: 'error',
      errorCode: cancelled ? 'provider_login_cancelled' : 'provider_login_failed',
      errorMessage: error instanceof Error ? error.message : 'Sign-in failed.'
    }
  }
}

class SetupBackendExitError extends Error {
  constructor(message: string, readonly exitCode: number | null) {
    super(message)
  }
}

function lastLine(text: string): string {
  return text.trim().split(/\r?\n/).filter((line) => line.trim()).pop()?.trim() ?? ''
}

export function runDesktopBackend(
  settings: AppSettings,
  args: string[],
  stdin: string | undefined,
  timeoutMs: number
): Promise<unknown> {
  return runSetupBackend(resolveDesktopBinary(settings), args, stdin, timeoutMs)
}

function runSetupBackend(
  binaryPath: string,
  args: string[],
  stdin: string | undefined,
  timeoutMs: number,
  parseJson = true
): Promise<unknown> {
  return new Promise((resolve, reject) => {
    const child = spawn(binaryPath, args, { windowsHide: true, stdio: ['pipe', 'pipe', 'pipe'] })
    let stdout = ''
    let stderr = ''
    const timer = setTimeout(() => child.kill(), timeoutMs)
    child.stdout.setEncoding('utf8')
    child.stderr.setEncoding('utf8')
    child.stdout.on('data', (chunk: string) => { stdout += chunk })
    child.stderr.on('data', (chunk: string) => { stderr += chunk })
    child.on('error', (error) => {
      clearTimeout(timer)
      reject(error)
    })
    child.on('close', (code) => {
      clearTimeout(timer)
      if (code !== 0) {
        const detail = stderr.trim() || (parseJson ? '' : lastLine(stdout))
        reject(new SetupBackendExitError(detail || `DotCraft backend exited with code ${code ?? 'unknown'}.`, code))
        return
      }
      if (!parseJson) {
        resolve(undefined)
        return
      }
      try {
        resolve(JSON.parse(stdout.trim()))
      } catch {
        reject(new Error(stderr.trim() || 'DotCraft backend returned invalid JSON.'))
      }
    })
    child.stdin.end(stdin)
  })
}

export function createUniqueSetupProviderId(
  preferredId: string,
  existingProviders: Array<{ id: string }>
): string {
  const normalizedBase = preferredId
    .trim()
    .toLowerCase()
    .replace(/[^a-z0-9_-]+/g, '-')
    .replace(/^-+|-+$/g, '')
  const base = normalizedBase || 'provider'
  const used = new Set(existingProviders.map((provider) => provider.id.trim().toLowerCase()))
  if (!used.has(base)) return base

  for (let index = 2; index < 1000; index++) {
    const candidate = `${base}-${index}`
    if (!used.has(candidate)) return candidate
  }
  return `${base}-${Date.now()}`
}

export function getWorkspaceStatus(
  workspacePath: string | null | undefined,
  options?: { userConfigPath?: string }
): WorkspaceStatusPayload {
  const userConfigPath = options?.userConfigPath ?? join(homedir(), '.craft', 'config.json')
  const userConfig = readJsonObject(userConfigPath)
  const userConfigStatus = getUserConfigStatusFromParsed(userConfig)
  const trimmed = workspacePath?.trim() ?? ''
  if (!trimmed) {
    return {
      status: 'no-workspace',
      workspacePath: '',
      ...userConfigStatus
    }
  }

  const configPath = join(trimmed, '.craft', 'config.json')
  const workspaceConfigExists = existsSync(configPath)
  const workspaceConfig = workspaceConfigExists ? readJsonObject(configPath) : null
  const workspaceProviders = workspaceConfig ? readExplicitProviders(workspaceConfig) : []
  const providers = mergeProviderSummaries(userConfigStatus.providers, workspaceProviders)
  const effectiveProviderId = resolveEffectiveProviderId(workspaceConfig, userConfig)
  const effectivePreference = resolveEffectiveModel(workspaceConfig, userConfig)
  const status: WorkspaceSetupState =
    (hasConfiguredProvider(effectiveProviderId, providers) ||
      maySupplyProvider(readModelService(userConfig), effectiveProviderId)) && Boolean(effectivePreference?.model)
      ? 'ready'
      : 'needs-setup'

  return {
    status,
    workspacePath: trimmed,
    ...userConfigStatus,
    providers
  }
}

export function shouldRouteWorkspaceThroughSetupBeforeAppServerStart(
  workspacePath: string | null | undefined,
  options?: { userConfigPath?: string; usingRemoteConnection?: boolean }
): boolean {
  if (options?.usingRemoteConnection) return false
  const statusOptions = options?.userConfigPath ? { userConfigPath: options.userConfigPath } : undefined
  return getWorkspaceStatus(workspacePath, statusOptions).status === 'needs-setup'
}

function appendProviderArgs(args: string[], request: WorkspaceSetupRequest): void {
  if (request.providerMode === 'skip') {
    args.push('--skip-provider')
    return
  }

  args.push('--provider-mode', request.providerMode)
  if (request.model.trim()) {
    args.push('--model', request.model.trim())
  }
  args.push('--preference-json', JSON.stringify(request.preference))

  if (request.providerMode === 'existing') {
    args.push('--provider-id', request.providerId?.trim() ?? '')
    return
  }

  const provider = request.provider
  if (!provider) {
    throw new Error('Provider draft is required.')
  }
  const backendId = provider.backendId?.trim()
  args.push(
    '--provider-id',
    provider.id.trim(),
    '--provider-display-name',
    provider.displayName.trim() || provider.id.trim(),
    '--provider-protocol',
    backendId ? provider.protocol.trim() : normalizeProviderProtocol(provider.protocol)
  )
  if (backendId) args.push('--provider-backend-id', backendId)
  if (provider.endPoint.trim()) {
    args.push('--endpoint', provider.endPoint.trim())
  }
  if (provider.apiKey.trim()) {
    args.push('--api-key', provider.apiKey.trim())
  }
  if (provider.networkTimeoutSeconds != null) {
    args.push('--provider-timeout-seconds', String(provider.networkTimeoutSeconds))
  }
  if (provider.authMethod && (backendId || provider.authMethod !== 'apiKey')) {
    args.push('--auth-method', provider.authMethod)
  }
}

export function runWorkspaceSetup(
  workspacePath: string,
  request: WorkspaceSetupRequest,
  settings: AppSettings
): Promise<void> {
  const args = ['setup']
  appendProviderArgs(args, request)
  if (request.providerMode !== 'skip') args.push('--set-user-default')
  return runSetupCommand(workspacePath, args, settings)
}

/** Creates `.craft/` for a folder that is ready through personal defaults; existing config is left alone. */
export async function initializeWorkspace(workspacePath: string, settings: AppSettings): Promise<void> {
  if (existsSync(join(workspacePath, '.craft', 'config.json'))) return
  await runSetupCommand(workspacePath, ['setup', '--skip-provider'], settings)
}

function runSetupCommand(workspacePath: string, args: string[], settings: AppSettings): Promise<void> {
  const binaryPath = resolveDesktopBinary(settings)
  return new Promise<void>((resolve, reject) => {
    execFile(
      binaryPath,
      args,
      {
        cwd: workspacePath,
        windowsHide: true
      },
      (error: Error | null, stdout: string, stderr: string) => {
        if (error) {
          reject(new Error(stderr?.trim() || stdout?.trim() || error.message))
          return
        }
        resolve()
      }
    )
  })
}
