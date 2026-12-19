import { readAppServerErrorFields } from '../../shared/appServerError'
import type { ClientRequestMethods, ThreadSummary } from '@dotcraft/sdk/contracts'
import type { AppServerConnectionSource, AppServerResponseOptions } from '../../shared/appServerBoundary'
import { create } from 'zustand'
import type { DesktopTurnTrigger } from '../../shared/turnTriggers'
import type { ComposerContextRecord } from '../../shared/composerContext'
import type { ComposerDraftSegment } from '../types/composerDraft'
import type { ComposerFileAttachment, ConversationTurn, ImageAttachment } from '../types/conversation'
import { buildComposerInputParts } from '../utils/composeInputParts'
import { createOptimisticUserMessage } from '../utils/inputPresentation'
import { markUserMessageSent } from '../utils/userMessageEntrance'
import { parsePendingApproval, parseUserInputRequest } from '../utils/interactiveRequestParsing'
import { runtimeWorkspaceUpdateFor } from '../utils/workspaceRuntimeRoots'
import {
  captureComposerAttachmentTarget,
  prepareComposerAttachments,
  type ComposerAttachmentTarget
} from '../utils/prepareComposerAttachments'
import { normalizeWorkspaceProjectKey } from '../../shared/workspaceProjectKey'
import type { LinkedChatSummary } from '../../shared/linkedChats'
import type { RawNotificationPayload } from '../../shared/appServerBoundary'
import { registerThreadConnection, releaseThreadConnection, requestThreadConnection } from './threadConnectionStore'
import { useThreadStore } from './threadStore'
import { useComposerContextStore } from './composerContextStore'
import { useComposerDraftStore } from './composerDraftStore'
import { useConnectionStore } from './connectionStore'
import { contextUsageAfterEvent, toContextUsage, type ContextUsage, type ContextUsageSnapshotInput } from './contextUsage'
import type { PendingApproval, PendingUserInputRequest } from './conversationStore'
import { isOptimisticTurn, removeRepresentedOptimisticTurns } from './optimisticMessages'
import {
  appendLiveText,
  applyTranscriptEvent,
  isTerminalTurnEvent,
  restoreTranscript,
  transcriptEventThreadId,
  type TranscriptLiveText
} from './subAgentTranscriptEvents'
import { useUIStore } from './uiStore'
import { useDetailPanelStore } from './detailPanelStore'
import { useWorkspaceProjectsStore } from './workspaceProjectsStore'

export type SideChatStatus = 'starting' | 'ready' | 'expired'

export interface SideChat {
  key: string
  parentThreadId: string
  identityWorkspacePath: string | undefined
  effectiveWorkspacePath?: string
  cwd: string | undefined
  executionWorkspaceOverride: string | undefined
  source?: AppServerConnectionSource
  remoteWorkspace?: boolean
  threadId: string | null
  tabId: string
  label: string
  createdAt: string
  status: SideChatStatus
  turns: ConversationTurn[]
  live: TranscriptLiveText | null
  contextUsage: ContextUsage | null
  providerId?: string
  unread: boolean
  interruptingTurnId: string | null
  pendingApprovals: PendingApproval[]
  pendingUserInput: PendingUserInputRequest | null
  followed?: FollowedChatRef
}

export interface FollowedChatRef {
  projectId: string
  readRevision?: string
  unreadOnServer?: boolean
}

export interface SideChatPrompt {
  text: string
  turnTrigger?: DesktopTurnTrigger
  segments?: ComposerDraftSegment[]
  contexts?: ComposerContextRecord[]
  files?: ComposerFileAttachment[]
  images?: ImageAttachment[]
}

export interface OpenSideChatOptions {
  label: (ordinal: number) => string
  prompt?: SideChatPrompt
  contexts?: ComposerContextRecord[]
  replaceTabId?: string
}

export interface AttachedSideChat {
  threadId: string
  displayName: string | null
  createdAt: string
  running: boolean
}

export type WatchedChat = Pick<LinkedChatSummary, 'threadId' | 'projectId' | 'workspacePath' | 'title' | 'createdAt'>

