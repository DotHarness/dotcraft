import { normalizeLocale, translate, type MessageKey } from '../../../shared/locales'
import { CONDUCTOR_KEY, isConductorRecord, OWNED_CHANNEL_MCP_SERVER, type OwnedThreadRecord } from '../../../shared/ownedThreads'
import { useOwnedThreadsStore } from '../../stores/ownedThreadsStore'
import { useSpaceStore, leaveSpace } from '../../stores/spaceStore'
import { useThreadStore } from '../../stores/threadStore'
import { addToast } from '../../stores/toastStore'
import { openThread } from '../../utils/desktopNavigation'
import { requestConfirmDialog } from '../ui/ConfirmDialog'
import conductorInstructions from './prompts/conductor.md?raw'

const CONDUCTOR_INSTRUCTIONS = conductorInstructions.trimEnd()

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

type EnsureOwnedFn = typeof window.api.threadTasks.ensureOwned

const inFlightEnsure = new WeakMap<EnsureOwnedFn, Promise<OwnedThreadRecord>>()
const verifiedEnsure = new WeakMap<EnsureOwnedFn, string>()

function buildConductorRequest() {
  return {
    pluginId: CONDUCTOR_KEY,
    key: CONDUCTOR_KEY,
    space: CONDUCTOR_KEY,
    title: text('conductor.name'),
    presentation: 'chat' as const,
    config: {
      developerInstructions: CONDUCTOR_INSTRUCTIONS,
      approvalPolicy: 'autoApprove' as const,
      codeModeExcludedNamespaces: [OWNED_CHANNEL_MCP_SERVER]
    }
  }
}

function verificationSignature(record: OwnedThreadRecord, title: string, configFingerprint: string): string {
  return JSON.stringify([record.threadId, record.workspacePath, title, configFingerprint])
}

export function ensureConductorRecord(): Promise<OwnedThreadRecord> {
  const ensureFn = window.api.threadTasks.ensureOwned
  const request = buildConductorRequest()
  const configFingerprint = JSON.stringify(request.config)
  const existing = findConductor()
  if (
    existing
    && existing.fingerprint === configFingerprint
    && verifiedEnsure.get(ensureFn) === verificationSignature(existing, request.title, configFingerprint)
  ) {
    return Promise.resolve(existing)
  }

  const pending = inFlightEnsure.get(ensureFn)
  if (pending) return pending

  const work = ensureFn(request).then((record) => {
    replaceRecord(record)
    verifiedEnsure.set(ensureFn, verificationSignature(record, request.title, configFingerprint))
    return record
  }).finally(() => {
    if (inFlightEnsure.get(ensureFn) === work) inFlightEnsure.delete(ensureFn)
  })
  inFlightEnsure.set(ensureFn, work)
  return work
}

export async function openConductor(isStillCurrent?: () => boolean): Promise<void> {
  const existing = findConductor()
  const verified = ensureConductorRecord()
  if (existing) {
    await openThread(existing.threadId, existing.workspacePath)
    const record = await verified
    if (
      (record.threadId !== existing.threadId || record.workspacePath !== existing.workspacePath)
      && isStillCurrent?.() !== false
    ) {
      await openThread(record.threadId, record.workspacePath)
    }
    return
  }
  const record = await verified
  if (isStillCurrent?.() === false) return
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

export async function confirmAndDeleteConductor(): Promise<boolean> {
  const record = findConductor()
  if (!record) return false
  const confirmed = await requestConfirmDialog({
    title: text('conductor.deleteConfirmTitle'),
    message: text('conductor.deleteConfirmMessage'),
    confirmLabel: text('conductor.deleteConfirmAction'),
    cancelLabel: text('common.cancel'),
    danger: true
  }).result
  if (!confirmed) return false
  try {
    const wasViewing = useThreadStore.getState().activeThreadId === record.threadId
    const inSpace = Boolean(useSpaceStore.getState().returnTo) || wasViewing
    if (!await window.api.threadTasks.deleteOwned(record.threadId)) return false
    verifiedEnsure.delete(window.api.threadTasks.ensureOwned)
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
