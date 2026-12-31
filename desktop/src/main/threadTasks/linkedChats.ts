import { setTimeout as delay } from 'node:timers/promises'
import { WRAP_UP_TOOL } from '@dotcraft/sdk/wrap-up'
import { readAppServerErrorFields } from '../../shared/appServerError'
import { personTookPart } from './turnOrigins'
import { currentProgress, currentStep, endingLine, liveMessageLine, liveTurnLine, planTodos, requestLine, type LinkedChatLines, type PlanWire } from './linkedChatDetail'
import { finalReply, formatBatch, formatEnding, formatRequest, turnWrapUp, type LinkedTurnItem, type RequestPayload } from './linkedChatReports'
import {
  linkedChatRefKey,
  LinkedChatStore,
  viewLinkedChat,
  type ChatReport,
  type LinkedChat,
  type LinkedChatChild,
  type LinkedChatGit,
  type LinkedChatOutcome,
  type LinkedChatRef,
  type LinkedChatRequest,
  type LinkedChatStatus,
  type LinkedChatWait,
  type StoredLinkedChat
} from './linkedChatStore'

export type { LinkedChat, LinkedChatChild, LinkedChatRef, LinkedChatStatus } from './linkedChatStore'

export interface LinkedChatConnection {
  projectId: string
  workspacePath: string
  request<T = unknown>(method: string, params?: unknown): Promise<T>
}

interface RuntimeSnapshot {
  activeTurnId?: string | null
  running?: boolean
  waitingOnApproval?: boolean
  waitingOnInput?: boolean
  waitingOnPlanConfirmation?: boolean
  hasBackgroundWork?: boolean
}

export interface LinkedTurn {
  id: string
  startedAt?: string
  status: string
  turnTrigger?: string | null
  parentThreadId?: string | null
  error?: string | null
  items?: LinkedTurnItem[]
}

export interface ThreadHeaderResult {
  thread?: {
    status?: string
    displayName?: string | null
    runtime?: RuntimeSnapshot
    readState?: ReadStateWire | null
    plan?: PlanWire | null
    gitInfo?: { branch?: string; originUrl?: string } | null
    worktree?: { branchName?: string; path?: string } | null
  }
}

interface ReadStateWire {
  firstUnread?: unknown
}

interface ProjectConnection {
  connection: LinkedChatConnection
  parentChecks: Map<string, Promise<boolean | 'retry'>>
  lifetime: AbortController
}

interface Observation {
  revision: number
  runtime?: RuntimeSnapshot
  refreshHeader: boolean
  inspectLatest: boolean
  stoppedByArchive?: boolean
  endedTurns: Set<string>
  pendingWaits: Map<string, { turnId: string; kind: LinkedChatRequest; timer: ReturnType<typeof setTimeout> }>
  observing: boolean
  observeAgain: boolean
  delivering: boolean
  deliverAgain: boolean
}

export const DEFAULT_WAIT_SETTLE_MS = 10_000
export const DEFAULT_COMPLETION_BATCH_MS = 1_500

/** The parent's open next-step question, which a chat's new Turn closes when that chat's report woke it. */
export interface LinkedChatParentQuestions {
  get(threadId: string): { turnId: string } | undefined
  clear(threadId: string, turnId: string): void
}

export interface DesktopLinkedChatsOptions {
  waitSettleMs?: number
  completionBatchMs?: number
  isParentPaused?: (parent: LinkedChatRef) => boolean
}

const WAIT_ACTION: Record<LinkedChatRequest, string> = {
  approval: 'an approval',
  input: 'your input',
  planConfirmation: 'plan confirmation'
}

export class DesktopLinkedChats {
  private readonly store: LinkedChatStore
  private readonly projects = new Map<string, Map<LinkedChatConnection, ProjectConnection>>()
  private readonly observations = new WeakMap<StoredLinkedChat, Observation>()
  private readonly completionBatches = new Map<string, ReturnType<typeof setTimeout>>()
  private readonly waitSettleMs: number
  private readonly completionBatchMs: number
  private readonly isParentPaused?: (parent: LinkedChatRef) => boolean
  private parentQuestions?: LinkedChatParentQuestions

  constructor(
    filePath: string | null,
    private readonly onConnectionNeedsChanged?: () => void,
    onLinksChanged?: () => void,
    options?: DesktopLinkedChatsOptions
  ) {
    this.store = new LinkedChatStore(filePath, onLinksChanged)
    this.waitSettleMs = options?.waitSettleMs ?? DEFAULT_WAIT_SETTLE_MS
    this.completionBatchMs = options?.completionBatchMs ?? DEFAULT_COMPLETION_BATCH_MS
    this.isParentPaused = options?.isParentPaused
  }

  setParentQuestions(questions: LinkedChatParentQuestions): void {
    this.parentQuestions = questions
  }

  link(parent: LinkedChatRef, child: LinkedChatChild): void {
    this.track(this.store.add(parent, child))
  }

  follow(parent: LinkedChatRef, child: LinkedChatChild, latest?: LinkedTurn): 'followed' | 'alreadyLinked' | 'cycle' {
    if (this.store.get({ parent, child })) return 'alreadyLinked'
    if (this.store.wouldCycle(parent, child)) return 'cycle'
    const outcome = latest && terminalStatus(latest)
    const link = this.store.add(parent, child, {
      followed: true,
      ...(outcome && {
        status: outcome,
        lastOutcome: outcome,
        lastReportedTurnId: latest.id,
        lastReportedTurnStartedAt: latest.startedAt
      })
    })
    this.track(link)
    return 'followed'
  }