interface SideChatStore {
  chats: Map<string, SideChat>
  attached: Map<string, AttachedSideChat[]>
  focusRequest: { key: string; nonce: number } | null
  open(parentThreadId: string, options: OpenSideChatOptions): Promise<string | null>
  show(parentThreadId: string, threadId: string, label: string): Promise<void>
  /** Shows a followed chat in the parent's panel; false when its project has no live connection. */
  showFollowed(parentThreadId: string, chat: LinkedChatSummary): Promise<boolean>
  /** Attaches a followed chat without a tab so its pending requests reach the parent; false when its project has no live connection. */
  watchFollowed(parentThreadId: string, chat: WatchedChat): Promise<boolean>
  /** Ends one watchFollowed call. The last one detaches the chat, unless a tab shows it or its draft holds comments, leaving its pending requests unanswered. */
  unwatchFollowed(threadId: string): void
  reconnect(key: string): Promise<void>
  discover(parentThreadId: string): Promise<void>
  archive(parentThreadId: string, threadId: string): Promise<void>
  /** Starts a turn, or guides the running one. */
  send(key: string, input: SideChatPrompt): Promise<void>
  interrupt(key: string): Promise<void>
  /** Forgets a side chat locally and closes its tab, keeping the saved thread. */
  release(key: string): void
  markRead(key: string): void
  requestFocus(key: string): void
  respondToApproval(key: string, bridgeId: string, decision: string): Promise<void>
  resolveUserInput(key: string): void
  handleServerRequest(method: string, bridgeId: string, params: Record<string, unknown>): boolean
  reset(): void
}

const DELTA_FLUSH_MS = 50

const readyByKey = new Map<string, Promise<string | null>>()
const connectionByKey = new Map<string, Promise<ComposerAttachmentTarget | null>>()
const detachedKeys = new Set<string>()
const watchCounts = new Map<string, number>()
const pendingDeltas = new Map<string, { itemId: string; text: string }[]>()
const deltaTimers = new Map<string, ReturnType<typeof setTimeout>>()
let listening = false
let focusNonce = 0

export function isSideChatRunning(chat: SideChat): boolean {
  const last = chat.turns.at(-1)
  return last?.status === 'running' || last?.status === 'waitingApproval' || last?.status === 'waitingInput'
}

export function sideChatNeedsResponse(chat: SideChat): boolean {
  return chat.pendingApprovals.length > 0 || chat.pendingUserInput != null
}

export type SideChatIndicator = 'needsResponse' | 'running' | 'unread' | 'idle'

export function sideChatIndicator(chat: SideChat | undefined): SideChatIndicator {
  if (!chat) return 'idle'
  if (sideChatNeedsResponse(chat)) return 'needsResponse'
  if (isSideChatRunning(chat)) return 'running'
  return chat.unread ? 'unread' : 'idle'
}

export function sideChatOrdinals(
  chats: Map<string, SideChat>,
  attached: readonly AttachedSideChat[],
  parentThreadId: string
): Map<string, number> {
  const created = new Map<string, string>()
  for (const entry of attached) created.set(entry.threadId, entry.createdAt)
  for (const chat of sideChatsOf(chats, parentThreadId)) created.set(chat.threadId ?? chat.key, chat.createdAt)
  const ordered = [...created].sort((a, b) => a[1].localeCompare(b[1]) || a[0].localeCompare(b[0]))
  return new Map(ordered.map(([id], index) => [id, index + 1]))
}

export function sideChatsOf(chats: Map<string, SideChat>, parentThreadId: string): SideChat[] {
  return [...chats.values()].filter((chat) => chat.parentThreadId === parentThreadId && !chat.followed)
}

function chatByThread(threadId: string): SideChat | undefined {
  for (const chat of useSideChatStore.getState().chats.values()) {
    if (chat.threadId === threadId) return chat
  }
  return undefined
}

function isTabVisible(chat: SideChat): boolean {
  const ui = useUIStore.getState()
  const panel = useDetailPanelStore.getState().getCurrentPanel()
  return ui.responsiveLayout === 'full' && panel.detailPanelPreferredVisible
    && panel.activeDetailTab.kind === 'viewer'
    && panel.activeDetailTab.id === chat.tabId
    && useDetailPanelStore.getState().currentThreadId === chat.parentThreadId
}

function update(key: string, change: (chat: SideChat) => SideChat): void {
  useSideChatStore.setState((state) => {
    const current = state.chats.get(key)
    if (!current) return state
    const next = change(current)
    if (next === current) return state
    const chats = new Map(state.chats)
    chats.set(key, next)
    return { chats }
  })
}

function flushDeltas(key: string): void {
  clearTimeout(deltaTimers.get(key))
  deltaTimers.delete(key)
  const queued = pendingDeltas.get(key)
  pendingDeltas.delete(key)
  if (!queued?.length) return
  update(key, (chat) => {
    const timeline = queued.reduce(
      (current, delta) => appendLiveText(current, delta.itemId, delta.text),
      { turns: chat.turns, live: chat.live }
    )
    return timeline.live === chat.live ? chat : { ...chat, live: timeline.live }
  })
}

