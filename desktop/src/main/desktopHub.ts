import {
  HubClient,
  HubClientError,
  type HubAppServerResponse,
  type HubCreateSatelliteInviteOptions,
  type HubCodexRemoteStatus,
  type HubCodexRemotePairing,
  type HubCodexRemoteClient,
  type HubEnsureAppServerOptions,
  type HubEvent,
  type HubManagedServiceResponse,
  type HubMobilePairing,
  type HubMobileState,
  type HubProcess,
  type HubProject,
  type HubRuntimeToolsRequest,
  type HubSatellite,
  type HubSatelliteInvite,
  type HubStatusResponse
} from '@dotcraft/sdk/hub'
import { resolveBinaryLocation } from './AppServerManager'
import type { AppSettings, BinarySource } from './settings'
import type { DesktopLifecycle } from './desktopLifecycle'
import { DesktopHubError } from './desktopHubErrors'
import { createLocalImportApi } from './localImportIpc'
export { DesktopHubError, desktopHubConnectionFailure, formatDesktopHubError } from './desktopHubErrors'

export type { HubAppServerResponse, HubCreateSatelliteInviteOptions, HubEvent, HubManagedServiceResponse, HubProject, HubRuntimeToolsRequest, HubSatellite, HubSatelliteInvite, HubStatusResponse } from '@dotcraft/sdk/hub'

export interface DesktopHubPolicyOptions {
  preferDevBuild?: boolean
  requireDevBuild?: boolean
  lifecycle?: DesktopLifecycle
}

/** Keeps the bearer in the main process rather than exposing it to the renderer. */
export interface SatelliteBridgeTarget {
  url: string
  headers: Record<string, string>
}

export class DesktopHubClient {
  readonly imports = createLocalImportApi(signal => this.run(() => this.inner.ensureHub(signal)))

  constructor(
    private readonly inner: HubClient,
    private readonly configurationError?: DesktopHubError
  ) {}

  ensureAppServer(workspacePath: string, options: HubEnsureAppServerOptions = {}): Promise<HubAppServerResponse> {
    return this.run(() => this.inner.ensureAppServer(workspacePath, options))
  }

  restartAppServer(workspacePath: string, runtimeTools?: HubRuntimeToolsRequest): Promise<HubAppServerResponse> {
    return this.run(() => this.inner.restartAppServer(workspacePath, runtimeTools))
  }

  stopAppServer(workspacePath: string): Promise<HubAppServerResponse> {
    return this.run(() => this.inner.stopAppServer(workspacePath))
  }

  listAppServers(): Promise<HubAppServerResponse[]> {
    return this.run(() => this.inner.listAppServers())
  }

  listProcesses(signal?: AbortSignal): Promise<HubProcess[]> {
    return this.run(() => this.inner.listProcesses(signal))
  }

  ensureManagedService(serviceId: string, executable?: string): Promise<HubManagedServiceResponse> {
    return this.run(() => this.inner.ensureManagedService(serviceId, { executable }))
  }

  restartManagedService(serviceId: string, executable?: string): Promise<HubManagedServiceResponse> {
    return this.run(() => this.inner.restartManagedService(serviceId, executable))
  }

  stopManagedService(serviceId: string): Promise<HubManagedServiceResponse> {
    return this.run(() => this.inner.stopManagedService(serviceId))
  }

  listProjects(): Promise<HubProject[]> {
    return this.run(() => this.inner.listProjects())
  }

  openProject(path: string): Promise<HubProject> {
    return this.run(() => this.inner.openProject(path))
  }

  removeProject(path: string): Promise<void> {
    return this.run(() => this.inner.removeProject(path))
  }

  getStatus(): Promise<HubStatusResponse> {
    return this.run(() => this.inner.getStatus())
  }

  getLiveHubIdentity(): Promise<Pick<HubStatusResponse, 'pid' | 'hubVersion' | 'binaryPath' | 'startedAt'> | null> {
    return this.run(async () => {
      const hub = await this.inner.tryGetLiveHub()
      return hub ? { pid: hub.pid, hubVersion: hub.version ?? '', binaryPath: hub.binaryPath, startedAt: hub.startedAt ?? '' } : null
    })
  }

  listSatellites(): Promise<HubSatellite[]> {
    return this.run(() => this.inner.listSatellites())
  }

  createSatelliteInvite(options: HubCreateSatelliteInviteOptions = {}): Promise<HubSatelliteInvite> {
    return this.run(() => this.inner.createSatelliteInvite(options))
  }

  revokeSatellite(peerId: string): Promise<void> {
    return this.run(() => this.inner.revokeSatellite(peerId))
  }

  getCodexRemote(): Promise<HubCodexRemoteStatus> {
    return this.run(() => this.inner.getCodexRemote())
  }

  enableCodexRemote(): Promise<HubCodexRemoteStatus> {
    return this.run(() => this.inner.enableCodexRemote())
  }

