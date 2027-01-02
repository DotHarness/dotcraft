import type { WebContents } from 'electron'
import { join } from 'path'

import type { VoiceRuntimeSnapshot, VoiceStreamEnd, VoiceTranscriptionInput } from '../../shared/voice'
import type { WindowIpcMain } from '../windowIpc'
import { AppServerVoiceTranscriber, isSameVoiceAccount, type ReadVoiceCloudAccess, type VoiceAccount, type VoiceCloudAccess } from './AppServerTranscription'
import { VoiceStreamSession } from './VoiceStreamSession'
import { VoiceModelManager } from './VoiceModelManager'
import { VoiceRuntimeError, VoiceRuntimeService } from './VoiceRuntimeService'
import { UtilityVoiceWorkerClient } from './VoiceWorkerClient'
import { resolveVoiceRoot } from './voicePaths'
import { voiceMicrophonePermissions } from './VoiceMicrophonePermissions'

export interface VoiceCloudScope {
  key: string
  localOnly?: boolean
}

interface RefreshVoiceOptions {
  invalidate?: boolean
}

export interface VoiceHost {
  webContents: WebContents
  captureCloudAccess(): ReadVoiceCloudAccess
  getCloudAccessScope?(): VoiceCloudScope | null
}

interface PendingCloudRefresh {
  key: string | null
  read: Promise<VoiceCloudAccess | null>
  readCloud: ReadVoiceCloudAccess
  allowDeferred: boolean
}

interface DeferredStream {
  sessionId: string
  read: Promise<VoiceCloudAccess | null>
}

interface VoiceOwner {
  host: VoiceHost
  controller: AbortController
  cloud: VoiceCloudAccess
  cloudKey: string | null
  cloudCache: Map<string, VoiceCloudAccess>
  cacheVersion: number
  lastAccount: VoiceAccount | null
  refreshGeneration: number
  refreshed: Promise<void>
  inFlightRefresh: PendingCloudRefresh | null
  deferredStream: DeferredStream | null
}

const NO_CLOUD: VoiceCloudAccess = { providers: [], account: null }
const MAX_CACHED_CLOUD_SCOPES = 16
let servicePromise: Promise<VoiceRuntimeService> | null = null
const owners = new Map<number, VoiceOwner>()