function queueDelta(key: string, itemId: unknown, delta: unknown): void {
  if (typeof itemId !== 'string' || typeof delta !== 'string') return
  const queued = pendingDeltas.get(key) ?? []
  queued.push({ itemId, text: delta })
  pendingDeltas.set(key, queued)
  if (!deltaTimers.has(key)) deltaTimers.set(key, setTimeout(() => flushDeltas(key), DELTA_FLUSH_MS))
}

function onNotification(payload: RawNotificationPayload): void {
  const { method } = payload
  const params = (payload.params ?? {}) as Record<string, unknown>
  const threadId = transcriptEventThreadId(params)
  const chat = threadId ? chatByThread(threadId) : undefined
  if (!chat) return
  if (chat.followed
    ? payload.connectionKey != null && payload.connectionKey !== chat.source?.connectionKey
    : payload.foreground === false) return
  const key = chat.key

  if (method === 'thread/deleted') {
    useSideChatStore.getState().release(key)
    forgetAttached(chat.parentThreadId, threadId!)
    return
  }
  if (method === 'item/agentMessage/delta' || method === 'item/reasoning/delta') {
    queueDelta(key, params.itemId, params.delta)
    return
  }
  flushDeltas(key)
  if (method === 'item/approval/resolved') {
    const requestId = typeof params.requestId === 'string' ? params.requestId : null
    update(key, (current) => ({
      ...current,
      pendingApprovals: current.pendingApprovals.filter((approval) => requestId != null && approval.requestId !== requestId)
    }))
    return
  }
  if (method === 'item/tool/requestUserInput/resolved') {
    update(key, (current) => ({ ...current, pendingUserInput: null }))
    return
  }
  if (method === 'thread/readState/changed') {
    if (chat.followed) setFollowedReadState(key, params.readState)
    return
  }

  update(key, (current) => {
    const contextUsage = contextUsageAfterEvent(current.contextUsage, method, params)
    return contextUsage === current.contextUsage ? current : { ...current, contextUsage }
  })
  const next = applyTranscriptEvent({ turns: chat.turns, live: chat.live }, method, params)
  if (!next) return
  const terminal = isTerminalTurnEvent(method)
  update(key, (current) => ({
    ...current,
    turns: removeRepresentedOptimisticTurns(next.turns),
    live: next.live,
    ...(terminal
      ? {
          interruptingTurnId: null,
          pendingApprovals: [],
          pendingUserInput: null,
          unread: current.unread || !isTabVisible(current)
        }
      : {})
  }))
}

function closeTab(chat: SideChat): void {
  useDetailPanelStore.getState().closeTab(chat.parentThreadId, chat.tabId)
  const active = useDetailPanelStore.getState().getCurrentPanel().activeDetailTab
  if (active.kind !== 'viewer' || active.id !== chat.tabId) return
  const viewer = useDetailPanelStore.getState()
  if (viewer.currentThreadId !== chat.parentThreadId) return
  const nextTabId = viewer.getThreadState(chat.parentThreadId).activeTabId
  if (nextTabId) useDetailPanelStore.getState().setActiveViewerTab(nextTabId)
  else useDetailPanelStore.getState().closeViewerTab()
}

function forget(chat: SideChat): void {
  const key = chat.key
  useSideChatStore.setState((state) => {
    const chats = new Map(state.chats)
    chats.delete(key)
    return { chats }
  })
  detachedKeys.delete(key)
  clearTimeout(deltaTimers.get(key))
  deltaTimers.delete(key)
  pendingDeltas.delete(key)
  if (chat.threadId) releaseThreadConnection(chat.threadId)
  useComposerContextStore.getState().clearContexts(key)
  useComposerDraftStore.getState().clearDraft(key)
  const ready = readyByKey.get(key) ?? Promise.resolve(chat.threadId)
  readyByKey.delete(key)
  void ready.then((threadId) => threadId ? request(key, 'thread/unsubscribe', { threadId }) : undefined, () => {})
    .catch(() => {})
    .finally(() => connectionByKey.delete(key))
}

function hasTab(chat: SideChat): boolean {
  if (!chat.tabId) return false
  return useDetailPanelStore.getState().getThreadState(chat.parentThreadId).tabs.some((tab) => tab.id === chat.tabId)
}

