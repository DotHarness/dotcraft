import { normalizeLocale, translate, type MessageKey } from '../../../shared/locales'
import { OWNED_CHANNEL_MCP_SERVER, type OwnedThreadRecord } from '../../../shared/ownedThreads'
import { useOwnedThreadsStore } from '../../stores/ownedThreadsStore'
import { useSpaceStore, leaveSpace } from '../../stores/spaceStore'
import { useThreadStore } from '../../stores/threadStore'
import { addToast } from '../../stores/toastStore'
import { openThread } from '../../utils/desktopNavigation'
import { requestConfirmDialog } from '../ui/ConfirmDialog'
import conductorInstructions from './prompts/conductor.md?raw'

// The record keeps the identity the conductor had as a plugin, so the existing thread is reused.
const CONDUCTOR_OWNER = 'conductor'
export const CONDUCTOR_KEY = 'conductor'

const CONDUCTOR_INSTRUCTIONS = conductorInstructions.trimEnd()

export function isConductorRecord(record: OwnedThreadRecord): boolean {
  return record.pluginId === CONDUCTOR_OWNER && record.key === CONDUCTOR_KEY
}

export function findConductor(): OwnedThreadRecord | null {
  return useOwnedThreadsStore.getState().records.find(isConductorRecord) ?? null
}

export function useConductor(): OwnedThreadRecord | null {
  return useOwnedThreadsStore((state) => state.records.find(isConductorRecord) ?? null)
}

export function isConductorThread(threadId: string | null | undefined): boolean {
  return Boolean(threadId) && useOwnedThreadsStore.getState().records.some((record) => isConductorRecord(record) && record.threadId === threadId)
}

export function useIsConductorThread(threadId: string | null | undefined): boolean {
  return useOwnedThreadsStore((state) => Boolean(threadId) && state.records.some((record) => isConductorRecord(record) && record.threadId === threadId))
}

function text(key: MessageKey, vars?: Record<string, string | number>): string {
  return translate(normalizeLocale(document.documentElement.lang), key, vars)
}

function replaceRecord(record: OwnedThreadRecord): void {
  const store = useOwnedThreadsStore.getState()
  store.setRecords([...store.records.filter((candidate) => !isConductorRecord(candidate)), record])
}

export async function openConductor(): Promise<void> {
  const record = await window.api.threadTasks.ensureOwned({
    pluginId: CONDUCTOR_OWNER,
    key: CONDUCTOR_KEY,
    space: CONDUCTOR_KEY,
    title: text('conductor.name'),
    presentation: 'chat',
    config: {
      developerInstructions: CONDUCTOR_INSTRUCTIONS,
      approvalPolicy: 'autoApprove',
      codeModeExcludedNamespaces: [OWNED_CHANNEL_MCP_SERVER]
    }
  })
  replaceRecord(record)
  await openThread(record.threadId, record.workspacePath)
}

export async function recordConductorCheckIn(fingerprint: string): Promise<void> {
  const record = findConductor()
  if (!record) return
  const updated = await window.api.threadTasks.recordOwnedCheckIn(record.threadId, fingerprint)
  if (updated) replaceRecord(updated)
}

function failed(error: unknown): void {
  addToast(text('conductor.actionFailed', { error: error instanceof Error ? error.message : String(error) }), 'error')
}

export async function toggleConductorPaused(onResumed: () => void): Promise<void> {
  const record = findConductor()
  if (!record) return
  try {
    const updated = await window.api.threadTasks.setOwnedPaused(record.threadId, !record.paused)
    if (!updated) return
    replaceRecord(updated)
    if (record.paused && !updated.paused) onResumed()
  } catch (error) {
    failed(error)
  }
}

export async function confirmAndArchiveConductor(): Promise<boolean> {
  const record = findConductor()
  if (!record) return false
  const confirmed = await requestConfirmDialog({
    title: text('conductor.archiveConfirmTitle'),
    message: text('conductor.archiveConfirmMessage'),
    confirmLabel: text('conductor.archiveConfirmAction'),
    cancelLabel: text('common.cancel'),
    danger: true
  }).result
  if (!confirmed) return false
  try {
    const wasViewing = useThreadStore.getState().activeThreadId === record.threadId
    const inSpace = Boolean(useSpaceStore.getState().returnTo) || wasViewing
    if (!await window.api.threadTasks.archiveOwned(record.threadId)) return false
    const store = useOwnedThreadsStore.getState()
    store.setRecords(store.records.filter((candidate) => candidate.threadId !== record.threadId))
    if (wasViewing) {
      useThreadStore.getState().setActiveThreadId(null)
      useThreadStore.getState().setActiveThread(null)
    }
    if (inSpace) await leaveSpace()
    return true
  } catch (error) {
    failed(error)
    return false
  }
}
