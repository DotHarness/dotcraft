import { forgeRefUrl, sameForgeRepo, type ForgeRefTarget } from '../../shared/forgeReferences'
import {
  DEFAULT_AUTO_FIX_REACH,
  type AutoFixProgress,
  type AutoFixReach,
  type AutoFixView,
  type AutoFixViews
} from '../../shared/pullRequestAutoFix'
import { DESKTOP_TURN_TRIGGERS } from '../../shared/turnTriggers'
import { sameFilePath } from '../../shared/workspaceProjectKey'
import type { PullSnapshot, PullSnapshotResult } from '../pullSnapshot'
import type { PullRepository, PullThread } from '../threadPulls/repositories'
import { addReported, autoFixAvailability, newFindings, startReport, type PullFindings } from './pullFindings'
import { readWatchingChat, updateWatchFromChat, type ChatState, type PullWatchConnection } from './pullWatchChat'
import { createPullWatchEvent } from './pullWatchEvent'
import { PullWatchStore, type PullWatch, type PullWatchChat } from './pullWatchStore'

export const DEFAULT_POLL_INTERVAL_MS = 60_000
export const DEFAULT_AWAY_POLL_INTERVAL_MS = 300_000
export const DEFAULT_CHECK_SETTLE_MS = 300_000
export const DEFAULT_CONFLICT_RETRY_MS = 5_000
const MAX_BACKOFF_MS = 15 * 60_000

export interface PullWatchAttention {
  watch: PullWatch
  progress: Extract<AutoFixProgress, { state: 'waiting' | 'paused' }>
}

export interface DesktopPullWatchesOptions {
  filePath: string | null
  readSnapshot: (target: ForgeRefTarget) => Promise<PullSnapshotResult>
  readRepositories?: (chat: PullWatchChat, thread: PullThread) => Promise<PullRepository[]>
  onChanged?: () => void
  onEnabled?: (watch: PullWatch) => void
  onAttention?: (attention: PullWatchAttention) => void
  openLocalProject?: (workspacePath: string) => Promise<PullWatchConnection | null>
  isFocused?: () => boolean
  now?: () => number
  pollIntervalMs?: number
  awayPollIntervalMs?: number
  checkSettleMs?: number
  conflictRetryMs?: number
}

interface WatchRuntime {
  checking: boolean
  checkAgain: boolean
  backoffMs: number
  timer: ReturnType<typeof setTimeout> | null
  pendingChecksCommit?: string
  pendingChecksSince?: number
  conflictCommit?: string
  conflictSeenAt?: number
  conflictConfirmed?: boolean
}

function sameProgress(a: AutoFixProgress, b: AutoFixProgress): boolean {
  if (a.state !== b.state) return false
  return ('reason' in a ? a.reason : undefined) === ('reason' in b ? b.reason : undefined)
}

function hasSiblingPendingCheck(snapshot: PullSnapshot, failedChecks: PullSnapshot['checks']): boolean {
  const pending = snapshot.checks.filter(check => check.state === 'pending')
  if (pending.length === 0) return false
  return failedChecks.some(failed =>
    failed.group ? pending.some(check => check.group === failed.group) : true
  )
}

function hasUnresolvedCheckOrConflict(snapshot: PullSnapshot): boolean {
  return snapshot.conflict === true || snapshot.checks.some(check => check.state === 'failed')
}

function initialProgress(snapshot: PullSnapshot): AutoFixProgress {
  if (snapshot.checks.some(check => check.state === 'failed') || snapshot.conflict === true) return { state: 'fixing' }
  if (snapshot.checks.some(check => check.state === 'pending') || snapshot.conflict === null) return { state: 'checking' }
  return { state: 'passing' }
}

export class DesktopPullWatches {
  private readonly store: PullWatchStore
  private readonly connections = new Map<string, Set<PullWatchConnection>>()
  private readonly chatChecks = new Map<string, Promise<void>>()
  private readonly runtimes = new WeakMap<PullWatch, WatchRuntime>()
  private readonly now: () => number
  private readonly pollIntervalMs: number
  private readonly awayPollIntervalMs: number
  private readonly checkSettleMs: number
  private readonly conflictRetryMs: number
  private disposed = false