function resumeAfterProjectSwitch(left: string | null, entered: string | null): void {
  for (const chat of useSideChatStore.getState().chats.values()) {
    if (chat.followed) continue
    const connectionKey = chat.source?.connectionKey
    if (connectionKey === left) {
      detachedKeys.add(chat.key)
    } else if (connectionKey === entered && detachedKeys.delete(chat.key) && chat.threadId && chat.status === 'ready') {
      const ready = resumeSideChat(chat.key, chat.threadId)
      readyByKey.set(chat.key, ready)
      void ready.catch(() => update(chat.key, (current) => ({ ...current, status: 'expired' })))
    }
  }
}

function ensureListening(): void {
  if (listening) return
  listening = true
  window.api.appServer.onNotification((payload) => onNotification(payload))
  useConnectionStore.subscribe((state, previous) => {
    if (state.connectionKey !== previous.connectionKey) resumeAfterProjectSwitch(previous.connectionKey, state.connectionKey)
    if (state.status === previous.status || state.status === 'connected') return
    useSideChatStore.setState((current) => {
      if (current.chats.size === 0) return current
      const chats = new Map(current.chats)
      for (const [key, chat] of chats) {
        if (chat.followed) continue
        chats.set(key, { ...chat, status: 'expired', live: null, pendingApprovals: [], pendingUserInput: null })
      }
      return { chats }
    })
  })
}

async function request<M extends keyof ClientRequestMethods>(
  key: string,
  method: M,
  params: ClientRequestMethods[M]['params'],
  onResponse?: AppServerResponseOptions<ClientRequestMethods[M]['result']>['onResponse']
): Promise<ClientRequestMethods[M]['result']> {
  const connection = await connectionByKey.get(key)
  if (!connection) throw new Error('The side chat connection is unavailable.')
  return connection.request(method, params, undefined, { onResponse })
}

export function requestSideChat(key: string, method: 'thread/read' | 'thread/config/update', params: Record<string, unknown>): Promise<unknown> {
  return request(key, method, params as never)
}

function captureSideChatConnection(target: ComposerAttachmentTarget, key: string): Promise<ComposerAttachmentTarget | null> {
  const capturedKey = target.source?.connectionKey
    ? Promise.resolve(target.source.connectionKey)
    : window.api.appServer.getConnectionKey()
  return capturedKey.then((connectionKey) => connectionKey ? {
    ...target,
    request: (method, params, timeout, options) => window.api.appServer.sendConnectionRequest(
      connectionKey, method, params, timeout, {
        ...options,
        attachmentOwner: useSideChatStore.getState().chats.get(key)?.followed ? `warm:followed:${key}` : `sidechat:${key}`,
        ...(target.source ? { connectionId: target.source.connectionId } : {})
      }
    )
  } : null)
}

function reportedUsage(thread: unknown): Pick<SideChat, 'contextUsage' | 'providerId'> {
  const { contextUsage, configuration } = (thread ?? {}) as {
    contextUsage?: ContextUsageSnapshotInput | null
    configuration?: { providerId?: string | null } | null
  }
  return {
    contextUsage: contextUsage ? toContextUsage(contextUsage) : null,
    providerId: configuration?.providerId || undefined
  }
}

async function forkSideChat(
  key: string,
  parentThreadId: string,
  identityWorkspacePath: string | undefined,
  cwd: string | undefined,
  executionWorkspaceOverride: string | undefined
): Promise<string | null> {
  try {
    const workspaceUpdate = runtimeWorkspaceUpdateFor(identityWorkspacePath, cwd, executionWorkspaceOverride)
    const result = await request(key, 'thread/fork', {
      threadId: parentThreadId,
      sideChat: true,
      ...workspaceUpdate
    }, (result) => {
      const threadId = result.thread?.id
      if (!threadId) return
      const source = useSideChatStore.getState().chats.get(key)?.source
      if (source) registerThreadConnection(threadId, {
        ...source, threadId, workspaceKey: normalizeWorkspaceProjectKey(source.connectionKey), capabilities: null
      })
      update(key, (current) => ({
        ...current,
        threadId,
        identityWorkspacePath: result.thread?.workspacePath ?? current.identityWorkspacePath,
        cwd: workspaceUpdate.cwd ?? cwd,
        ...reportedUsage(result.thread),
        status: current.status === 'starting' ? 'ready' : current.status,
        turns: current.turns.map((turn) => turn.threadId ? turn : { ...turn, threadId })
      }))
    })
    const threadId = result.thread?.id
    if (!threadId) throw new Error('thread/fork returned no thread')
    if (!useSideChatStore.getState().chats.has(key)) {
      await request(key, 'thread/delete', { threadId })
      return null
    }
    return threadId
  } catch (error) {
    useSideChatStore.getState().release(key)
    throw error
  }
}

