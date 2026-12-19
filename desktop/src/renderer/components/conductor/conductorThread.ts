import { normalizeLocale, translate, type MessageKey } from '../../../shared/locales'
import {
  CONDUCTOR_KEY,
  conductorSpaceKey,
  isAllProjectsConductor,
  isConductorRecord,
  OWNED_CHANNEL_MCP_SERVER,
  type ConductorScope,
  type OwnedThreadRecord
} from '../../../shared/ownedThreads'
import { useOwnedThreadsStore } from '../../stores/ownedThreadsStore'
import { useSpaceStore, leaveSpace, openSpace } from '../../stores/spaceStore'
import { useThreadStore } from '../../stores/threadStore'
import { addToast } from '../../stores/toastStore'
import { useWorkspaceProjectsStore } from '../../stores/workspaceProjectsStore'
import type { ProjectAppearance } from '../../../shared/projectAppearance'
import type { WorkspaceProjectSummary } from '../../../shared/workspaceProjects'
import { projectIdentity } from '../sidebar/projectThreads'
import { openThread } from '../../utils/desktopNavigation'
import { requestConfirmDialog } from '../ui/ConfirmDialog'
import conductorInstructions from './prompts/conductor.md?raw'
import spaceKickoffPrompt from './prompts/spaceKickoff.md?raw'

const CONDUCTOR_INSTRUCTIONS = conductorInstructions.trimEnd()
const SPACE_KICKOFF_PROMPT = spaceKickoffPrompt.trimEnd()

export function conductorProjectId(project: WorkspaceProjectSummary): string {
  return project.projectId ?? projectIdentity(project)
}

export function findConductor(): OwnedThreadRecord | null {
  return useOwnedThreadsStore.getState().records.find(isAllProjectsConductor) ?? null
}

export function useConductor(): OwnedThreadRecord | null {
  return useOwnedThreadsStore((state) => state.records.find(isAllProjectsConductor) ?? null)
}

export function sortConductors(records: readonly OwnedThreadRecord[]): OwnedThreadRecord[] {
  return records.filter(isConductorRecord).sort((a, b) => {
    if (isAllProjectsConductor(a) !== isAllProjectsConductor(b)) return isAllProjectsConductor(a) ? -1 : 1
    return a.title.localeCompare(b.title)
  })
}

let sortedSource: readonly OwnedThreadRecord[] | null = null
let sortedResult: OwnedThreadRecord[] = []

function selectConductors(records: readonly OwnedThreadRecord[]): OwnedThreadRecord[] {
  if (records !== sortedSource) {
    sortedSource = records
    sortedResult = sortConductors(records)
  }
  return sortedResult
}

export function useConductors(): OwnedThreadRecord[] {
  return useOwnedThreadsStore((state) => selectConductors(state.records))
}

export function findConductorByThread(threadId: string | null | undefined): OwnedThreadRecord | null {
  if (!threadId) return null
  return useOwnedThreadsStore.getState().records.find((record) => isConductorRecord(record) && record.threadId === threadId) ?? null
}

export function useConductorByThread(threadId: string | null | undefined): OwnedThreadRecord | null {
  return useOwnedThreadsStore((state) => (
    threadId ? state.records.find((record) => isConductorRecord(record) && record.threadId === threadId) ?? null : null
  ))
}

export function isConductorThread(threadId: string | null | undefined): boolean {
  return findConductorByThread(threadId) !== null
}

export function useIsConductorThread(threadId: string | null | undefined): boolean {
  return useConductorByThread(threadId) !== null
}

export function useIsAllProjectsConductorThread(threadId: string | null | undefined): boolean {
  const record = useConductorByThread(threadId)
  return record !== null && isAllProjectsConductor(record)
}

function text(key: MessageKey, vars?: Record<string, string | number>): string {
  return translate(normalizeLocale(document.documentElement.lang), key, vars)
}

function replaceRecord(record: OwnedThreadRecord): void {
  const store = useOwnedThreadsStore.getState()
  store.setRecords([
    ...store.records.filter((candidate) => !(candidate.pluginId === record.pluginId && candidate.key === record.key)),
    record
  ])
}

function scopeInstructions(scope: ConductorScope): string {
  const names = new Map<string, string>()
  const { projects, chat } = useWorkspaceProjectsStore.getState()
  for (const project of projects) names.set(conductorProjectId(project), project.name)
  if (chat) names.set(conductorProjectId(chat), 'Chats')
  const lines = [
    '# Space',
    `You are the conductor of the space "${scope.name}", one stream of the person's work.`,
    ...(scope.projectIds.length > 0
      ? ['Its projects:', ...scope.projectIds.map((id) => `- ${names.get(id) ?? id} (project id: ${id})`)]
      : ['It has no projects yet.']),
    'Start chats only in its projects. When the work needs another project, ask the person to add it in Space settings.'
  ]
  const instructions = scope.instructions?.trim()
  if (instructions) lines.push('', '## Instructions for this space', instructions)
  return lines.join('\n')
}

