import type { LinkedChatSummary } from '../../../shared/linkedChats'
import { normalizeLocale } from '../../../shared/locales'
import { isAllProjectsConductor, isConductorRecord, type OwnedThreadRecord, type RecentFinishedThreadDigest, type RunningThreadDigest } from '../../../shared/ownedThreads'
import { loadLinkedChats } from '../../stores/linkedChatsStore'
import { useOwnedThreadsStore } from '../../stores/ownedThreadsStore'
import { findConductorByThread, recordConductorCheckIn } from './conductorThread'

export const AWAY_THRESHOLD_MS = 3 * 60 * 1000
export const CHECKIN_COOLDOWN_MS = 45 * 1000
export const STARTUP_SETTLE_MS = 1_500
export const STARTUP_WINDOW_MS = 30_000
const RECENT_FINISHED_LOOKBACK_MS = 30 * 60 * 1000

export type ConductorCheckInReason = 'startup' | 'return' | 'resume'

export interface ConductorProactiveSignal {
  noteworthy: boolean
  fingerprint: string
}

/** Followed chats report on their own, so only activity outside them makes a check-in noteworthy. */
export function buildConductorProactiveSignal(
  activeThreads: readonly RunningThreadDigest[],
  linkedChats: readonly Pick<LinkedChatSummary, 'threadId'>[],
  recentFinished: readonly RecentFinishedThreadDigest[] = []
): ConductorProactiveSignal {
  const linkedIds = new Set(linkedChats.map((chat) => chat.threadId))
  const activeIds = new Set(activeThreads.map((thread) => thread.id))
  const unfollowedActive = activeThreads
    .filter((thread) => !linkedIds.has(thread.id))
    .sort((a, b) => `${a.projectId}:${a.id}`.localeCompare(`${b.projectId}:${b.id}`))
  const unfollowedFinished = recentFinished
    .filter((thread) => !activeIds.has(thread.id) && !linkedIds.has(thread.id))
    .sort((a, b) => `${a.projectId}:${a.id}`.localeCompare(`${b.projectId}:${b.id}`))

  return {
    noteworthy: unfollowedActive.length > 0 || unfollowedFinished.length > 0,
    fingerprint: JSON.stringify({
      active: unfollowedActive.map((thread) => [thread.projectId, thread.id, thread.activeState, thread.waitingFor ?? '']),
      finished: unfollowedFinished.map((thread) => [thread.projectId, thread.id, thread.lastActiveAt])
    })
  }
}

function listConductors(): OwnedThreadRecord[] {
  return useOwnedThreadsStore.getState().records.filter((record) => isConductorRecord(record) && !record.archived)
}

function projectsCoveredBySpaces(conductors: readonly OwnedThreadRecord[]): string[] {
  return [...new Set(conductors.flatMap((record) => record.paused ? [] : record.scope?.projectIds ?? []))]
}

export function buildConductorCheckInPrompt(
  locale: string,
  reason: ConductorCheckInReason,
  coveredProjectIds: readonly string[] = []
): string {
  const arrival = reason === 'startup'
    ? 'The person opened DotCraft'
    : reason === 'resume'
      ? 'The person resumed the conductor'
      : 'The person returned to DotCraft after being away'
  return [
    `${arrival} (interface locale: ${locale}).`,
    'Check active chats, and recently completed unread ones, for news you have not told the person yet.',
    ...(coveredProjectIds.length > 0
      ? [`Leave out these projects, which their spaces check: ${coveredProjectIds.join(', ')}.`]
      : []),
    `If there is news, brief them in ${locale} in 1-3 lines, chats waiting on them first.`
  ].join(' ')
}

export interface ConductorProactiveController {
  start(): () => void
  runCheckIn(reason: ConductorCheckInReason, threadId: string): Promise<boolean>
}

export interface ConductorProactiveOptions {
  /** When this Desktop launch began, so the startup check runs once per launch rather than per renderer start. */
  readonly launchedAtMs?: number
}

