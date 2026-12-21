import type { AppServerConnectionSource } from '../../shared/appServerBoundary'
import { useConnectionStore } from '../stores/connectionStore'
import type {
  DesktopPluginSettingsMutation,
  DesktopPluginSettingsScope,
  DesktopPluginSettingsSnapshot
} from '@dotcraft/plugin'

export type PluginSettingsSnapshot = DesktopPluginSettingsSnapshot<Record<string, unknown>> & {
  configuredSecrets?: readonly string[]
}

export interface LocalPluginSettings extends AppServerConnectionSource {
  id: string
}

type SettingsTarget = string | LocalPluginSettings
type SettingsListener = (settings: PluginSettingsSnapshot) => void

interface PluginSettingsEntry {
  readonly listeners: Set<SettingsListener>
  delivered: string | null
  issued: number
}

const PLUGIN_CONFIG_REGION = 'plugins.config'

const entries = new Map<SettingsTarget, PluginSettingsEntry>()
let stopWatching: (() => void) | null = null

function requestSettings(
  target: SettingsTarget,
  method: 'plugin/config/get' | 'plugin/config/mutate',
  values: Record<string, unknown> = {}
): Promise<PluginSettingsSnapshot> {
  const params = { id: typeof target === 'string' ? target : target.id, ...values }
  const requests = window.api.appServer
  if (typeof target !== 'string') {
    return requests.sendConnectionRequest(target.connectionKey, method, params, undefined, {
      connectionId: target.connectionId
    }) as unknown as Promise<PluginSettingsSnapshot>
  }
  const { connectionId } = useConnectionStore.getState()
  return (connectionId
    ? requests.sendRequestRaw(method, params, undefined, { connectionId })
    : requests.sendRequestRaw(method, params)) as Promise<PluginSettingsSnapshot>
}

export function readDesktopPluginSettings(target: SettingsTarget): Promise<PluginSettingsSnapshot> {
  return requestSettings(target, 'plugin/config/get')
}

export async function mutateDesktopPluginSettings(
  target: SettingsTarget,
  scope: DesktopPluginSettingsScope,
  operations: readonly DesktopPluginSettingsMutation[]
): Promise<PluginSettingsSnapshot> {
  const connectionEpoch = useConnectionStore.getState().connectionEpoch
  const connectionId = typeof target === 'string' ? undefined : target.connectionId
  const snapshot = await requestSettings(target, 'plugin/config/mutate', { scope, operations })
  const entry = entries.get(target)
  if (entry && (typeof target === 'string'
    ? useConnectionStore.getState().connectionEpoch === connectionEpoch
    : connectionId === target.connectionId)) {
    entry.issued += 1
    publish(entry, snapshot)
  }
  return snapshot
}

export function onDesktopPluginSettingsChange(
  target: SettingsTarget,
  listener: SettingsListener
): () => void {
  const entry = entries.get(target) ?? createEntry(target)
  entry.listeners.add(listener)
  startWatching()
  return () => {
    if (!entry.listeners.delete(listener) || entry.listeners.size > 0) return
    entries.delete(target)
    if (entries.size > 0) return
    stopWatching?.()
    stopWatching = null
  }
}

function createEntry(target: SettingsTarget): PluginSettingsEntry {
  const entry: PluginSettingsEntry = { listeners: new Set(), delivered: null, issued: 0 }
  entries.set(target, entry)
  void readDesktopPluginSettings(target).then((snapshot) => {
    if (entries.get(target) === entry && entry.issued === 0) {
      entry.delivered = JSON.stringify(snapshot)
    }
  }, () => {})
  return entry
}

function startWatching(): void {
  if (stopWatching) return
  const stopNotifications = window.api.appServer.onNotificationRaw((notification) => {
    if (notification.method !== 'config/changed') return
    const regions = (notification.params as { regions?: unknown } | null | undefined)?.regions
    if (!Array.isArray(regions) || !regions.includes(PLUGIN_CONFIG_REGION)) return
    for (const [target, entry] of entries) {
      if (typeof target !== 'string' && (target.connectionKey !== notification.connectionKey
        || target.connectionId !== notification.connectionId)) continue
      refresh(target, entry)
    }
  })
  const stopConnection = useConnectionStore.subscribe((next, previous) => {
    if (next.connectionEpoch === previous.connectionEpoch) return
    for (const [target, entry] of entries) {
      if (typeof target !== 'string') continue
      if (next.status === 'connected') refresh(target, entry)
      else entry.issued += 1
    }
  })
  stopWatching = () => {
    stopNotifications()
    stopConnection()
  }
}

export function rebindLocalPluginSettings(target: LocalPluginSettings, connection: AppServerConnectionSource): void {
  if (target.connectionId === connection.connectionId && target.connectionKey === connection.connectionKey) return
  Object.assign(target, connection)
  const entry = entries.get(target)
  if (entry) refresh(target, entry)
}

function refresh(target: SettingsTarget, entry: PluginSettingsEntry): void {
  const issued = (entry.issued += 1)
  void readDesktopPluginSettings(target).then((snapshot) => {
    if (entries.get(target) !== entry || entry.issued !== issued) return
    publish(entry, snapshot)
  }, (readError) => console.error('Desktop extension settings re-read failed:', readError))
}

function publish(entry: PluginSettingsEntry, snapshot: PluginSettingsSnapshot): void {
  const serialized = JSON.stringify(snapshot)
  if (serialized === entry.delivered) return
  entry.delivered = serialized
  for (const listener of [...entry.listeners]) {
    try {
      listener(snapshot)
    } catch (error) {
      console.error('Desktop extension settings listener failed:', error)
    }
  }
}