export function registerVoiceIpc(host: VoiceHost, ipc: WindowIpcMain): () => Promise<void> {
  const id = host.webContents.id
  const owner: VoiceOwner = {
    host,
    controller: new AbortController(),
    cloud: NO_CLOUD,
    cloudKey: null,
    cloudCache: new Map(),
    cacheVersion: 0,
    lastAccount: null,
    refreshGeneration: 0,
    refreshed: Promise.resolve(),
    inFlightRefresh: null,
    deferredStream: null
  }
  owners.set(id, owner)
  let released = false
  const release = async (): Promise<void> => {
    if (released) return
    released = true
    owner.controller.abort()
    owner.cloudCache.clear()
    owner.inFlightRefresh = null
    owner.deferredStream = null
    if (owners.get(id) === owner) owners.delete(id)
    const service = await servicePromise?.catch(() => null)
    await service?.discardOwnerSessions(id)
  }
  host.webContents.once('destroyed', () => { void release() })

  ipc.handle('voice:get-microphone-permission-status', () => voiceMicrophonePermissions.getStatus())
  ipc.handle('voice:request-microphone-permission', () => voiceMicrophonePermissions.request())
  ipc.handle('voice:open-microphone-settings', () => voiceMicrophonePermissions.openSettings())
  ipc.handle('voice:get-snapshot', () => withService(owner, async (service) => {
    const scope = owner.host.getCloudAccessScope?.() ?? null
    if (scope && owner.cloudKey === scope.key) return snapshotFor(service, owner)
    if (scope && owner.inFlightRefresh?.key === scope.key) {
      await waitForLatestRefresh(owner)
    } else {
      await refreshOwner(owner)
    }
    return snapshotFor(service, owner)
  }))
  ipc.handle('voice:install-model', () => withService(owner, (service) => service.installModel()))
  ipc.handle('voice:cancel-model-install', () => withService(owner, (service) => service.cancelModelInstall()))
  ipc.handle('voice:remove-model', () => withService(owner, (service) => service.removeModel()))
  ipc.handle('voice:repair-model', () => withService(owner, (service) => service.repairModel()))
  ipc.handle('voice:begin-stream', (_event, threadId: string, sampleRate: number) => {
    return withService(owner, async (service) => {
      const scope = owner.host.getCloudAccessScope?.() ?? null
      if (scope && !scope.localOnly && owner.cloudKey === scope.key && owner.cloud.account) {
        const account = owner.cloud.account
        return service.beginStream(threadId, sampleRate, { ownerId: id, signal: owner.controller.signal },
          (onStop, onTranscript) => new VoiceStreamSession(account, sampleRate, onStop, onTranscript))
      }
      if (scope && !scope.localOnly && owner.cloud.account && owner.inFlightRefresh?.allowDeferred && owner.inFlightRefresh.key === scope.key) {
        const { read: pending, readCloud } = owner.inFlightRefresh
        const accountPromise = resolveDeferredAccount(pending)
        const retryAccount = () => resolveDeferredAccount(Promise.resolve().then(() => readCloud()).catch(() => null))
        const sessionId = service.beginStream(threadId, sampleRate, { ownerId: id, signal: owner.controller.signal },
          (onStop, onTranscript) => new VoiceStreamSession(accountPromise, sampleRate, onStop, onTranscript, retryAccount))
        if (sessionId) owner.deferredStream = { sessionId, read: pending }
        return sessionId
      }
      if (scope && owner.cloudKey !== scope.key && owner.inFlightRefresh?.key !== scope.key) {
        void refreshOwner(owner)
      }
      await waitForLatestRefresh(owner)
      const { account } = owner.cloud
      if (!account) throw new VoiceRuntimeError('auth-required')
      return service.beginStream(threadId, sampleRate, { ownerId: id, signal: owner.controller.signal },
        (onStop, onTranscript) => new VoiceStreamSession(account, sampleRate, onStop, onTranscript))
    })
  })
  ipc.on('voice:append-stream', (_event, sessionId: string, frame: ArrayBuffer) => {
    void servicePromise?.then((service) => service.appendStream(sessionId, frame, id))
  })
  ipc.handle('voice:finish-stream', (_event, input: VoiceStreamEnd) => withService(owner, (service) => {
    service.finishStream(input, id)
  }))
  ipc.handle('voice:submit-transcription', (_event, input: VoiceTranscriptionInput) => {
    const cloud = input.localOnly ? undefined : new AppServerVoiceTranscriber(host.captureCloudAccess())
    return withService(owner, (service) => service.submitTranscription(input, {
      ownerId: id,
      signal: owner.controller.signal,
      cloud
    }))
  })
  ipc.handle('voice:retry-transcription', (_event, sessionId: string) => withService(owner, (service) => (
    service.retryTranscription(validateSessionId(sessionId), id)
  )))
  ipc.handle('voice:discard-session', (_event, sessionId: string) => withService(owner, (service) => (
    service.discardSession(validateSessionId(sessionId), id)
  )))
  return release
}

export function refreshVoiceAvailability(ownerId?: number, options?: RefreshVoiceOptions): void {
  if (!servicePromise) return
  for (const [id, owner] of owners) {
    if (ownerId === undefined || id === ownerId) void refreshOwner(owner, options)
  }
}

export async function shutdownVoiceService(): Promise<void> {
  for (const owner of owners.values()) owner.controller.abort()
  owners.clear()
  const service = await servicePromise?.catch(() => null)
  if (service) await service.shutdown()
  servicePromise = null
}

async function getService(): Promise<VoiceRuntimeService> {
  if (servicePromise) return servicePromise
  const voiceRoot = resolveVoiceRoot()
  const modelManager = new VoiceModelManager({ voiceRoot })
  const service = new VoiceRuntimeService({
    voiceRoot,
    modelManager,
    localTranscriber: new UtilityVoiceWorkerClient({
      modulePath: join(__dirname, 'voiceWorker.js'),
      modelPath: modelManager.modelPath
    })
  })
  service.onSnapshot(() => {
    for (const owner of owners.values()) send(owner, 'voice:snapshot', snapshotFor(service, owner))
  })
  service.onSessionEvent((event, ownerId) => {
    const owner = ownerId === undefined ? undefined : owners.get(ownerId)
    if (owner) send(owner, 'voice:session-event', event)
  })
  servicePromise = service.initialize().then(() => service)
  return servicePromise
}

