import type { PetPoint } from './desktopPet'

export const PET_RETURN_DURATION = 720
export const PET_HANDOFF_DURATION = 160
export const PET_HANDOFF_LEAD = 50
export interface PetReturnFrame extends PetPoint {
  scaleX: number
  scaleY: number
  rotation: number
  travel: number
}

export function samplePetReturn(start: PetPoint, end: PetPoint, progress: number): PetReturnFrame {
  const t = Math.max(0, Math.min(1, progress))
  const launch = 80 / PET_RETURN_DURATION
  const touchdown = 600 / PET_RETURN_DURATION
  if (t < launch) {
    const crouch = Math.sin(t / launch * Math.PI / 2)
    return { ...start, scaleX: 1 + 0.12 * crouch, scaleY: 1 - 0.14 * crouch, rotation: 0, travel: 0 }
  }
  if (t >= touchdown) {
    const settle = Math.sin((t - touchdown) / (1 - touchdown) * Math.PI)
    return { ...end, scaleX: 1 + 0.12 * settle, scaleY: 1 - 0.14 * settle, rotation: 0, travel: 1 }
  }
  const flight = (t - launch) / (touchdown - launch)
  const travel = flight * flight * (3 - 2 * flight)
  const height = Math.min(110, Math.max(36, Math.hypot(end.x - start.x, end.y - start.y) * 0.16))
  const release = Math.max(0, 1 - flight / 0.18)
  const stretch = Math.sin(Math.PI * flight)
  return {
    x: start.x + (end.x - start.x) * travel,
    y: start.y + (end.y - start.y) * travel - 4 * flight * (1 - flight) * height,
    scaleX: 1 + 0.12 * release - 0.04 * stretch,
    scaleY: 1 - 0.14 * release + 0.05 * stretch,
    rotation: Math.sign(end.x - start.x) * 5 * stretch,
    travel
  }
}

export interface PetSeatFrame extends PetPoint {
  scaleX: number
  scaleY: number
  rotation: number
  /** Downward exhaust, 0 to 1. */
  thrust: number
  /** Sideways exhaust, -1 (streaming left) to 1 (streaming right). */
  side: number
}
export interface PetSeatReturn {
  kind: 'hop' | 'flight'
  flight: number
  landing: number
  /** Evenly spaced over `flight`, as offsets from the seat in screen pixels. */
  frames: PetSeatFrame[]
  /** False when it rose onto the seat instead of coming down on it. */
  dropped: boolean
  /** Evenly spaced over `landing`. */
  settle: Pick<PetSeatFrame, 'scaleX' | 'scaleY'>[]
}

const HOP_FLIGHT = 260
const PET_SEAT_LANDING = 260

const clamp = (value: number, low: number, high: number): number => Math.max(low, Math.min(high, value))
const mix = (a: number, b: number, share: number): number => a + (b - a) * share
const smooth = (value: number): number => {
  const t = clamp(value, 0, 1)
  return t * t * (3 - 2 * t)
}

/** `from` is the release point as an offset from the seat, in screen pixels. */
export function planPetSeatReturn(from: PetPoint): PetSeatReturn {
  const hop = Math.hypot(from.x, from.y) < 40
  const frames = hop ? hopHome(from) : flyHome(from)
  const dropped = frames[frames.length - 2].y < 0
  return {
    kind: hop ? 'hop' : 'flight',
    flight: hop ? HOP_FLIGHT : Math.round((frames.length - 1) * FRAME * 1000),
    landing: PET_SEAT_LANDING,
    frames,
    dropped,
    settle: Array.from({ length: 13 }, (_, i) => settleScale(i / 12, hop ? 1 : dropped ? 0.75 : 0.35))
  }
}

const settleScale = (t: number, strength: number): Pick<PetSeatFrame, 'scaleX' | 'scaleY'> => {
  const keys = [[0, 0], [0.3, 1], [0.62, -0.35], [0.85, 0.1], [1, 0]]
  const next = keys.findIndex(([at]) => at >= t)
  const [a, va] = keys[Math.max(0, next - 1)], [b, vb] = keys[Math.max(0, next)]
  const squash = strength * (va + (vb - va) * smooth(b === a ? 1 : (t - a) / (b - a)))
  return { scaleX: 1 + 0.16 * squash, scaleY: 1 - 0.18 * squash }
}

