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

export interface VoiceHost {
  webContents: WebContents
  captureCloudAccess(): ReadVoiceCloudAccess
}

interface VoiceOwner {
  host: VoiceHost
  controller: AbortController
  cloud: VoiceCloudAccess
  lastAccount: VoiceAccount | null
  refreshGeneration: number
  refreshed: Promise<void>
}

const NO_CLOUD: VoiceCloudAccess = { providers: [], account: null }
let servicePromise: Promise<VoiceRuntimeService> | null = null
const owners = new Map<number, VoiceOwner>()

export function registerVoiceIpc(host: VoiceHost, ipc: WindowIpcMain): () => Promise<void> {
  const id = host.webContents.id
  const owner: VoiceOwner = { host, controller: new AbortController(), cloud: NO_CLOUD, lastAccount: null, refreshGeneration: 0, refreshed: Promise.resolve() }
  owners.set(id, owner)
  let released = false
  const release = async (): Promise<void> => {
    if (released) return
    released = true
    owner.controller.abort()
    if (owners.get(id) === owner) owners.delete(id)
    const service = await servicePromise?.catch(() => null)
    await service?.discardOwnerSessions(id)
  }
  host.webContents.once('destroyed', () => { void release() })

  ipc.handle('voice:get-microphone-permission-status', () => voiceMicrophonePermissions.getStatus())
  ipc.handle('voice:request-microphone-permission', () => voiceMicrophonePermissions.request())
  ipc.handle('voice:open-microphone-settings', () => voiceMicrophonePermissions.openSettings())
  ipc.handle('voice:get-snapshot', () => withService(owner, async (service) => {
    await refreshOwner(owner)
    return snapshotFor(service, owner)
  }))
  ipc.handle('voice:install-model', () => withService(owner, (service) => service.installModel()))
  ipc.handle('voice:cancel-model-install', () => withService(owner, (service) => service.cancelModelInstall()))
  ipc.handle('voice:remove-model', () => withService(owner, (service) => service.removeModel()))
  ipc.handle('voice:repair-model', () => withService(owner, (service) => service.repairModel()))
  ipc.handle('voice:begin-stream', (_event, threadId: string, sampleRate: number) => {
    return withService(owner, async (service) => {
      await owner.refreshed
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

export function refreshVoiceAvailability(ownerId?: number): void {
  if (!servicePromise) return
  for (const [id, owner] of owners) {
    if (ownerId === undefined || id === ownerId) void refreshOwner(owner)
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

function refreshOwner(owner: VoiceOwner): Promise<void> {
  owner.refreshed = readOwnerAccount(owner)
  return owner.refreshed
}

async function readOwnerAccount(owner: VoiceOwner): Promise<void> {
  const generation = ++owner.refreshGeneration
  const id = owner.host.webContents.id
  const service = await servicePromise?.catch(() => null)
  if (!service || owner.controller.signal.aborted) return
  const cloud = await owner.host.captureCloudAccess()().catch(() => null)
  if (generation !== owner.refreshGeneration || owner.controller.signal.aborted) return
  owner.cloud = cloud ?? NO_CLOUD
  if (cloud) {
    const changed = owner.lastAccount && !isSameVoiceAccount(owner.lastAccount, cloud.account)
    owner.lastAccount = cloud.account
    if (changed) await service.discardOwnerSessions(id, 'streams')
  }
  send(owner, 'voice:snapshot', snapshotFor(service, owner))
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