  constructor(private readonly options: DesktopPullWatchesOptions) {
    this.store = new PullWatchStore(options.filePath)
    this.now = options.now ?? Date.now
    this.pollIntervalMs = options.pollIntervalMs ?? DEFAULT_POLL_INTERVAL_MS
    this.awayPollIntervalMs = options.awayPollIntervalMs ?? DEFAULT_AWAY_POLL_INTERVAL_MS
    this.checkSettleMs = options.checkSettleMs ?? DEFAULT_CHECK_SETTLE_MS
    this.conflictRetryMs = options.conflictRetryMs ?? DEFAULT_CONFLICT_RETRY_MS
  }

  start(): void {
    if (this.disposed) return
    for (const watch of this.store.all()) {
      this.scheduleCheck(watch, 0)
    }
  }

  dispose(): void {
    this.disposed = true
    for (const watch of this.store.all()) this.clearTimer(watch)
    this.connections.clear()
  }

  listWatches(): readonly PullWatch[] {
    return this.store.all()
  }

  watchesForThread(threadId: string): PullWatch[] {
    return this.store.all().filter(watch => watch.chat.threadId === threadId)
  }

  watchForPull(pull: ForgeRefTarget): PullWatch | undefined {
    return this.store.forPull(pull)
  }

  getViews(): AutoFixViews {
    const views: AutoFixViews = {}
    for (const { chat, pull, progress } of this.store.all()) {
      const watches = views[chat.threadId] ??= []
      watches.push({ pull, progress })
    }
    return views
  }

  async inspectPull(threadId: string, pull: ForgeRefTarget): Promise<AutoFixView | null> {
    const watch = this.watchForPull(pull)
    if (watch?.chat.threadId === threadId) return { kind: 'on', progress: watch.progress }
    if (watch) return { kind: 'elsewhere', chatTitle: watch.chat.title }
    const result = await this.options.readSnapshot(pull)
    if (result.status !== 'ready') return null
    const availability = autoFixAvailability(result.snapshot)
    if (availability === 'notYours') return null
    if (availability === 'fork' || availability === 'noPush') return { kind: 'unavailable', reason: availability }
    return { kind: 'off' }
  }

  connected(connection: PullWatchConnection): void {
    let set = this.connections.get(connection.projectId)
    if (!set) {
      set = new Set()
      this.connections.set(connection.projectId, set)
    }
    set.add(connection)
    for (const watch of this.store.all()) {
      if (watch.chat.projectId === connection.projectId) this.scheduleCheck(watch, 0)
    }
  }

  disconnected(connection: PullWatchConnection): void {
    const set = this.connections.get(connection.projectId)
    if (!set) return
    set.delete(connection)
    if (set.size === 0) this.connections.delete(connection.projectId)
  }

  holdsConnection(connection: PullWatchConnection): boolean {
    return this.store.all().some(watch => {
      if (watch.chat.projectId !== connection.projectId) return false
      const rt = this.runtimes.get(watch)
      return rt?.checking === true || watch.event !== undefined
    })
  }

  needsProjectConnection(projectId: string): boolean {
    return this.store.all().some(watch => watch.chat.projectId === projectId && !watch.chat.remote)
  }

  handleWindowFocused(): void {
    if (this.disposed) return
    for (const watch of this.store.all()) {
      this.scheduleCheck(watch, 0)
    }
  }

  handleNotification(connection: PullWatchConnection, method: string, params: unknown): void {
    if (this.disposed || !params || typeof params !== 'object') return
    const notification = params as { threadId?: string; turn?: { threadId?: string } }
    const threadId = notification.threadId ?? notification.turn?.threadId
    if (!threadId) return
    const watches = this.watchesForThread(threadId).filter(watch => watch.chat.projectId === connection.projectId)
    if (!watches.length) return
    if (method === 'thread/archived' || method === 'thread/deleted') {
      this.removeWatches(...watches)
    } else if (method === 'turn/completed' || method === 'turn/failed' || method === 'turn/cancelled' || method === 'turn/started') {
      for (const watch of watches) this.scheduleCheck(watch, 0)
    }
  }