  unlink(link: Pick<LinkedChat, 'parent' | 'child'>): boolean {
    const stored = this.store.get(link)
    if (!stored) return false
    this.store.removeLink(link)
    this.clearPendingWaits(stored)
    this.onConnectionNeedsChanged?.()
    return true
  }

  detach(child: Pick<LinkedChatRef, 'threadId' | 'projectId'>): boolean {
    const link = this.store.all().find((candidate) => !candidate.followed &&
      candidate.child.threadId === child.threadId && candidate.child.projectId === child.projectId)
    return link ? this.unlink(link) : false
  }

  wasStopped(parent: LinkedChatRef, child: Pick<LinkedChatRef, 'threadId' | 'projectId'>): boolean {
    return this.store.wasStopped(parent, child)
  }

  parentThreadIds(child: Pick<LinkedChatRef, 'threadId' | 'projectId'>): string[] {
    return this.store.all()
      .filter((link) => link.child.threadId === child.threadId && link.child.projectId === child.projectId)
      .map((link) => link.parent.threadId)
  }

  stoppedChildren(parentThreadId: string): Array<Pick<LinkedChatRef, 'threadId' | 'projectId'>> {
    return this.store.stoppedChildren(parentThreadId)
  }

  startedLinks(): Array<Pick<LinkedChat, 'parent' | 'child'>> {
    return this.store.all().filter((link) => !link.followed).map(({ parent, child }) => ({ parent: { ...parent }, child: { ...child } }))
  }

  removeForParent(parentThreadId: string): boolean {
    for (const link of this.store.all()) {
      if (link.parent.threadId !== parentThreadId) continue
      this.clearPendingWaits(link)
      this.clearCompletionBatch(link.parent)
    }
    const changed = this.store.removeForParent(parentThreadId)
    if (changed) this.onConnectionNeedsChanged?.()
    return changed
  }

  flushParent(parentThreadId: string): void {
    const parents = new Map<string, LinkedChatRef>()
    for (const link of this.store.all()) {
      if (link.parent.threadId === parentThreadId && link.pending.length > 0) {
        parents.set(linkedChatRefKey(link.parent), link.parent)
      }
    }
    for (const parent of parents.values()) {
      this.clearCompletionBatch(parent)
      this.flushCompletionBatch(parent)
      for (const link of this.store.all()) {
        if (sameChat(link.parent, parent) && link.pending.length > 0) this.deliver(link)
      }
    }
  }

  private track(link: StoredLinkedChat): void {
    if (this.primary(link.child.projectId)) this.reconcile(link)
    this.onConnectionNeedsChanged?.()
  }

  list(parent: LinkedChatRef): LinkedChat[] {
    return this.store.all().filter(link => sameChat(link.parent, parent)).reverse().map(viewLinkedChat)
  }

  setPulls(projectId: string, threadId: string, pulls: NonNullable<LinkedChat['pulls']>): void {
    this.store.setPulls(projectId, threadId, pulls)
  }

  listForThread(threadId: string): LinkedChat[] {
    return this.store.all().filter(link => link.parent.threadId === threadId).reverse().map(viewLinkedChat)
  }

  find(parent: LinkedChatRef, threadId: string, projectId?: string): LinkedChat | undefined {
    const link = this.store.all().findLast(({ parent: source, child }) => sameChat(source, parent) &&
      child.threadId === threadId && (projectId === undefined || child.projectId === projectId))
    return link && viewLinkedChat(link)
  }

  linkedProjectBetween(source: LinkedChatRef, targetThreadId: string): string | undefined {
    for (const { parent, child, followed } of this.store.all().reverse()) {
      if (targetThreadId === child.threadId && sameChat(source, parent)) return child.projectId
      if (!followed && targetThreadId === parent.threadId && sameChat(source, child)) return parent.projectId
    }
  }

  markStopped(view: LinkedChat, turnId: string): void {
    const link = this.store.get(view)
    if (!link) return
    link.stoppedTurnId = turnId
    this.store.save()
  }

  clearStopped(view: LinkedChat, turnId: string): void {
    const link = this.store.get(view)
    if (link?.stoppedTurnId !== turnId) return
    delete link.stoppedTurnId
    this.store.save()
  }

  needsProjectConnection(projectId: string): boolean {
    return this.store.all().some(link => (link.child.projectId === projectId && holdsChild(link)) ||
      (link.parent.projectId === projectId && link.pending.length > 0))
  }

  holdsConnection(connection: LinkedChatConnection): boolean {
    if (this.primary(connection.projectId)?.connection !== connection) return false
    return this.store.all().some(link => {
      const state = this.observations.get(link)
      return (link.child.projectId === connection.projectId &&
        (holdsChild(link) || state?.observing)) ||
        (link.parent.projectId === connection.projectId &&
          (state?.delivering || this.completionBatches.has(linkedChatRefKey(link.parent))))
    })
  }

  connected(connection: LinkedChatConnection): void {
    const projectId = connection.projectId
    const project = this.projects.get(projectId) ?? new Map<LinkedChatConnection, ProjectConnection>()
    if (project.has(connection)) return
    project.set(connection, { connection, parentChecks: new Map(), lifetime: new AbortController() })
    this.projects.set(projectId, project)
    if (project.size === 1) this.reconcileProject(projectId)
  }