interface ParentContext {
  identityWorkspacePath: string | undefined
  cwd: string | undefined
  executionWorkspaceOverride: string | undefined
  target: ComposerAttachmentTarget
}

function parentContext(parentThreadId: string): ParentContext {
  const { activeThread, threadList } = useThreadStore.getState()
  const parent = activeThread?.id === parentThreadId
    ? activeThread
    : threadList.find((candidate) => candidate.id === parentThreadId)
  const identityWorkspacePath = parent?.workspacePath
  const configuration = activeThread?.id === parentThreadId ? activeThread.configuration : undefined
  return {
    identityWorkspacePath,
    cwd: configuration?.cwd ?? parent?.worktree?.sourceWorkspacePath ?? identityWorkspacePath,
    executionWorkspaceOverride: configuration?.executionWorkspaceOverride ?? parent?.worktree?.path,
    target: captureComposerAttachmentTarget(parentThreadId)
  }
}

function addChat(
  parentThreadId: string,
  context: ParentContext,
  init: { threadId: string | null; label: string; createdAt: string; followed?: FollowedChatRef; replaceTabId?: string },
  withTab = true
): SideChat {
  const key = crypto.randomUUID()
  const tabId = withTab ? useDetailPanelStore.getState().openSideChat({ threadId: parentThreadId, sideChatKey: key, label: init.label, replaceTabId: init.replaceTabId }) : ''
  const chat: SideChat = {
    key,
    parentThreadId,
    identityWorkspacePath: context.identityWorkspacePath,
    cwd: context.cwd,
    executionWorkspaceOverride: context.executionWorkspaceOverride,
    source: context.target.source,
    remoteWorkspace: context.target.remote,
    threadId: init.threadId,
    tabId,
    label: init.label,
    createdAt: init.createdAt,
    status: 'starting',
    turns: [],
    live: null,
    contextUsage: null,
    unread: false,
    interruptingTurnId: null,
    pendingApprovals: [],
    pendingUserInput: null,
    ...(init.followed ? { followed: init.followed } : {})
  }
  useSideChatStore.setState((state) => ({ chats: new Map(state.chats).set(key, chat) }))
  connectionByKey.set(key, captureSideChatConnection(context.target, key))
  return chat
}

export function revealSideChat(chat: SideChat): void {
  let tabId = chat.tabId
  if (!hasTab(chat)) {
    tabId = useDetailPanelStore.getState().openSideChat({
      threadId: chat.parentThreadId, sideChatKey: chat.key, label: chat.label
    })
    update(chat.key, (current) => ({ ...current, tabId }))
  }
  useDetailPanelStore.getState().setActiveViewerTab(tabId)
  useSideChatStore.getState().requestFocus(chat.key)
}

const HISTORY_PAGE_LIMIT = 20

function hasForkBoundary(turn: { items?: unknown[] | null }): boolean {
  const items = (turn.items ?? []) as { type?: string; payload?: { kind?: string } }[]
  return items.some((item) => item.type === 'systemNotice' && item.payload?.kind === 'forked')
}

async function resumeSideChat(key: string, threadId: string): Promise<string> {
  const result = await request(key, 'thread/resume', {
    threadId,
    initialTurnsPage: { limit: HISTORY_PAGE_LIMIT, itemsView: 'full' }
  })
  const pages = [...(result.initialTurnsPage?.data ?? [])]
  const followed = useSideChatStore.getState().chats.get(key)?.followed
  let cursor = followed ? null : result.initialTurnsPage?.nextCursor ?? null
  while (!pages.some(hasForkBoundary) && cursor) {
    const page = await request(key, 'thread/turns/list', {
      threadId, cursor, limit: HISTORY_PAGE_LIMIT, sortDirection: 'descending', itemsView: 'full'
    })
    pages.push(...(page.data ?? []))
    cursor = page.nextCursor ?? null
  }
  const boundary = pages.findIndex(hasForkBoundary)
  const own = boundary === -1 ? pages : pages.slice(0, boundary)
  const timeline = restoreTranscript({ ...result, initialTurnsPage: { ...result.initialTurnsPage, data: own } })
  const source = useSideChatStore.getState().chats.get(key)?.source
  if (source) registerThreadConnection(threadId, {
    ...source, threadId, workspaceKey: normalizeWorkspaceProjectKey(source.connectionKey), capabilities: null
  })
  update(key, (current) => ({
    ...current,
    ...reportedUsage(result.thread),
    status: 'ready',
    effectiveWorkspacePath: result.thread?.effectiveWorkspacePath,
    turns: timeline.turns,
    live: timeline.live,
    interruptingTurnId: null
  }))
  if (followed) {
    const header = await request(key, 'thread/read', { threadId }).catch(() => null) as { thread?: { readState?: unknown } } | null
    setFollowedReadState(key, header?.thread?.readState)
  }
  return threadId
}