  async enable(params: {
    chat: PullWatchChat
    pull: ForgeRefTarget
    reach?: AutoFixReach
    connection?: PullWatchConnection
  }): Promise<PullWatch> {
    const connection = params.connection ?? this.connectionFor(params.chat.projectId)
    let seenTurnId: string | undefined
    let title = params.chat.title
    if (connection) {
      const chatRead = await readWatchingChat(connection, {
        chat: params.chat,
        url: forgeRefUrl(params.pull),
        seenTurnId: undefined,
        event: undefined
      })
      if (chatRead.status === 'gone') throw new Error('This chat is archived or no longer exists.')
      if (chatRead.status === 'unsupported') throw new Error('Only ordinary chats can watch a pull request.')
      seenTurnId = chatRead.chat.endedTurnId
      title = chatRead.chat.title
    }

    const result = await this.options.readSnapshot(params.pull)
    if (result.status === 'ended') throw new Error('This pull request is already closed or merged.')
    if (result.status === 'error') {
      throw new Error(
        result.error === 'notInstalled' || result.error === 'auth'
          ? 'Sign in to the forge CLI before turning on Auto-fix.'
          : 'Could not read this pull request from the forge.'
      )
    }
    const availability = autoFixAvailability(result.snapshot)
    if (availability === 'notYours') throw new Error('Only pull requests you opened can use Auto-fix.')
    if (availability === 'fork') throw new Error('Pull requests from a fork cannot use Auto-fix.')
    if (availability === 'noPush') throw new Error("You cannot push to this pull request's branch.")

    const previousOnPull = this.watchForPull(params.pull)
    if (previousOnPull?.chat.threadId === params.chat.threadId) {
      previousOnPull.chat = { ...params.chat, title }
      previousOnPull.reach = params.reach ?? previousOnPull.reach
      this.store.save()
      this.options.onChanged?.()
      await this.checkWatch(previousOnPull)
      return previousOnPull
    }
    if (previousOnPull) this.clearTimer(previousOnPull)

    const watch: PullWatch = {
      chat: { ...params.chat, title },
      pull: { ...params.pull },
      url: forgeRefUrl(params.pull),
      reach: params.reach ?? DEFAULT_AUTO_FIX_REACH,
      startedAt: new Date(this.now()).toISOString(),
      progress: initialProgress(result.snapshot),
      reported: startReport(result.snapshot),
      ...(seenTurnId ? { seenTurnId } : {})
    }
    this.store.set(watch)
    this.options.onEnabled?.(watch)
    this.options.onChanged?.()
    await this.checkWatch(watch)
    return watch
  }

  disable(threadId: string, pull: ForgeRefTarget): boolean {
    const watch = this.watchForPull(pull)
    if (watch?.chat.threadId !== threadId) return false
    this.removeWatches(watch)
    return true
  }

  setReach(threadId: string, pull: ForgeRefTarget, reach: AutoFixReach): PullWatch | null {
    const watch = this.watchForPull(pull)
    if (watch?.chat.threadId !== threadId) return null
    if (watch.reach !== reach) {
      watch.reach = reach
      this.store.save()
      this.options.onChanged?.()
    }
    return watch
  }

  async checkWatch(watch: PullWatch): Promise<void> {
    if (this.disposed || !this.store.has(watch)) return
    const rt = this.runtimeFor(watch)
    if (rt.checking) {
      rt.checkAgain = true
      return
    }
    rt.checking = true
    this.clearTimer(watch)
    let nextDelayMs: number | null = null
    try {
      nextDelayMs = await this.runCheck(watch, rt)
    } catch (error) {
      console.warn('[pullWatches] check failed', error)
      rt.backoffMs = rt.backoffMs > 0 ? Math.min(rt.backoffMs * 2, MAX_BACKOFF_MS) : this.pollIntervalMs
      nextDelayMs = rt.backoffMs
    } finally {
      rt.checking = false
      if (!this.disposed && this.store.has(watch)) {
        if (rt.checkAgain) {
          rt.checkAgain = false
          this.scheduleCheck(watch, 0)
        } else {
          this.scheduleCheck(watch, nextDelayMs ?? this.basePollIntervalMs())
        }
      }
    }
  }