  disconnected(connection: LinkedChatConnection): void {
    const projectId = connection.projectId
    const project = this.projects.get(projectId)
    const disconnected = project?.get(connection)
    if (!project || !disconnected) return
    const wasPrimary = this.primary(projectId) === disconnected
    project.delete(connection)
    disconnected.lifetime.abort()
    if (project.size === 0) this.projects.delete(projectId)
    if (wasPrimary) this.reconcileProject(projectId)
  }

  handleNotification(connection: LinkedChatConnection, method: string, params: unknown): void {
    if (this.primary(connection.projectId)?.connection !== connection) return
    if (method === 'terminal/backgrounded' || method === 'terminal/completed') {
      this.terminalChanged(connection.projectId, (params as { terminal?: TerminalSnapshot } | null)?.terminal)
      return
    }
    if (method !== 'thread/status/changed' && method !== 'thread/deleted' &&
      method !== 'thread/archived' && method !== 'thread/unarchived' && method !== 'thread/renamed' &&
      method !== 'thread/readState/changed' && method !== 'plan/updated' && method !== 'item/completed') return

    const event = params as {
      threadId?: string
      displayName?: string | null
      runtime?: RuntimeSnapshot
      readState?: ReadStateWire | null
      todos?: PlanWire['todos']
      item?: unknown
    } | null
    if (!event?.threadId) return
    const ref = { threadId: event.threadId, projectId: connection.projectId, workspacePath: connection.workspacePath }
    if (method === 'thread/deleted') {
      this.remove(ref)
      return
    }
    if (method === 'thread/archived') {
      this.archive(ref)
      return
    }
    if (method === 'thread/unarchived') {
      this.unarchive(ref)
      return
    }
    for (const link of this.store.all()) {
      if (!sameChat(link.child, ref)) continue
      if (method === 'thread/renamed') {
        this.rename(link, event.displayName)
      } else if (method === 'plan/updated') {
        this.setPlan(link, event)
      } else if (method === 'item/completed') {
        const line = liveMessageLine(event.item)
        if (line) this.setLine(link, 'live', line)
      } else if (method === 'thread/readState/changed') {
        if (event.readState) this.setUnread(link, event.readState)
      } else if (event.runtime) {
        const state = this.observation(link)
        // The branch a turn records arrives with the thread header, so a status change rereads it.
        state.refreshHeader = true
        this.acceptRuntime(link, state, event.runtime)
        this.observe(link, state)
      }
    }
  }

  private reconcileProject(projectId: string): void {
    const primary = this.primary(projectId)
    if (primary) {
      for (const link of this.store.all()) {
        if (link.child.projectId === projectId) this.reconcile(link)
        if (link.parent.projectId === projectId) {
          void this.checkParent(primary, link.parent)
          this.deliver(link)
        }
      }
    }
    this.onConnectionNeedsChanged?.()
  }

  private reconcile(link: StoredLinkedChat): void {
    const state = this.observation(link)
    state.refreshHeader = true
    state.inspectLatest = true
    this.observe(link, state)
  }

  private observation(link: StoredLinkedChat): Observation {
    let state = this.observations.get(link)
    if (!state) {
      state = {
        revision: 0, refreshHeader: false, inspectLatest: false, endedTurns: new Set(),
        pendingWaits: new Map(),
        observing: false, observeAgain: false, delivering: false, deliverAgain: false
      }
      this.observations.set(link, state)
    }
    return state
  }

  private clearPendingWaits(link: StoredLinkedChat): void {
    const state = this.observations.get(link)
    if (!state) return
    for (const pending of state.pendingWaits.values()) clearTimeout(pending.timer)
    state.pendingWaits.clear()
  }

  private clearCompletionBatch(parent: LinkedChatRef): void {
    const key = linkedChatRefKey(parent)
    const timer = this.completionBatches.get(key)
    if (!timer) return
    clearTimeout(timer)
    this.completionBatches.delete(key)
  }

  private primary(projectId: string): ProjectConnection | undefined {
    return this.projects.get(projectId)?.values().next().value
  }

  private current(project: ProjectConnection, link: StoredLinkedChat): boolean {
    return this.primary(project.connection.projectId) === project && this.store.get(link) === link
  }

  private observe(link: StoredLinkedChat, state: Observation): void {
    if (!state.refreshHeader && !state.inspectLatest && (!state.endedTurns.size || state.runtime?.hasBackgroundWork)) return
    if (state.observing) {
      state.observeAgain = true
      return
    }
    state.observing = true
    void (async () => {
      do {
        state.observeAgain = false
        const project = this.primary(link.child.projectId)
        if (!project || !this.current(project, link)) return
        try {
          if (state.refreshHeader) {
            const revision = state.revision
            const title = link.child.title
            state.refreshHeader = false
            const { thread } = await project.connection.request<ThreadHeaderResult>('thread/read', { threadId: link.child.threadId })
            if (!this.current(project, link)) return
            if (thread?.status === 'archived') {
              this.archive(link.child)
              return
            }
            if (title === link.child.title) this.rename(link, thread?.displayName)
            if (thread?.readState) this.setUnread(link, thread.readState)
            if (thread) {
              this.setGit(link, thread)
              this.setPlan(link, thread.plan)
            }
            await this.readBackgroundTerminals(project, link)
            if (!this.current(project, link)) return
            if (revision === state.revision) {
              state.runtime = undefined
              if (thread?.runtime) this.acceptRuntime(link, state, thread.runtime)
            }
          }
          await this.inspectTurns(project, link, state)
        } catch (error) {
          if (this.current(project, link)) {
            if (isThreadNotFound(error)) this.remove(link.child)
            else state.inspectLatest = true
          }
        }
      } while (state.observeAgain)
    })().finally(() => {
      state.observing = false
      if (state.observeAgain) this.observe(link, state)
      else this.onConnectionNeedsChanged?.()
    })
  }