function setFollowedReadState(key: string, readState: unknown): void {
  const state = readState as { revision?: unknown; firstUnread?: unknown } | null | undefined
  if (typeof state?.revision !== 'string') return
  const revision = state.revision
  update(key, (chat) => chat.followed ? {
    ...chat,
    followed: { ...chat.followed, readRevision: revision, unreadOnServer: state.firstUnread != null }
  } : chat)
}

function markFollowedRead(chat: SideChat): void {
  const followed = chat.followed
  if (!followed?.unreadOnServer || !followed.readRevision) return
  update(chat.key, (current) => current.followed ? { ...current, followed: { ...current.followed, unreadOnServer: false } } : current)
  void request(chat.key, 'thread/readState/update', {
    threadId: chat.threadId!,
    expectedRevision: followed.readRevision,
    operation: { type: 'read' }
  }).catch((error: unknown) => {
    const data = readAppServerErrorFields(error).data
    if (data?.code === 'readStateConflict') setFollowedReadState(chat.key, data.readState)
  })
}

export function canShowFollowedChat(projectId: string): boolean {
  return followedTarget(projectId) !== null
}

function followedTarget(projectId: string): ComposerAttachmentTarget | null {
  const project = useWorkspaceProjectsStore.getState().projects.find((candidate) => candidate.projectId === projectId)
  if (!project?.connectionKey || !project.connectionId || (project.state !== 'foreground' && project.state !== 'secondary')) return null
  const source = { connectionKey: project.connectionKey, connectionId: project.connectionId }
  return {
    source,
    remote: project.kind === 'remote',
    request: (method, params, timeout, options) => window.api.appServer.sendConnectionRequest(
      source.connectionKey, method, params, timeout, { ...options, connectionId: source.connectionId })
  }
}

function attachedSideChat(summary: ThreadSummary): AttachedSideChat {
  return {
    threadId: summary.id,
    displayName: summary.displayName?.trim() || null,
    createdAt: summary.createdAt ?? '',
    running: summary.runtime?.running === true
  }
}

function forgetAttached(parentThreadId: string, threadId: string): void {
  useSideChatStore.setState((state) => {
    const current = state.attached.get(parentThreadId)
    if (!current?.some((entry) => entry.threadId === threadId)) return state
    return {
      attached: new Map(state.attached).set(parentThreadId, current.filter((entry) => entry.threadId !== threadId))
    }
  })
}

function desktopIdentity(workspacePath: string) {
  return {
    channelName: 'dotcraft-desktop',
    userId: 'local',
    channelContext: `workspace:${workspacePath}`,
    workspacePath
  }
}