  private async runCheck(watch: PullWatch, rt: WatchRuntime): Promise<number | null> {
    const result = await this.options.readSnapshot(watch.pull)
    if (!this.store.has(watch)) return null

    if (result.status === 'ended') {
      this.removeWatches(watch)
      return null
    }
    if (result.status === 'error') {
      rt.backoffMs = rt.backoffMs > 0 ? Math.min(rt.backoffMs * 2, MAX_BACKOFF_MS) : this.pollIntervalMs * 2
      if (result.error === 'notInstalled' || result.error === 'auth') {
        this.applyProgress(watch, { state: 'paused', reason: 'signedOut' })
      }
      return rt.backoffMs
    }

    rt.backoffMs = 0
    const { snapshot } = result
    const availability = autoFixAvailability(snapshot)
    if (availability === 'notYours' || availability === 'fork') {
      this.removeWatches(watch)
      return null
    }
    if (availability === 'noPush') {
      this.applyProgress(watch, { state: 'paused', reason: 'noPush' })
      return null
    }

    if (watch.waiting && watch.waiting.commit !== snapshot.commit) {
      watch.waiting = undefined
    }

    let connection = this.connectionFor(watch.chat.projectId)
    const findings = newFindings(snapshot, watch.reported)
    if (!connection && !watch.chat.remote && findings && !watch.waiting && this.options.openLocalProject) {
      connection = (await this.options.openLocalProject(watch.chat.workspacePath)) ?? undefined
      if (!this.store.has(watch)) return null
    }

    if (!connection) {
      const next = this.deriveProgress(watch, snapshot, null, findings)
      this.applyProgress(watch, next)
      return null
    }

    // One check per chat at a time, so a watch cannot read the chat as idle while another starts its Turn.
    const { threadId } = watch.chat
    const previous = this.chatChecks.get(threadId)
    const gate = Promise.withResolvers<void>()
    this.chatChecks.set(threadId, gate.promise)
    try {
      await previous
      if (this.disposed || !this.store.has(watch)) return null
      return await this.checkChat(connection, watch, rt, snapshot, findings)
    } finally {
      gate.resolve()
      if (this.chatChecks.get(threadId) === gate.promise) this.chatChecks.delete(threadId)
    }
  }

  private async checkChat(
    connection: PullWatchConnection,
    watch: PullWatch,
    rt: WatchRuntime,
    snapshot: PullSnapshot,
    findings: PullFindings | null
  ): Promise<number | null> {
    const chatRead = await readWatchingChat(connection, watch)
    if (this.disposed || !this.store.has(watch)) return null
    if (chatRead.status === 'gone' || chatRead.status === 'unsupported') {
      this.removeWatches(watch)
      return null
    }
    const { chat } = chatRead
    updateWatchFromChat(watch, chat, snapshot.commit, Boolean(findings), this.now())
    if (snapshot.conflict === false) watch.reported.conflict = false

    const pending = !watch.waiting && !watch.event && !chat.eventQueued ? findings : null
    const holdDelayMs = pending && this.checkDeliveryHold(rt, snapshot, pending)
    if (pending && holdDelayMs === null && chat.free) {
      if (this.options.readRepositories) {
        const repositories = await this.options.readRepositories(watch.chat, chatRead.thread)
        if (this.disposed || !this.store.has(watch)) return null
        const { checkoutPath } = watch.chat
        if (!checkoutPath || !repositories.some(repository =>
          sameFilePath(repository.checkoutPath, checkoutPath) && sameForgeRepo(repository.repo, watch.pull)
        )) {
          this.applyProgress(watch, { state: 'waiting', reason: 'checkout' })
          return null
        }
      }
      await this.deliverFindings(connection, watch, pending)
      if (!this.store.has(watch)) return null
    }

    const next = this.deriveProgress(watch, snapshot, chat, findings, holdDelayMs !== null)
    this.applyProgress(watch, next)
    return holdDelayMs
  }

  private checkDeliveryHold(
    rt: WatchRuntime,
    snapshot: PullSnapshot,
    findings: PullFindings
  ): number | null {
    const now = this.now()
    let delay: number | null = null

    const holdChecks = findings.failedChecks.length > 0
      && !findings.conflict
      && findings.comments.length === 0
      && hasSiblingPendingCheck(snapshot, findings.failedChecks)
    if (holdChecks) {
      if (rt.pendingChecksCommit !== snapshot.commit) {
        rt.pendingChecksCommit = snapshot.commit
        rt.pendingChecksSince = now
      }
      const remaining = this.checkSettleMs - (now - (rt.pendingChecksSince ?? now))
      if (remaining > 0) delay = Math.min(remaining, this.basePollIntervalMs())
    } else if (rt.pendingChecksCommit === snapshot.commit) {
      rt.pendingChecksCommit = undefined
      rt.pendingChecksSince = undefined
    }

    if (findings.conflict) {
      if (rt.conflictCommit !== snapshot.commit) {
        rt.conflictCommit = snapshot.commit
        rt.conflictSeenAt = now
        rt.conflictConfirmed = false
      }
      if (!rt.conflictConfirmed) {
        const elapsed = now - (rt.conflictSeenAt ?? now)
        if (elapsed < this.conflictRetryMs) {
          const remaining = this.conflictRetryMs - elapsed
          delay = delay === null ? remaining : Math.min(delay, remaining)
        } else {
          rt.conflictConfirmed = true
        }
      }
    }

    return delay
  }