function buildConductorRequest(key: string, scope?: ConductorScope) {
  return {
    pluginId: CONDUCTOR_KEY,
    key,
    space: CONDUCTOR_KEY,
    title: scope ? scope.name : text('conductor.name'),
    presentation: 'chat' as const,
    ...(scope ? { scope } : {}),
    config: {
      developerInstructions: scope ? `${CONDUCTOR_INSTRUCTIONS}\n\n${scopeInstructions(scope)}` : CONDUCTOR_INSTRUCTIONS,
      approvalPolicy: 'autoApprove' as const,
      codeModeExcludedNamespaces: [OWNED_CHANNEL_MCP_SERVER]
    }
  }
}

type EnsureOwnedFn = typeof window.api.threadTasks.ensureOwned

const inFlightEnsure = new WeakMap<EnsureOwnedFn, Map<string, Promise<OwnedThreadRecord>>>()
const verifiedEnsure = new WeakMap<EnsureOwnedFn, Map<string, string>>()

function perFn<T>(map: WeakMap<EnsureOwnedFn, Map<string, T>>, fn: EnsureOwnedFn): Map<string, T> {
  let entries = map.get(fn)
  if (!entries) {
    entries = new Map()
    map.set(fn, entries)
  }
  return entries
}

function verificationSignature(record: OwnedThreadRecord, title: string, configFingerprint: string): string {
  return JSON.stringify([record.threadId, record.workspacePath, title, configFingerprint])
}

function ensureRecord(key: string, scope?: ConductorScope): Promise<OwnedThreadRecord> {
  const ensureFn = window.api.threadTasks.ensureOwned
  const request = buildConductorRequest(key, scope)
  const configFingerprint = JSON.stringify(request.config)
  const existing = useOwnedThreadsStore.getState().records.find((record) => isConductorRecord(record) && record.key === key)
  const verified = perFn(verifiedEnsure, ensureFn)
  if (
    existing
    && existing.fingerprint === configFingerprint
    && verified.get(key) === verificationSignature(existing, request.title, configFingerprint)
  ) {
    return Promise.resolve(existing)
  }

  const inFlight = perFn(inFlightEnsure, ensureFn)
  const pending = inFlight.get(key)
  if (pending) return pending

  const work = ensureFn(request).then((record) => {
    replaceRecord(record)
    verified.set(key, verificationSignature(record, request.title, configFingerprint))
    return record
  }).finally(() => {
    if (inFlight.get(key) === work) inFlight.delete(key)
  })
  inFlight.set(key, work)
  return work
}

export function ensureConductorRecord(): Promise<OwnedThreadRecord> {
  return ensureRecord(CONDUCTOR_KEY)
}

export async function openConductor(isStillCurrent?: () => boolean, target?: OwnedThreadRecord): Promise<void> {
  const existing = target ?? findConductor()
  const verified = ensureRecord(existing?.key ?? CONDUCTOR_KEY, existing?.scope)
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

export async function createConductorSpace(name: string, appearance?: ProjectAppearance): Promise<OwnedThreadRecord | null> {
  try {
    const record = await ensureRecord(conductorSpaceKey(crypto.randomUUID().slice(0, 8)), { name, projectIds: [], ...(appearance ? { appearance } : {}) })
    openSpace(record)
    const locale = normalizeLocale(document.documentElement.lang)
    await window.api.appServer.sendRequest('turn/startOrEnqueue', {
      threadId: record.threadId,
      kickoff: true,
      input: [{ type: 'text', text: SPACE_KICKOFF_PROMPT.replaceAll('{locale}', locale) }]
    })
    return record
  } catch (error) {
    failed(error)
    return null
  }
}

export async function updateConductorSpace(record: OwnedThreadRecord, scope: ConductorScope): Promise<boolean> {
  try {
    await ensureRecord(record.key, scope)
    return true
  } catch (error) {
    failed(error)
    return false
  }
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

export async function toggleConductorPaused(record: OwnedThreadRecord, onResumed: () => void): Promise<void> {
  try {
    const updated = await window.api.threadTasks.setOwnedPaused(record.threadId, !record.paused)
    if (!updated) return
    replaceRecord(updated)
    if (record.paused && !updated.paused) onResumed()
  } catch (error) {
    failed(error)
  }
}

export async function confirmAndDeleteConductor(record: OwnedThreadRecord): Promise<boolean> {
  const space = !isAllProjectsConductor(record)
  const confirmed = await requestConfirmDialog({
    title: space ? text('conductor.space.deleteConfirmTitle', { name: record.title }) : text('conductor.deleteConfirmTitle'),
    message: space ? text('conductor.space.deleteConfirmMessage') : text('conductor.deleteConfirmMessage'),
    confirmLabel: text('conductor.deleteConfirmAction'),
    cancelLabel: text('common.cancel'),
    danger: true
  }).result
  if (!confirmed) return false
  try {
    const wasViewing = useThreadStore.getState().activeThreadId === record.threadId
    const inSpace = Boolean(useSpaceStore.getState().returnTo) || wasViewing
    if (!await window.api.threadTasks.deleteOwned(record.threadId)) return false
    perFn(verifiedEnsure, window.api.threadTasks.ensureOwned).delete(record.key)
    const store = useOwnedThreadsStore.getState()
    store.setRecords(store.records.filter((candidate) => candidate.threadId !== record.threadId))
    if (space && wasViewing) {
      await openConductor()
      return true
    }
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