export function createConductorProactiveController(
  options: ConductorProactiveOptions = {}
): ConductorProactiveController {
  const launchedAtMs = options.launchedAtMs ?? performance.timeOrigin
  let blurredAtMs: number | null = null
  const checkingIn = new Set<string>()
  let startupTimer: ReturnType<typeof setTimeout> | null = null
  let startupDone = false
  let stopped = false

  const lastCheckedAtMs = (conductor: OwnedThreadRecord): number => {
    const checkedAt = conductor.lastCheckIn?.checkedAt
    const parsed = checkedAt ? Date.parse(checkedAt) : Number.NaN
    return Number.isFinite(parsed) ? parsed : 0
  }

  const clearStartupTimer = (): void => {
    if (startupTimer != null) {
      clearTimeout(startupTimer)
      startupTimer = null
    }
  }

  const runCheckIn = async (reason: ConductorCheckInReason, threadId: string): Promise<boolean> => {
    if (stopped || checkingIn.has(threadId)) return false
    const conductor = findConductorByThread(threadId)
    if (!conductor || conductor.paused) return false
    const now = Date.now()
    const checkedAtMs = lastCheckedAtMs(conductor)
    if (reason === 'return' && checkedAtMs > 0 && now - checkedAtMs < CHECKIN_COOLDOWN_MS) return false

    checkingIn.add(threadId)
    try {
      const sinceMs = checkedAtMs > 0 ? checkedAtMs : now - RECENT_FINISHED_LOOKBACK_MS
      const conductors = listConductors()
      const projects = isAllProjectsConductor(conductor) ? undefined : conductor.scope?.projectIds
      const coveredProjectIds = projects ? [] : projectsCoveredBySpaces(conductors)
      const isOwnProject = ({ projectId }: { projectId: string }): boolean =>
        projects ? projects.includes(projectId) : !coveredProjectIds.includes(projectId)
      const [linkedChats, running] = await Promise.all([
        Promise.all(conductors.map((record) => loadLinkedChats(record.threadId))),
        window.api.threadTasks.listRunningThreads({ conductorThreadId: conductor.threadId, finishedSinceMs: sinceMs })
      ])
      const signal = buildConductorProactiveSignal(
        running.activeThreads.filter(isOwnProject),
        linkedChats.flat(),
        running.recentFinished.filter(isOwnProject)
      )
      if (!signal.noteworthy || signal.fingerprint === conductor.lastCheckIn?.fingerprint) {
        await recordConductorCheckIn(threadId, signal.fingerprint)
        return false
      }

      const result = await window.api.threadTasks.startOwnedCheckIn({
        threadId: conductor.threadId,
        prompt: buildConductorCheckInPrompt(normalizeLocale(document.documentElement.lang), reason, coveredProjectIds),
        requireExistingTurns: true,
        notificationTitle: conductor.title
      })
      if (!result.started) return false
      await recordConductorCheckIn(threadId, signal.fingerprint)
      return true
    } catch {
      return false
    } finally {
      checkingIn.delete(threadId)
    }
  }

  const conductorsToStart = (): OwnedThreadRecord[] =>
    listConductors().filter((record) => lastCheckedAtMs(record) < launchedAtMs)

  const scheduleStartupCheckIn = (): void => {
    if (stopped || startupDone || Date.now() > launchedAtMs + STARTUP_WINDOW_MS) return
    if (conductorsToStart().length === 0) return
    clearStartupTimer()
    startupTimer = setTimeout(() => {
      startupTimer = null
      startupDone = true
      for (const { threadId } of conductorsToStart()) void runCheckIn('startup', threadId)
    }, STARTUP_SETTLE_MS)
  }

  const start = (): (() => void) => {
    stopped = false

    const stopProjectConnected = window.api.threadTasks.onProjectConnected(() => {
      scheduleStartupCheckIn()
    })
    scheduleStartupCheckIn()

    const onBlur = (): void => {
      blurredAtMs = Date.now()
    }
    const onFocus = (): void => {
      const awayMs = blurredAtMs == null ? 0 : Date.now() - blurredAtMs
      blurredAtMs = null
      if (awayMs >= AWAY_THRESHOLD_MS) {
        for (const { threadId } of listConductors()) void runCheckIn('return', threadId)
      }
    }
    window.addEventListener('blur', onBlur)
    window.addEventListener('focus', onFocus)

    return () => {
      stopped = true
      clearStartupTimer()
      stopProjectConnected()
      window.removeEventListener('blur', onBlur)
      window.removeEventListener('focus', onFocus)
    }
  }

  return { start, runCheckIn }
}

let active: ConductorProactiveController | null = null

export function startConductorProactive(): () => void {
  const controller = createConductorProactiveController()
  active = controller
  const stop = controller.start()
  return () => {
    stop()
    if (active === controller) active = null
  }
}

export function runConductorCheckIn(reason: ConductorCheckInReason, threadId: string): void {
  void active?.runCheckIn(reason, threadId)
}
