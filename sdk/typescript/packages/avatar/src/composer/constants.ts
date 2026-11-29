import { clipDuration } from '../motionClips.js'

export const MASCOT_SIZE = 58
export const MASCOT_SCALE = 0.75
export const MASCOT_HIDDEN_RATIO = 0.06
export const MASCOT_RAISE = 3
export const MASCOT_SLEEP_AFTER_MS = 90_000
export const MASCOT_WAVE_DURATION_MS = 1_600
export const MASCOT_WAVE_SETTLE_MS = 400
export const MASCOT_SIGN_WAVE_AFTER_MS = 20_000
export const MASCOT_ACTIVE_IDLE_MIN_MS = 35_000
export const MASCOT_ACTIVE_IDLE_JITTER_MS = 30_000
export const MASCOT_ACTIVE_IDLE_ACTIVITY_THROTTLE_MS = 500

export type MascotIdleFidget = 'look-around' | 'step' | 'sway'
export type MascotActiveIdleMotion = 'hop' | 'rocket' | 'hover' | MascotIdleFidget
export type MascotActiveIdlePhase = 'outbound' | 'away' | 'inbound'
export type MascotIdleDirection = 'left' | 'right'
export const MASCOT_ACTIVE_IDLE_MOTIONS: readonly MascotActiveIdleMotion[] = ['hop', 'rocket', 'hover']
export const MASCOT_IDLE_FIDGETS: readonly MascotIdleFidget[] = ['look-around', 'step', 'sway']
export const isMascotIdleFidget = (motion: MascotActiveIdleMotion): motion is MascotIdleFidget => (MASCOT_IDLE_FIDGETS as readonly string[]).includes(motion)

export interface MascotActiveIdleState {
  motion: MascotActiveIdleMotion
  phase: MascotActiveIdlePhase
}

export interface MascotActiveIdle extends MascotActiveIdleState {
  /** Where the trip heads; the inbound leg travels the other way. */
  direction: MascotIdleDirection
  travel: MascotIdleDirection
}

export interface MascotActiveIdlePlan {
  direction?: MascotIdleDirection
  motions?: readonly MascotActiveIdleMotion[]
}

export interface MascotProfileTransition {
  fromAccent: string
  toAccent: string
}

export const MASCOT_PROFILE_TRANSITION_SWAP_MS = 620
export const MASCOT_PROFILE_TRANSITION_DURATION_MS = 1240

export const MASCOT_ACTIVE_IDLE_TRAVEL_MS: Record<MascotActiveIdleMotion, number> = {
  hop: 2400,
  rocket: 1800,
  hover: 1800,
  'look-around': 0,
  step: 0,
  sway: 0
}

export const MASCOT_ACTIVE_IDLE_HOLD_MS: Record<MascotActiveIdleMotion, number> = {
  hop: 1400,
  rocket: 1400,
  hover: 2800,
  'look-around': clipDuration('look-around'),
  step: clipDuration('step'),
  sway: clipDuration('sway')
}

const MOTION_WEIGHT: Record<MascotActiveIdleMotion, number> = {
  hop: 0.4,
  rocket: 0.16,
  hover: 0.06,
  'look-around': 0.16,
  step: 0.12,
  sway: 0.1
}

export function pickMascotActiveIdle(
  random: number,
  previous: MascotActiveIdleMotion | null,
  allowed: readonly MascotActiveIdleMotion[] = MASCOT_ACTIVE_IDLE_MOTIONS
): MascotActiveIdleMotion {
  const order = (Object.keys(MOTION_WEIGHT) as MascotActiveIdleMotion[]).filter((motion) => allowed.includes(motion))
  const pool = order.length > 1 ? order.filter((motion) => motion !== previous) : order
  const total = pool.reduce((sum, motion) => sum + MOTION_WEIGHT[motion], 0)
  let pick = random * total
  return pool.find((motion) => (pick -= MOTION_WEIGHT[motion]) < 0) ?? pool[pool.length - 1]
}

export const MASCOT_SPARKLES = Array.from({ length: 7 }, (_, i) => {
  const angle = ((-150 + i * 40) * Math.PI) / 180
  const radius = 26 + (i % 3) * 9
  return {
    dx: `${(Math.cos(angle) * radius).toFixed(1)}px`,
    dy: `${(Math.sin(angle) * radius - 8).toFixed(1)}px`,
    delay: `${i * 40}ms`
  }
})

export function prefersReducedMotion(): boolean {
  const configuredPreference =
    typeof document !== 'undefined' ? document.documentElement.dataset.reduceMotion : undefined
  if (configuredPreference === 'on') return true
  if (configuredPreference === 'off') return false

  return typeof window !== 'undefined' && typeof window.matchMedia === 'function'
    ? window.matchMedia('(prefers-reduced-motion: reduce)')?.matches ?? false
    : false
}

export function mascotNameKey(name?: string): string {
  return name?.trim().normalize('NFC') ?? ''
}

/** The suit-up spin is edge-on at this point, so a host swaps the outfit here. */
export const MASCOT_OUTFIT_SWAP_MS = 330
export const MASCOT_OUTFIT_DURATION_MS = 960