  private acceptRuntime(link: StoredLinkedChat, state: Observation, runtime: RuntimeSnapshot): void {
    const previous = state.runtime
    state.revision++
    state.runtime = runtime
    this.pruneResolvedPendingWaits(state, runtime)
    const ended = previous?.activeTurnId
    if (ended && ended !== runtime.activeTurnId && ended !== link.lastReportedTurnId) state.endedTurns.add(ended)
    if ((!runtime.activeTurnId && !runtime.hasBackgroundWork) ||
      (previous?.hasBackgroundWork && !runtime.hasBackgroundWork) ||
      (runtime.waitingOnPlanConfirmation && !previous?.waitingOnPlanConfirmation)) state.inspectLatest = true

    if (previous && runtime.activeTurnId && runtime.activeTurnId !== previous.activeTurnId) void this.closeParentQuestion(link)
    if (runtime.activeTurnId) {
      delete link.question
      if (runtime.waitingOnApproval) this.stageWait(link, runtime.activeTurnId, 'approval')
      if (runtime.waitingOnInput) this.stageWait(link, runtime.activeTurnId, 'input')
    }
    this.updateStatus(link, state)
    if (link.pending.length && !this.completionBatches.has(linkedChatRefKey(link.parent))) this.deliver(link)
  }

  private async closeParentQuestion(link: StoredLinkedChat): Promise<void> {
    const parentId = link.parent.threadId
    const question = this.parentQuestions?.get(parentId)
    const project = this.primary(link.parent.projectId)
    if (!question || !project) return
    try {
      const { data } = await project.connection.request<{ data: Array<{ item?: { payload?: { triggerRefId?: string } } }> }>('thread/items/list', {
        threadId: parentId,
        turnId: question.turnId,
        sortDirection: 'ascending',
        limit: 1
      })
      if (data[0]?.item?.payload?.triggerRefId === link.child.threadId) this.parentQuestions?.clear(parentId, question.turnId)
    } catch {}
  }

  private pruneResolvedPendingWaits(state: Observation, runtime: RuntimeSnapshot): void {
    for (const [key, entry] of state.pendingWaits.entries()) {
      if (!isWaitStillActive(runtime, entry.turnId, entry.kind)) {
        clearTimeout(entry.timer)
        state.pendingWaits.delete(key)
      }
    }
  }

  private async inspectTurns(project: ProjectConnection, link: StoredLinkedChat, state: Observation): Promise<void> {
    const background = state.runtime?.hasBackgroundWork === true
    if (!state.inspectLatest && (!state.endedTurns.size || background)) return

    const revision = state.revision
    state.inspectLatest = false
    const known = background ? new Set<string>() : new Set(state.endedTurns)
    let cursor: string | undefined
    let latest: LinkedTurn | undefined
    const ended: LinkedTurn[] = []
    do {
      const page = await project.connection.request<{ data: LinkedTurn[]; nextCursor?: string | null }>('thread/turns/list', {
        threadId: link.child.threadId,
        itemsView: 'summary',
        summaryTools: [WRAP_UP_TOOL],
        sortDirection: 'descending',
        limit: known.size ? 20 : 1,
        ...(cursor ? { cursor } : {})
      })
      if (!this.current(project, link)) return
      latest ??= page.data[0]
      for (const turn of page.data) {
        if (known.delete(turn.id) && terminalStatus(turn)) ended.push(turn)
      }
      cursor = page.nextCursor ?? undefined
    } while (known.size && cursor)

    if (!latest) return
    const latestTerminal = terminalStatus(latest)
    const earlier = isEarlier(latest.startedAt, link.lastReportedTurnStartedAt)
    if (latestTerminal && !earlier && !ended.some(turn => turn.id === latest?.id)) ended.unshift(latest)

    if (revision === state.revision && !state.runtime && !latestTerminal) {
      this.acceptRuntime(link, state, {
        activeTurnId: latest.id,
        running: latest.status === 'running',
        waitingOnApproval: latest.status === 'waitingApproval',
        waitingOnInput: latest.status === 'waitingInput'
      })
    }

    if (state.runtime?.hasBackgroundWork) {
      for (const turn of ended) if (turn.id !== link.lastReportedTurnId) state.endedTurns.add(turn.id)
    } else {
      const outcome = latestTerminal ?? (ended[0] && terminalStatus(ended[0]))
      if (outcome && outcome !== link.lastOutcome) {
        link.lastOutcome = outcome
        this.store.save()
      }
      if (!earlier && latestTerminal && revision === state.revision) {
        this.setQuestion(link, latest)
        const ending = endingLine(latest)
        if (ending) this.setLine(link, 'ending', ending)
      } else if (!latestTerminal && revision === state.revision) {
        const live = liveTurnLine(latest)
        if (live) this.setLine(link, 'live', live)
      }
      for (const turn of ended.reverse()) {
        state.endedTurns.delete(turn.id)
        if (state.stoppedByArchive && terminalStatus(turn) === 'stopped') this.skipEnding(link, turn)
        else this.stageEnding(link, turn)
      }
      delete state.stoppedByArchive
      for (const missing of known) state.endedTurns.delete(missing)
    }
    if (!earlier && revision === state.revision && state.runtime?.waitingOnPlanConfirmation && latestTerminal === 'completed') {
      this.stageWait(link, latest.id, 'planConfirmation', formatEnding(finalReply(latest.items), undefined), personDrove(link, latest))
    }
    this.updateStatus(link, state)
  }