function hopHome(from: PetPoint): PetSeatFrame[] {
  return Array.from({ length: 17 }, (_, i) => {
    const t = i / 16
    const arc = Math.sin(Math.PI * t)
    return {
      x: from.x * (1 - smooth(t)),
      y: from.y * (1 - smooth(t)) - 64 * t * (1 - t),
      rotation: clamp(-from.x / 14, -8, 8) * arc,
      scaleX: 1 - 0.04 * arc,
      scaleY: 1 + 0.06 * arc,
      thrust: 0,
      side: 0
    }
  })
}

const STEP = 1 / 240
const FRAME = 1 / 60
const FALL = 500
const FULL_PUSH = 1250
const DRAG = 0.7
const HOVER_THRUST = 0.5

/** Falls until the jets catch, builds up speed, then slows with the distance left. */
function flyHome(from: PetPoint): PetSeatFrame[] {
  const at = { ...from }
  const velocity = { x: 0, y: 0 }
  const push = { x: 0, y: 0 }
  const frames: PetSeatFrame[] = []
  const distance = Math.hypot(from.x, from.y)
  const sideways = Math.abs(from.x)
  const drop = clamp(distance / 260, 0.5, 1) * smooth(-from.y / 160)
  // The lower jet does the work. Side jets only join in on a long way home from above.
  const reach = smooth((sideways - 360) / 240) * smooth(-from.y / 160)
  // From above it arrives over the seat and drops. From lower down it skims in, or rises straight to the seat.
  const high = smooth(-from.y / 120)
  const approach = mix(Math.min(30, sideways * 0.15), clamp(distance * 0.35, 26, 52), high)
  const spread = mix(Math.max(40, sideways * 0.5), 36, high)
  for (let step = 0; step < 6 / STEP; step++) {
    const time = step * STEP
    const lit = smooth((time - 0.16) / 0.34)
    const power = smooth((time - 0.2) / 1.1)
    if (step % (FRAME / STEP) === 0) frames.push(flightFrame(at, velocity, push, time, lit, reach))
    if (Math.abs(at.y) < 1 && Math.abs(at.x) < 2) break

    const aside = Math.abs(at.x)
    const slant = Math.min(0, from.y + approach) * aside / Math.max(1, sideways)
    // Aims a little past the seat, so it arrives still moving.
    const past = (at.y < 0 ? 9 : -5) * (1 - smooth(aside / 24))
    const goalY = slant - approach * smooth((aside - 3) / spread) + past
    const limit = FULL_PUSH * (0.12 + 0.88 * power) * lit
    const pushX = clamp(-38 * at.x - 11 * velocity.x, -limit, limit)
    const pushY = clamp(38 * (goalY - at.y) - 11 * velocity.y, -limit, limit)
    const before = { ...velocity }
    velocity.x += pushX * STEP
    velocity.y += (pushY + FALL * drop * (1 - lit)) * STEP
    const left = Math.hypot(at.x, at.y)
    const slow = Math.min(1, (50 + 32 * Math.sqrt(left)) / Math.max(1, Math.hypot(velocity.x, velocity.y)))
    velocity.x *= slow
    velocity.y *= slow
    const blend = STEP / 0.06
    push.x += ((velocity.x - before.x) / STEP + DRAG * velocity.x - push.x) * blend
    push.y += ((velocity.y - before.y) / STEP - push.y) * blend
    at.x += velocity.x * STEP
    at.y += velocity.y * STEP
  }
  const last = frames.length - 1
  const miss = frames[last]
  return frames.map((frame, i) => {
    const fix = smooth((i - last + 12) / 12)
    return { ...frame, x: frame.x - miss.x * fix, y: frame.y - miss.y * fix }
  })
}

function flightFrame(at: PetPoint, velocity: PetPoint, push: PetPoint, time: number, lit: number, reach: number): PetSeatFrame {
  const cough = Math.max(0, Math.sin((time - 0.05) * Math.PI / 0.12)) * (time < 0.29 ? 0.55 : 0)
  const lift = clamp(Math.max(HOVER_THRUST - push.y / 900, Math.hypot(velocity.x, velocity.y) / 800), 0.4, 1)
  const stretch = clamp(-push.y / 900, 0, 1) * 0.06 * lit
  const aside = clamp(push.x / 900, -1, 1)
  return {
    x: at.x,
    y: at.y,
    rotation: aside * 13 * lit + Math.sin(time * 34) * 3.5 * (1 - lit) * Math.min(1, time / 0.1),
    scaleX: 1 - stretch * 0.7,
    scaleY: 1 + stretch,
    thrust: Math.max(cough * (1 - lit), lift * lit),
    side: -Math.sign(aside) * smooth((Math.abs(aside) - 0.4) / 0.5) * reach * lit
  }
}