  private async deliverFindings(
    connection: PullWatchConnection,
    watch: PullWatch,
    findings: PullFindings
  ): Promise<void> {
    const { event, delivered } = createPullWatchEvent(watch, findings)
    const response = await connection.request<{ turn?: { id?: string }; queuedInput?: { id?: string } }>('turn/startOrEnqueue', {
      threadId: watch.chat.threadId,
      kickoff: true,
      turnTrigger: DESKTOP_TURN_TRIGGERS.pullRequestAutoFix,
      input: [{ type: 'text', text: event.text }]
    })
    watch.reported = addReported(watch.reported, delivered)
    watch.event = {
      id: event.id,
      sentAt: this.now(),
      ...(response?.turn?.id ? { turnId: response.turn.id } : {}),
      ...(response?.queuedInput?.id ? { queuedInputId: response.queuedInput.id } : {})
    }
  }

  private deriveProgress(
    watch: PullWatch,
    snapshot: PullSnapshot,
    chat: ChatState | null,
    findings: PullFindings | null,
    holding = false
  ): AutoFixProgress {
    if (watch.event || chat?.eventQueued) return { state: 'fixing' }
    if (chat && !chat.idle && chat.latest?.byPerson) return { state: 'fixing' }
    if (watch.waiting) return { state: 'waiting', reason: watch.waiting.reason }
    if (findings && watch.progress.state === 'waiting' && watch.progress.reason === 'checkout') return watch.progress
    if (holding) return { state: 'checking' }
    if (findings) return { state: 'fixing' }
    if (hasUnresolvedCheckOrConflict(snapshot)) return { state: 'waiting', reason: 'unresolved' }
    if (snapshot.checks.some(check => check.state === 'pending') || snapshot.conflict === null) return { state: 'checking' }
    return { state: 'passing' }
  }

  private applyProgress(watch: PullWatch, next: AutoFixProgress): void {
    const changed = !sameProgress(watch.progress, next)
    watch.progress = next
    this.store.save()
    if (changed) {
      this.options.onChanged?.()
      if ((next.state === 'waiting' && next.reason !== 'question') || next.state === 'paused') {
        this.options.onAttention?.({ watch, progress: next })
      }
    }
  }

  private clearTimer(watch: PullWatch): void {
    const rt = this.runtimes.get(watch)
    if (rt?.timer) {
      clearTimeout(rt.timer)
      rt.timer = null
    }
  }

  private removeWatches(...watches: PullWatch[]): void {
    for (const watch of watches) this.clearTimer(watch)
    this.store.remove(watches)
    this.options.onChanged?.()
  }

  private connectionFor(projectId: string): PullWatchConnection | undefined {
    const set = this.connections.get(projectId)
    if (!set || set.size === 0) return undefined
    return set.values().next().value
  }

  private runtimeFor(watch: PullWatch): WatchRuntime {
    let rt = this.runtimes.get(watch)
    if (!rt) {
      rt = { checking: false, checkAgain: false, backoffMs: 0, timer: null }
      this.runtimes.set(watch, rt)
    }
    return rt
  }

  private basePollIntervalMs(): number {
    return this.options.isFocused?.() === false ? this.awayPollIntervalMs : this.pollIntervalMs
  }

  private scheduleCheck(watch: PullWatch, delayMs: number): void {
    if (this.disposed || !this.store.has(watch)) return
    const rt = this.runtimeFor(watch)
    if (rt.timer) clearTimeout(rt.timer)
    rt.timer = setTimeout(() => {
      rt.timer = null
      void this.checkWatch(watch)
    }, Math.max(0, delayMs))
    rt.timer.unref?.()
  }
}