  private setQuestion(link: StoredLinkedChat, latest: LinkedTurn): void {
    const question = latest.status === 'completed' ? turnWrapUp(latest.items)?.question : undefined
    const ask = question?.blocked ? question.ask : undefined
    if (ask === link.question) return
    if (ask) link.question = ask
    else delete link.question
    this.store.save()
  }

  private setPlan(link: StoredLinkedChat, plan: PlanWire | null | undefined): void {
    const progress = currentProgress(plan)
    const todos = planTodos(plan)
    let dirty = false
    if (link.progress?.step !== progress?.step || link.progress?.done !== progress?.done || link.progress?.total !== progress?.total) {
      if (progress) link.progress = progress
      else delete link.progress
      dirty = true
    }
    if (JSON.stringify(link.todos ?? null) !== JSON.stringify(todos ?? null)) {
      if (todos) link.todos = todos
      else delete link.todos
      dirty = true
    }
    if (dirty) this.store.save()
    this.setLine(link, 'step', currentStep(plan))
  }

  private setLine(link: StoredLinkedChat, kind: keyof LinkedChatLines, line: string | undefined): void {
    if (link.lines?.[kind] === line) return
    link.lines = { ...link.lines, [kind]: line }
    this.store.save()
  }

  private setUnread(link: StoredLinkedChat, readState: ReadStateWire): void {
    const unread = readState.firstUnread != null
    if (Boolean(link.unread) === unread) return
    if (unread) link.unread = true
    else delete link.unread
    this.store.save()
  }

  private terminalChanged(projectId: string, terminal: TerminalSnapshot | undefined): void {
    if (!terminal?.threadId) return
    for (const link of this.store.all()) {
      if (link.child.projectId !== projectId || link.child.threadId !== terminal.threadId) continue
      const project = this.primary(projectId)
      if (project) void this.readBackgroundTerminals(project, link)
    }
  }

  private async readBackgroundTerminals(project: ProjectConnection, link: StoredLinkedChat): Promise<void> {
    let count = 0
    try {
      const { terminals } = await project.connection.request<{ terminals?: TerminalSnapshot[] }>('terminal/list', {
        threadId: link.child.threadId, activityOnly: true
      })
      count = (terminals ?? []).filter(terminal => terminal.threadId === link.child.threadId &&
        terminal.isBackground === true && terminal.status === 'running').length
    } catch (error) {
      if (!isMethodNotFound(error)) return
    }
    if (!this.current(project, link) || (link.backgroundTerminals ?? 0) === count) return
    if (count > 0) link.backgroundTerminals = count
    else delete link.backgroundTerminals
    this.store.save()
    this.onConnectionNeedsChanged?.()
  }

  private setGit(link: StoredLinkedChat, thread: NonNullable<ThreadHeaderResult['thread']>): void {
    const git: LinkedChatGit = {
      ...(thread.gitInfo?.originUrl?.trim() ? { originUrl: thread.gitInfo.originUrl.trim() } : {}),
      ...(thread.gitInfo?.branch?.trim() ? { branch: thread.gitInfo.branch.trim() } : {}),
      ...(thread.worktree?.branchName?.trim() ? { worktreeBranch: thread.worktree.branchName.trim() } : {}),
      ...(thread.worktree?.path?.trim() ? { worktreePath: thread.worktree.path.trim() } : {})
    }
    const next = Object.keys(git).length > 0 ? git : undefined
    if (JSON.stringify(next) === JSON.stringify(link.git)) return
    if (next) link.git = next
    else delete link.git
    this.store.save()
  }

  private updateStatus(link: StoredLinkedChat, state: Observation): void {
    const runtime = state.runtime
    const waitingFor: LinkedChatWait | undefined = runtime?.waitingOnApproval ? 'approval'
      : runtime?.waitingOnInput ? 'input'
        : runtime?.waitingOnPlanConfirmation ? 'planConfirmation'
          : link.question && !runtime?.activeTurnId && !runtime?.running && !runtime?.hasBackgroundWork ? 'question'
            : undefined
    const status: LinkedChatStatus = waitingFor
      ? 'waitingForInput'
      : runtime?.activeTurnId || runtime?.running || runtime?.hasBackgroundWork
        ? 'running'
        : link.lastOutcome ?? 'idle'
    if (link.status !== status || link.waitingFor !== waitingFor) {
      link.status = status
      if (waitingFor) link.waitingFor = waitingFor
      else delete link.waitingFor
      this.store.save()
      this.onConnectionNeedsChanged?.()
    }
  }

