import type {
  DesktopPluginHost,
  DesktopPluginLinkedChat,
  DesktopPluginRecentFinishedThreadDigest,
  DesktopPluginRunningThreadDigest
} from '@dotcraft/plugin'

export const CONDUCTOR_KEY = 'conductor'
export const SILENT_REPLY_TOKEN = 'DONT_NOTIFY'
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
  activeThreads: readonly DesktopPluginRunningThreadDigest[],
  linkedChats: readonly DesktopPluginLinkedChat[],
  conductorThreadId: string,
  recentFinished: readonly DesktopPluginRecentFinishedThreadDigest[] = []
): ConductorProactiveSignal {
  const linkedIds = new Set(linkedChats.map((chat) => chat.threadId))
  const activeIds = new Set(activeThreads.map((thread) => thread.id))
  const unfollowedActive = activeThreads
    .filter((thread) => thread.id !== conductorThreadId && !linkedIds.has(thread.id))
    .sort((a, b) => `${a.projectId}:${a.id}`.localeCompare(`${b.projectId}:${b.id}`))
  const unfollowedFinished = recentFinished
    .filter((thread) => thread.id !== conductorThreadId && !activeIds.has(thread.id) && !linkedIds.has(thread.id))
    .sort((a, b) => `${a.projectId}:${a.id}`.localeCompare(`${b.projectId}:${b.id}`))

  return {
    noteworthy: unfollowedActive.length > 0 || unfollowedFinished.length > 0,
    fingerprint: JSON.stringify({
      active: unfollowedActive.map((thread) => [thread.projectId, thread.id, thread.activeState, thread.waitingFor ?? '']),
      finished: unfollowedFinished.map((thread) => [thread.projectId, thread.id, thread.lastActiveAt])
    })
  }
}

export function buildConductorCheckInPrompt(locale: string, reason: ConductorCheckInReason): string {
  const arrival = reason === 'startup'
    ? 'The person opened DotCraft'
    : reason === 'resume'
      ? 'The person resumed the conductor'
      : 'The person returned to DotCraft after being away'
  return [
    `${arrival} (interface locale: ${locale}).`,
    'Check active chats across running projects with ListThreads (activeOnly: true) and follow the ones you do not follow yet with FollowThread, except chats marked stoppedFollowing.',
    'Also check recent unread completed chats in running projects with ListThreads and ReadThread as needed so newly finished work is not missed.',
    'Chats you already follow report on their own, so do not repeat what you have already told the person.',
    `If there is something new worth telling the person, reply concisely in ${locale} in 1-3 lines, listing chats waiting on the person first and summarizing completed, failed, or running updates.`,
    `If nothing new requires the person’s attention or warrants interrupting them, reply with exactly ${SILENT_REPLY_TOKEN}.`
  ].join(' ')
}

export interface ConductorProactiveController {
  start(): () => void
  runCheckIn(reason: ConductorCheckInReason): Promise<boolean>
}

export interface ConductorProactiveOptions {
  /** When this Desktop launch began, so the startup check runs once per launch rather than per activation. */
  readonly launchedAtMs?: number
}

export function createConductorProactiveController(
  host: DesktopPluginHost,
  options: ConductorProactiveOptions = {}
): ConductorProactiveController {
  const launchedAtMs = options.launchedAtMs ?? performance.timeOrigin
  let blurredAtMs: number | null = null
  let checkingIn = false
  let startupTimer: ReturnType<typeof setTimeout> | null = null
  let startupDone = false
  let stopped = false

  const lastCheckedAtMs = (): number => {
    const checkedAt = host.threads.findOwned(CONDUCTOR_KEY)?.lastCheckIn?.checkedAt
    const parsed = checkedAt ? Date.parse(checkedAt) : Number.NaN
    return Number.isFinite(parsed) ? parsed : 0
  }

  const clearStartupTimer = (): void => {
    if (startupTimer != null) {
      clearTimeout(startupTimer)
      startupTimer = null
    }
  }

  const runCheckIn = async (reason: ConductorCheckInReason): Promise<boolean> => {
    if (stopped || checkingIn) return false
    const conductor = host.threads.findOwned(CONDUCTOR_KEY)
    if (!conductor || conductor.paused) return false
    const now = Date.now()
    const checkedAtMs = lastCheckedAtMs()
    if (reason === 'return' && checkedAtMs > 0 && now - checkedAtMs < CHECKIN_COOLDOWN_MS) return false

    checkingIn = true
    try {
      const sinceMs = checkedAtMs > 0 ? checkedAtMs : now - RECENT_FINISHED_LOOKBACK_MS
      const [linkedChats, running] = await Promise.all([
        host.threads.linked(conductor.threadId),
        host.threads.listRunningThreads({ excludeThreadId: conductor.threadId, finishedSinceMs: sinceMs })
      ])
      const signal = buildConductorProactiveSignal(
        running.activeThreads,
        linkedChats,
        conductor.threadId,
        running.recentFinished
      )
      if (!signal.noteworthy || signal.fingerprint === conductor.lastCheckIn?.fingerprint) {
        await host.threads.recordCheckIn(CONDUCTOR_KEY, signal.fingerprint)
        return false
      }

      const result = await host.threads.startBackgroundCheckIn({
        key: CONDUCTOR_KEY,
        prompt: buildConductorCheckInPrompt(host.environment.locale, reason),
        requireExistingTurns: true,
        notificationTitle: 'Conductor'
      })
      if (!result.started) return false
      await host.threads.recordCheckIn(CONDUCTOR_KEY, signal.fingerprint)
      return true
    } catch {
      return false
    } finally {
      checkingIn = false
    }
  }

  const scheduleStartupCheckIn = (): void => {
    if (stopped || startupDone || Date.now() > launchedAtMs + STARTUP_WINDOW_MS) return
    if (!host.threads.findOwned(CONDUCTOR_KEY) || lastCheckedAtMs() >= launchedAtMs) return
    clearStartupTimer()
    startupTimer = setTimeout(() => {
      startupTimer = null
      startupDone = true
      void runCheckIn('startup')
    }, STARTUP_SETTLE_MS)
  }

  const start = (): (() => void) => {
    stopped = false

    const stopProjectConnected = host.workspaces.onProjectConnected(() => {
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
        void runCheckIn('return')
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