  disableCodexRemote(): Promise<HubCodexRemoteStatus> {
    return this.run(() => this.inner.disableCodexRemote())
  }

  createCodexRemotePairing(): Promise<HubCodexRemotePairing> {
    return this.run(() => this.inner.createCodexRemotePairing())
  }

  listCodexRemoteClients(): Promise<HubCodexRemoteClient[]> {
    return this.run(() => this.inner.listCodexRemoteClients())
  }

  revokeCodexRemoteClient(clientId: string): Promise<void> {
    return this.run(() => this.inner.revokeCodexRemoteClient(clientId))
  }

  getMobile(): Promise<HubMobileState> {
    return this.run(() => this.inner.getMobile())
  }

  enableMobile(): Promise<HubMobileState> {
    return this.run(() => this.inner.enableMobile())
  }

  disableMobile(): Promise<HubMobileState> {
    return this.run(() => this.inner.disableMobile())
  }

  createMobilePairing(): Promise<HubMobilePairing> {
    return this.run(() => this.inner.createMobilePairing())
  }

  allowMobilePairing(pairingId: string): Promise<void> {
    return this.run(() => this.inner.allowMobilePairing(pairingId))
  }

  denyMobilePairing(pairingId: string): Promise<void> {
    return this.run(() => this.inner.denyMobilePairing(pairingId))
  }

  revokeMobileDevice(deviceId: string): Promise<void> {
    return this.run(() => this.inner.revokeMobileDevice(deviceId))
  }

  setMobileRelay(url: string, token: string): Promise<HubMobileState> {
    return this.run(() => this.inner.setMobileRelay(url, token))
  }

  clearMobileRelay(): Promise<HubMobileState> {
    return this.run(() => this.inner.clearMobileRelay())
  }

  subscribeEvents(onEvent: (event: HubEvent) => void, signal: AbortSignal, onConnected?: () => void): Promise<void> {
    return this.run(() => this.inner.subscribeEvents(onEvent, signal, onConnected))
  }

  async resolveScreenBridge(peerId: string, sessionId: string): Promise<SatelliteBridgeTarget> {
    return this.run(async () => {
      const hub = await this.inner.tryGetLiveHub()
      if (!hub) throw new DesktopHubError('hubUnavailable', 'DotCraft Hub is not running.')
      const url = new URL(`/v1/satellites/${encodeURIComponent(peerId)}/bridge`, hub.apiBaseUrl)
      url.protocol = url.protocol === 'https:' ? 'wss:' : 'ws:'
      url.searchParams.set('session', sessionId)
      url.searchParams.set('kind', 'screen')
      return { url: url.toString(), headers: { Authorization: `Bearer ${hub.token}` } }
    })
  }

  shutdownHub(): Promise<void> {
    return this.run(() => this.inner.shutdownHub())
  }

  private async run<T>(operation: () => Promise<T>): Promise<T> {
    if (this.configurationError) throw this.configurationError
    try {
      return await operation()
    } catch (error) {
      if (error instanceof HubClientError) {
        throw new DesktopHubError(error.code, error.message, error.details, { cause: error })
      }
      throw error
    }
  }
}

export function resolveDesktopBinarySource(settings: AppSettings): BinarySource {
  const source = settings.binarySource
  if (source === 'bundled' || source === 'path' || source === 'custom') return source
  return 'bundled'
}

export function createDesktopHubClient(
  settings: AppSettings,
  policy: DesktopHubPolicyOptions = {}
): DesktopHubClient {
  const binarySource = resolveDesktopBinarySource(settings)
  const resolved = resolveBinaryLocation({
    binarySource,
    binaryPath: settings.appServerBinaryPath,
    preferDevBuild: policy.preferDevBuild,
    requireDevBuild: policy.requireDevBuild
  })
  const configurationError = resolved.path
    ? undefined
    : new DesktopHubError('binary-not-found', missingBinaryMessage(binarySource, settings.appServerBinaryPath, policy))
  return new DesktopHubClient(new HubClient({
    executable: resolved.path ?? undefined,
    expectedExecutable: resolved.path ?? undefined,
    binaryMatchPolicy: 'restartIfMismatch',
    signal: policy.lifecycle?.signal
  }), configurationError)
}

function missingBinaryMessage(source: BinarySource, configuredPath: string | undefined, policy: DesktopHubPolicyOptions): string {
  if (source === 'custom') {
    return configuredPath?.trim()
      ? `Configured DotCraft binary not found: ${configuredPath.trim()}`
      : 'Custom DotCraft binary path is empty. Please choose a binary or switch to another source.'
  }
  if (source === 'path') {
    return 'DotCraft binary not found on PATH. Install dotcraft or switch to the bundled binary in Settings.'
  }
  if (policy.preferDevBuild && policy.requireDevBuild) {
    return 'Local DotCraft build not found. Run the repository build command before starting Desktop development.'
  }
  return 'DotCraft binary not found. Hub could not be started.'
}