  private stageWait(link: StoredLinkedChat, turnId: string, kind: LinkedChatRequest, result?: string, person = false): void {
    if (link.reportedWaits?.turnId === turnId && link.reportedWaits.kinds.includes(kind)) return
    const notificationId = reportId(link, turnId, kind)
    if (link.pending.some(candidate => candidate.notificationId === notificationId)) return
    const report: ChatReport = {
      notificationId, turnId, status: 'waitingForInput', wait: kind,
      summary: `${describeChat(link)} is waiting for ${WAIT_ACTION[kind]}.`,
      result
    }
    const state = this.observation(link)
    const waitKey = `${turnId}:${kind}`
    if (state.pendingWaits.has(waitKey)) return
    const request = kind === 'planConfirmation' ? undefined : this.readRequest(link, turnId, kind)
    const send = (): void => {
      if (!request) {
        this.stage(link, person ? seenByPerson(report) : report)
        return
      }
      void Promise.all([request, this.waitingTurnDrivenByPerson(link, turnId)]).then(([payload, drove]) => {
        if (this.store.get(link) !== link) return
        const asked = payload && formatRequest(payload)
        const described = asked ? { ...report, result: asked } : report
        this.stage(link, drove ? seenByPerson(described) : described)
      })
    }
    if (this.waitSettleMs <= 0) {
      send()
      return
    }
    const timer = setTimeout(() => {
      state.pendingWaits.delete(waitKey)
      if (this.store.get(link) !== link) return
      if (!isWaitStillActive(state.runtime, turnId, kind)) return
      send()
    }, this.waitSettleMs)
    timer.unref?.()
    state.pendingWaits.set(waitKey, { turnId, kind, timer })
  }

  private async readRequest(link: StoredLinkedChat, turnId: string, kind: 'approval' | 'input'): Promise<RequestPayload | undefined> {
    this.setLine(link, 'request', undefined)
    const project = this.primary(link.child.projectId)
    if (!project) return undefined
    try {
      const page = await project.connection.request<{ data: Array<{ item?: { type?: string; payload?: RequestPayload } }> }>('thread/items/list', {
        threadId: link.child.threadId, turnId, limit: 20, sortDirection: 'descending'
      })
      const item = page.data.find(entry => entry.item?.type === (kind === 'approval' ? 'approvalRequest' : 'userInputRequest'))?.item
      if (this.store.get(link) === link) this.setLine(link, 'request', requestLine(item?.payload))
      return item?.payload
    } catch {
      return undefined
    }
  }

  /** Whether the person took part in the chat's latest Turn, which is the waiting one. */
  private async waitingTurnDrivenByPerson(link: StoredLinkedChat, turnId: string): Promise<boolean> {
    if (link.followed) return false
    const project = this.primary(link.child.projectId)
    if (!project) return false
    try {
      const page = await project.connection.request<{ data: LinkedTurn[] }>('thread/turns/list', {
        threadId: link.child.threadId, itemsView: 'summary', sortDirection: 'descending', limit: 1
      })
      return personTookPart(page.data.find(turn => turn.id === turnId))
    } catch {
      return false
    }
  }

  private skipEnding(link: StoredLinkedChat, turn: LinkedTurn): void {
    if (isEarlier(turn.startedAt, link.lastReportedTurnStartedAt)) return
    link.lastReportedTurnId = turn.id
    link.lastReportedTurnStartedAt = turn.startedAt
    this.store.save()
  }

  private stageEnding(link: StoredLinkedChat, turn: LinkedTurn): void {
    const status = terminalStatus(turn)
    if (!status || turn.id === link.lastReportedTurnId || link.pending.some(report => report.notificationId === reportId(link, turn.id))) return
    const ending = status === 'stopped'
      ? link.stoppedTurnId === turn.id ? 'was stopped by this chat' : 'was cancelled'
      : status
    if (link.stoppedTurnId === turn.id) delete link.stoppedTurnId
    const question = status === 'completed' ? turnWrapUp(turn.items)?.question : undefined
    const report: ChatReport = {
      notificationId: reportId(link, turn.id), turnId: turn.id, turnStartedAt: turn.startedAt,
      status: question?.blocked ? 'waitingForInput' : status,
      summary: `${describeChat(link)} ${question?.blocked ? 'ended its Turn and is waiting for an answer to its question' : ending}.${describeBackgroundTerminals(link.backgroundTerminals)}`,
      result: formatEnding(finalReply(turn.items), question)
    }
    this.stage(link, personDrove(link, turn) ? seenByPerson(report) : report)
  }

  private stage(link: StoredLinkedChat, report: ChatReport): void {
    if (link.pending.some(candidate => candidate.notificationId === report.notificationId)) return
    link.pending.push(report)
    this.store.save()
    if (isBatchable(report) && this.shouldBatchCompletion(link)) {
      this.scheduleCompletionBatch(link.parent)
      this.onConnectionNeedsChanged?.()
      return
    }
    this.deliver(link)
    this.onConnectionNeedsChanged?.()
  }

  private shouldBatchCompletion(link: StoredLinkedChat): boolean {
    if (this.completionBatchMs <= 0 || this.isParentPaused?.(link.parent)) return false
    const parentKey = linkedChatRefKey(link.parent)
    if (this.completionBatches.has(parentKey)) return true
    return this.store.all().some(sibling =>
      sibling !== link &&
      sameChat(sibling.parent, link.parent) &&
      (sibling.status === 'running' || sibling.pending.some(isBatchable))
    )
  }