export const useSideChatStore = create<SideChatStore>((set, get) => ({
  chats: new Map(),
  attached: new Map(),
  focusRequest: null,

  async open(parentThreadId, { label, prompt, contexts, replaceTabId }) {
    ensureListening()
    const context = parentContext(parentThreadId)
    const ordinal = sideChatOrdinals(get().chats, get().attached.get(parentThreadId) ?? [], parentThreadId).size + 1
    const { key, tabId } = addChat(parentThreadId, context, {
      threadId: null, label: label(ordinal), createdAt: new Date().toISOString(), replaceTabId
    })
    if (useDetailPanelStore.getState().currentThreadId === parentThreadId) {
      useDetailPanelStore.getState().setActiveViewerTab(tabId)
    }
    if (contexts?.length) useComposerContextStore.getState().setContexts(key, contexts)
    const ready = forkSideChat(key, parentThreadId, context.identityWorkspacePath, context.cwd, context.executionWorkspaceOverride)
    readyByKey.set(key, ready)
    get().requestFocus(key)
    if (prompt) await get().send(key, prompt)
    await ready
    return key
  },

  async send(key, input) {
    const opening = get().chats.get(key)
    if (!opening || opening.status === 'expired') return
    const threadId = await (readyByKey.get(key) ?? Promise.resolve(opening.threadId))
    if (!threadId) throw new Error('The side chat is not ready.')
    const target = await connectionByKey.get(key)
    if (!target) throw new Error('The side chat connection is unavailable.')
    const draft = await prepareComposerAttachments({
      ...input, threadId, workspacePath: get().chats.get(key)?.identityWorkspacePath ?? '', target
    })
    const { inputParts, visibleText } = buildComposerInputParts({ ...input, ...draft, threadId })
    const chat = get().chats.get(key)
    if (!chat || chat.status === 'expired' || inputParts.length === 0) return
    const clientUserMessageId = crypto.randomUUID()
    markUserMessageSent(clientUserMessageId)
    const runningTurn = isSideChatRunning(chat) ? chat.turns.at(-1) : undefined
    if (runningTurn) {
      await request(key, 'turn/steer', {
        threadId,
        clientUserMessageId,
        expectedTurnId: runningTurn.id,
        input: inputParts
      })
      return
    }
    const optimisticTurnId = `local-turn-${clientUserMessageId}`
    update(key, (current) => ({
      ...current,
      turns: [...current.turns, {
        id: optimisticTurnId,
        threadId: current.threadId ?? '',
        status: 'running',
        items: [createOptimisticUserMessage(inputParts, visibleText, clientUserMessageId)],
        startedAt: new Date().toISOString()
      }]
    }))
    try {
      const currentChat = get().chats.get(key)
      if (!currentChat) return
      const workspaceUpdate: ReturnType<typeof runtimeWorkspaceUpdateFor> = currentChat.followed ? {} : runtimeWorkspaceUpdateFor(
        currentChat.identityWorkspacePath, currentChat.cwd, currentChat.executionWorkspaceOverride
      )
      await request(key, 'turn/start', {
        threadId,
        input: inputParts,
        clientUserMessageId,
        ...(currentChat.followed && input.turnTrigger ? { turnTrigger: input.turnTrigger } : {}),
        ...workspaceUpdate
      })
      if (workspaceUpdate.cwd) update(key, (current) => ({ ...current, cwd: workspaceUpdate.cwd }))
    } catch (error) {
      update(key, (current) => ({
        ...current,
        turns: current.turns.filter((turn) => turn.id !== optimisticTurnId)
      }))
      throw error
    }
  },

  async interrupt(key) {
    const chat = get().chats.get(key)
    const turn = chat?.turns.at(-1)
    if (!chat?.threadId || !turn || isOptimisticTurn(turn) || !isSideChatRunning(chat)) return
    if (chat.interruptingTurnId === turn.id) return
    update(key, (current) => ({ ...current, interruptingTurnId: turn.id }))
    try {
      await request(key, 'turn/interrupt', { threadId: chat.threadId, turnId: turn.id })
    } catch (error) {
      update(key, (current) => ({ ...current, interruptingTurnId: null }))
      throw error
    }
  },

  async show(parentThreadId, threadId, label) {
    ensureListening()
    const existing = chatByThread(threadId)
    if (existing) {
      revealSideChat(existing)
      return
    }
    const entry = get().attached.get(parentThreadId)?.find((candidate) => candidate.threadId === threadId)
    const chat = addChat(parentThreadId, parentContext(parentThreadId), {
      threadId, label, createdAt: entry?.createdAt ?? new Date().toISOString()
    })
    revealSideChat(chat)
    const ready = resumeSideChat(chat.key, threadId)
    readyByKey.set(chat.key, ready)
    try {
      await ready
    } catch (error) {
      get().release(chat.key)
      throw error
    }
  },

  async showFollowed(parentThreadId, linked) {
    ensureListening()
    const existing = chatByThread(linked.threadId)
    if (existing) {
      revealSideChat(existing)
      return true
    }
    const target = followedTarget(linked.projectId)
    if (!target) return false
    const chat = addChat(parentThreadId, {
      identityWorkspacePath: linked.workspacePath,
      cwd: undefined,
      executionWorkspaceOverride: undefined,
      target
    }, {
      threadId: linked.threadId,
      label: linked.title,
      createdAt: linked.createdAt,
      followed: { projectId: linked.projectId }
    })
    revealSideChat(chat)
    const ready = resumeSideChat(chat.key, linked.threadId)
    readyByKey.set(chat.key, ready)
    try {
      await ready
    } catch (error) {
      get().release(chat.key)
      throw error
    }
    return true
  },

  async reconnect(key) {
    const chat = get().chats.get(key)
    if (!chat?.threadId || chat.status !== 'expired') return
    const followedConnection = chat.followed ? followedTarget(chat.followed.projectId) : null
    if (chat.followed && !followedConnection) throw new Error('The chat\'s project is not connected.')
    const context = followedConnection
      ? { identityWorkspacePath: chat.identityWorkspacePath, cwd: undefined, executionWorkspaceOverride: undefined, target: followedConnection }
      : parentContext(chat.parentThreadId)
    update(key, (current) => ({ ...current, status: 'starting', source: context.target.source }))
    connectionByKey.set(key, captureSideChatConnection(context.target, key))
    const ready = resumeSideChat(key, chat.threadId)
    readyByKey.set(key, ready)
    try {
      await ready
    } catch (error) {
      update(key, (current) => ({ ...current, status: 'expired' }))
      throw error
    }
  },

  async discover(parentThreadId) {
    const workspacePath = parentContext(parentThreadId).identityWorkspacePath
    if (!workspacePath) return
    const result = await requestThreadConnection(parentThreadId, 'thread/list', {
      identity: desktopIdentity(workspacePath),
      attachedToThreadId: parentThreadId
    })
    const attached = result.data.map(attachedSideChat)
    set((state) => ({ attached: new Map(state.attached).set(parentThreadId, attached) }))
  },

  async archive(parentThreadId, threadId) {
    await requestThreadConnection(parentThreadId, 'thread/archive', { threadId })
    const chat = chatByThread(threadId)
    if (chat) get().release(chat.key)
    forgetAttached(parentThreadId, threadId)
  },

  release(key) {
    const chat = get().chats.get(key)
    if (!chat) return
    forget(chat)
    if (hasTab(chat)) closeTab(chat)
    for (const approval of chat.pendingApprovals) {
      void window.api.appServer.sendServerResponse(approval.bridgeId, { decision: 'cancel' }).catch(() => {})
    }
  },

  async watchFollowed(parentThreadId, linked) {
    ensureListening()
    watchCounts.set(linked.threadId, (watchCounts.get(linked.threadId) ?? 0) + 1)
    const existing = chatByThread(linked.threadId)
    if (existing) return readyByKey.get(existing.key)?.then(() => true, () => false) ?? true
    const target = followedTarget(linked.projectId)
    if (!target) return false
    const chat = addChat(parentThreadId, {
      identityWorkspacePath: linked.workspacePath,
      cwd: undefined,
      executionWorkspaceOverride: undefined,
      target
    }, {
      threadId: linked.threadId,
      label: linked.title,
      createdAt: linked.createdAt,
      followed: { projectId: linked.projectId }
    }, false)
    const ready = resumeSideChat(chat.key, linked.threadId)
    readyByKey.set(chat.key, ready)
    try {
      await ready
      return true
    } catch {
      const current = get().chats.get(chat.key)
      if (current && !hasTab(current)) forget(current)
      return false
    }
  },

  unwatchFollowed(threadId) {
    const remaining = (watchCounts.get(threadId) ?? 1) - 1
    if (remaining > 0) {
      watchCounts.set(threadId, remaining)
      return
    }
    watchCounts.delete(threadId)
    const chat = chatByThread(threadId)
    if (chat?.followed && !hasTab(chat) && useComposerContextStore.getState().getContexts(chat.key).length === 0) forget(chat)
  },

  markRead(key) {
    update(key, (chat) => chat.unread ? { ...chat, unread: false } : chat)
    const chat = get().chats.get(key)
    if (chat) markFollowedRead(chat)
  },

  requestFocus(key) {
    set({ focusRequest: { key, nonce: ++focusNonce } })
  },

  async respondToApproval(key, bridgeId, decision) {
    await window.api.appServer.sendServerResponse(bridgeId, { decision })
    update(key, (chat) => ({
      ...chat,
      pendingApprovals: chat.pendingApprovals.filter((approval) => approval.bridgeId !== bridgeId)
    }))
  },

  resolveUserInput(key) {
    update(key, (chat) => chat.pendingUserInput ? { ...chat, pendingUserInput: null } : chat)
  },

  handleServerRequest(method, bridgeId, params) {
    const threadId = typeof params.threadId === 'string' ? params.threadId : null
    const chat = threadId ? chatByThread(threadId) : undefined
    if (!chat) return false
    if (method === 'item/approval/request') {
      const approval = parsePendingApproval(bridgeId, params, chat.turns.at(-1)?.id ?? null)
      update(chat.key, (current) => ({
        ...current,
        pendingApprovals: [...current.pendingApprovals.filter((entry) => entry.requestId !== approval.requestId), approval]
      }))
      return true
    }
    if (method === 'item/tool/requestUserInput') {
      const request = parseUserInputRequest(bridgeId, params)
      if (!request) return false
      update(chat.key, (current) => ({ ...current, pendingUserInput: request }))
      return true
    }
    return false
  },

  reset() {
    for (const timer of deltaTimers.values()) clearTimeout(timer)
    deltaTimers.clear()
    pendingDeltas.clear()
    for (const key of get().chats.keys()) get().release(key)
    set({ chats: new Map(), attached: new Map(), focusRequest: null })
  }
}))