function refreshOwner(owner: VoiceOwner, options: RefreshVoiceOptions = {}): Promise<void> {
  if (owner.controller.signal.aborted) return Promise.resolve()
  const scope = owner.host.getCloudAccessScope?.() ?? null
  const key = scope?.key ?? null
  const readCloud = owner.host.captureCloudAccess()
  if (options.invalidate) {
    owner.cacheVersion += 1
    owner.cloudCache.clear()
    owner.cloudKey = null
  }
  if (key) {
    const cached = owner.cloudCache.get(key)
    if (cached && owner.cloudKey !== key) {
      setCachedCloudAccess(owner.cloudCache, key, cached)
      const changed = owner.lastAccount && !isSameVoiceAccount(owner.lastAccount, cached.account)
      owner.cloud = cached
      owner.cloudKey = key
      owner.lastAccount = cached.account
      void servicePromise?.then(async (service) => {
        if (owner.controller.signal.aborted) return
        if (changed) await service.discardOwnerSessions(owner.host.webContents.id, 'streams')
        send(owner, 'voice:snapshot', snapshotFor(service, owner))
      }).catch(() => {})
    }
  }
  const cacheVersion = owner.cacheVersion
  const read = Promise.resolve().then(() => readCloud()).catch(() => null)
  const pending: PendingCloudRefresh = { key, read, readCloud, allowDeferred: !options.invalidate }
  owner.inFlightRefresh = pending
  owner.refreshed = readOwnerAccount(owner, pending, cacheVersion)
  return owner.refreshed
}

async function readOwnerAccount(
  owner: VoiceOwner,
  pending: PendingCloudRefresh,
  cacheVersion: number
): Promise<void> {
  const generation = ++owner.refreshGeneration
  const id = owner.host.webContents.id
  const [service, cloud] = await Promise.all([
    servicePromise?.catch(() => null) ?? Promise.resolve(null),
    pending.read
  ])
  if (owner.inFlightRefresh === pending) owner.inFlightRefresh = null
  const deferredSessionId = owner.deferredStream?.read === pending.read
    ? owner.deferredStream.sessionId
    : undefined
  if (deferredSessionId) owner.deferredStream = null
  if (!service || owner.controller.signal.aborted) return
  if (cloud && pending.key && cacheVersion === owner.cacheVersion) {
    setCachedCloudAccess(owner.cloudCache, pending.key, cloud)
  }
  if (generation !== owner.refreshGeneration) return
  owner.cloud = cloud ?? NO_CLOUD
  owner.cloudKey = cloud ? pending.key : null
  if (cloud) {
    const changed = owner.lastAccount && !isSameVoiceAccount(owner.lastAccount, cloud.account)
    owner.lastAccount = cloud.account
    if (changed) {
      await (cloud.account && deferredSessionId
        ? service.discardOwnerSessions(id, 'streams', deferredSessionId)
        : service.discardOwnerSessions(id, 'streams'))
    }
  }
  send(owner, 'voice:snapshot', snapshotFor(service, owner))
}

async function waitForLatestRefresh(owner: VoiceOwner): Promise<void> {
  while (!owner.controller.signal.aborted) {
    const pending = owner.refreshed
    await pending
    if (owner.refreshed === pending) return
  }
}

async function resolveDeferredAccount(pending: Promise<VoiceCloudAccess | null>): Promise<VoiceAccount> {
  const cloud = await pending
  if (!cloud) throw new VoiceRuntimeError('network-error')
  if (!cloud.account) throw new VoiceRuntimeError('auth-required')
  return cloud.account
}

function setCachedCloudAccess(
  cache: Map<string, VoiceCloudAccess>,
  key: string,
  cloud: VoiceCloudAccess
): void {
  cache.delete(key)
  cache.set(key, cloud)
  if (cache.size <= MAX_CACHED_CLOUD_SCOPES) return
  const oldest = cache.keys().next().value
  if (oldest !== undefined) cache.delete(oldest)
}

function snapshotFor(service: VoiceRuntimeService, owner: VoiceOwner): VoiceRuntimeSnapshot {
  const { providers, account } = owner.cloud
  return {
    ...service.getSnapshot(owner.host.webContents.id),
    cloud: { providers, selectedId: account?.providerId ?? null }
  }
}

async function withService<T>(owner: VoiceOwner, operation: (service: VoiceRuntimeService) => T | Promise<T>): Promise<T> {
  try {
    owner.controller.signal.throwIfAborted()
    const service = await getService()
    owner.controller.signal.throwIfAborted()
    return await operation(service)
  } catch (error) {
    if (error instanceof VoiceRuntimeError) throw new Error(error.code)
    throw error
  }
}

function validateSessionId(value: unknown): string {
  if (typeof value !== 'string' || !/^[0-9a-f-]{36}$/i.test(value)) throw new VoiceRuntimeError('invalid-audio')
  return value
}

function send(owner: VoiceOwner, channel: string, payload: unknown): void {
  if (!owner.controller.signal.aborted && !owner.host.webContents.isDestroyed()) owner.host.webContents.send(channel, payload)
}