  private scheduleCompletionBatch(parent: LinkedChatRef): void {
    const key = linkedChatRefKey(parent)
    if (this.completionBatches.has(key)) return
    const timer = setTimeout(() => {
      this.completionBatches.delete(key)
      this.flushCompletionBatch(parent)
    }, this.completionBatchMs)
    timer.unref?.()
    this.completionBatches.set(key, timer)
  }

  private flushCompletionBatch(parent: LinkedChatRef): void {
    if (this.isParentPaused?.(parent)) return
    const project = this.primary(parent.projectId)
    if (!project) return
    const ready = this.store.all().filter(link =>
      sameChat(link.parent, parent) &&
      this.current(project, link) &&
      !this.observation(link).delivering &&
      link.pending.length > 0 &&
      isBatchable(link.pending[0])
    )
    if (ready.length === 0) return
    if (ready.length === 1) {
      this.deliver(ready[0])
      return
    }
    const entries = ready.map(link => ({ link, state: this.observation(link), report: link.pending[0] }))
    for (const { state } of entries) state.delivering = true
    void (async () => {
      const sent = await this.sendBatchedReports(project, parent, entries)
      if (sent === true) {
        for (const { link, report } of entries) {
          if (this.store.get(link) !== link || link.pending[0] !== report) continue
          link.pending.shift()
          if (!isEarlier(report.turnStartedAt, link.lastReportedTurnStartedAt)) {
            link.lastReportedTurnId = report.turnId
            link.lastReportedTurnStartedAt = report.turnStartedAt
          }
        }
        this.store.save()
      } else if (sent === 'retry') {
        for (const { state } of entries) state.deliverAgain = true
      }
    })().finally(() => {
      for (const { link, state } of entries) {
        const again = state.deliverAgain || link.pending.length > 0
        state.delivering = false
        state.deliverAgain = false
        if (again && this.store.get(link) === link) this.deliver(link)
      }
      this.onConnectionNeedsChanged?.()
    })
  }

  private deliver(link: StoredLinkedChat): void {
    if (!link.pending.length) return
    if (this.isParentPaused?.(link.parent)) return
    const state = this.observation(link)
    if (state.delivering) {
      state.deliverAgain = true
      return
    }
    const project = this.primary(link.parent.projectId)
    if (!project || !this.current(project, link)) return
    state.delivering = true
    void (async () => {
      let retryDelayMs = 1000
      while (this.current(project, link) && link.pending.length && !this.isParentPaused?.(link.parent)) {
        const report = link.pending[0]
        const sent = await this.sendReport(project, link, report)
        if (!this.current(project, link) || sent === false) return
        if (sent === 'retry') {
          await delay(retryDelayMs, undefined, { signal: project.lifetime.signal, ref: false }).catch(() => {})
          retryDelayMs = Math.min(retryDelayMs * 2, 30_000)
          continue
        }
        retryDelayMs = 1000
        link.pending.shift()
        if (report.wait) {
          const kinds = link.reportedWaits?.turnId === report.turnId ? link.reportedWaits.kinds : []
          link.reportedWaits = { turnId: report.turnId, kinds: [...kinds, report.wait] }
        } else if (!isEarlier(report.turnStartedAt, link.lastReportedTurnStartedAt)) {
          link.lastReportedTurnId = report.turnId
          link.lastReportedTurnStartedAt = report.turnStartedAt
        }
        this.store.save()
      }
    })().finally(() => {
      const again = state.deliverAgain
      state.delivering = false
      state.deliverAgain = false
      if (again) this.deliver(link)
      this.onConnectionNeedsChanged?.()
    })
  }

  private async sendBatchedReports(
    project: ProjectConnection,
    parent: LinkedChatRef,
    entries: Array<{ link: StoredLinkedChat; report: ChatReport }>
  ): Promise<boolean | 'retry'> {
    const parentOk = await this.checkParent(project, parent)
    if (parentOk !== true) return parentOk
    if (this.primary(parent.projectId) !== project) return false
    const notificationId = JSON.stringify(['batch', ...entries.map(e => e.report.notificationId).sort()])
    const status: LinkedChatOutcome = entries.some(e => e.report.status === 'failed')
      ? 'failed'
      : entries.some(e => e.report.status === 'completed')
        ? 'completed'
        : 'stopped'
    const summary = entries.map(e => e.report.summary).join(' ')
    const combinedResult = formatBatch(entries.map(({ link, report }) => ({ ...link.child, result: report.result })))
    try {
      await project.connection.request('turn/notify', {
        threadId: parent.threadId,
        notificationId,
        refId: entries[0].link.child.threadId,
        label: `${entries.length} chats finished`,
        status,
        summary,
        ...(combinedResult ? { result: combinedResult } : {})
      })
      return true
    } catch (error) {
      if (this.primary(parent.projectId) === project && isThreadNotFound(error)) this.remove(parent)
      return isTransientDeliveryError(error) ? 'retry' : false
    }
  }

  private async sendReport(project: ProjectConnection, link: StoredLinkedChat, report: ChatReport): Promise<boolean | 'retry'> {
    const parent = await this.checkParent(project, link.parent)
    if (parent !== true) return parent
    if (!this.current(project, link)) return false
    try {
      await project.connection.request('turn/notify', {
        threadId: link.parent.threadId,
        notificationId: report.notificationId,
        refId: link.child.threadId,
        label: link.child.title,
        project: link.child.projectName,
        status: report.status,
        summary: report.summary,
        ...(report.result ? { result: report.result } : {}),
        ...(report.wake === false ? { wake: false } : {})
      })
      return true
    } catch (error) {
      if (this.current(project, link) && isThreadNotFound(error)) this.remove(link.parent)
      return isTransientDeliveryError(error) ? 'retry' : false
    }
  }

  private checkParent(project: ProjectConnection, parent: LinkedChatRef): Promise<boolean | 'retry'> {
    const key = linkedChatRefKey(parent)
    const existing = project.parentChecks.get(key)
    if (existing) return existing
    const stillCurrent = () => this.primary(parent.projectId) === project
    const check = (async (): Promise<boolean | 'retry'> => {
      try {
        const { thread } = await project.connection.request<ThreadHeaderResult>('thread/read', { threadId: parent.threadId })
        if (!stillCurrent()) return false
        if (thread?.status !== 'archived') return true
        this.archive(parent)
      } catch (error) {
        if (!stillCurrent()) return false
        if (isThreadNotFound(error)) this.remove(parent)
        else if (isTransientDeliveryError(error)) return 'retry'
      }
      return false
    })()
    project.parentChecks.set(key, check)
    void check.then(result => {
      if (result !== true) project.parentChecks.delete(key)
    })
    return check
  }

  private rename(link: StoredLinkedChat, displayName: string | null | undefined): void {
    if (!displayName || link.child.title === displayName) return
    link.child.title = displayName
    this.store.save()
  }

  private remove(ref: LinkedChatRef): void {
    this.stopObserving(ref)
    if (this.store.remove(ref)) this.onConnectionNeedsChanged?.()
  }

  private archive(ref: LinkedChatRef): void {
    this.stopObserving(ref)
    if (this.store.archive(ref)) this.onConnectionNeedsChanged?.()
  }

  private unarchive(ref: LinkedChatRef): void {
    for (const link of this.store.unarchive(ref)) {
      link.pending = link.pending.filter(report => report.status !== 'stopped' && report.wait === undefined)
      this.observation(link).stoppedByArchive = true
      this.track(link)
    }
  }

  private stopObserving(ref: LinkedChatRef): void {
    const refKey = linkedChatRefKey(ref)
    for (const link of this.store.all()) {
      if (linkedChatRefKey(link.parent) === refKey || linkedChatRefKey(link.child) === refKey) {
        this.clearPendingWaits(link)
      }
    }
    this.clearCompletionBatch(ref)
    this.primary(ref.projectId)?.parentChecks.delete(refKey)
  }
}

function isWaitStillActive(runtime: RuntimeSnapshot | undefined, turnId: string, kind: LinkedChatRequest): boolean {
  if (!runtime) return false
  if (kind === 'approval') return runtime.waitingOnApproval === true && runtime.activeTurnId === turnId
  if (kind === 'input') return runtime.waitingOnInput === true && runtime.activeTurnId === turnId
  return runtime.waitingOnPlanConfirmation === true
}

function sameChat(left: LinkedChatRef, right: LinkedChatRef): boolean {
  return left.threadId === right.threadId && left.projectId === right.projectId
}

function holdsChild(link: StoredLinkedChat): boolean {
  return link.status === 'running' || (link.status === 'waitingForInput' && link.waitingFor !== 'question') || (link.backgroundTerminals ?? 0) > 0
}

interface TerminalSnapshot {
  threadId?: string
  status?: string
  isBackground?: boolean
}

function isMethodNotFound(error: unknown): boolean {
  return readAppServerErrorFields(error).rpcCode === -32601
}

function personDrove(link: StoredLinkedChat, turn: LinkedTurn): boolean {
  return !link.followed && personTookPart(turn)
}

function describeBackgroundTerminals(count: number | undefined): string {
  if (!count) return ''
  return ` It still has ${count} background terminal${count === 1 ? '' : 's'} running.`
}

function isThreadNotFound(error: unknown): boolean {
  const { rpcCode, data } = readAppServerErrorFields(error)
  return data?.code === 'ThreadNotFound' || rpcCode === -32010
}

function isTransientDeliveryError(error: unknown): boolean {
  const { code, rpcCode } = readAppServerErrorFields(error)
  return code === 'requestTimeout' || rpcCode === -32001
}

function isBatchable(report: ChatReport): boolean {
  return report.status !== 'waitingForInput' && report.wake !== false
}

/** The person saw this Turn in the chat, so its report does not wake the parent. */
function seenByPerson(report: ChatReport): ChatReport {
  return { ...report, wake: false, summary: `${report.summary} The person was working in this chat and has already seen this.` }
}

function describeChat(link: StoredLinkedChat): string {
  return `Chat "${link.child.title}" in "${link.child.projectName}"`
}

function reportId(link: StoredLinkedChat, turnId: string, wait?: LinkedChatRequest): string {
  return JSON.stringify(wait ? [link.child.threadId, turnId, wait] : [link.child.threadId, turnId])
}

function isEarlier(left?: string, right?: string): boolean {
  return !!left && !!right && Date.parse(left) < Date.parse(right)
}

function terminalStatus(turn: LinkedTurn): LinkedChatOutcome | undefined {
  switch (turn.status) {
    case 'completed': return 'completed'
    case 'failed': return 'failed'
    case 'cancelled': return 'stopped'
    default: return undefined
  }
}
