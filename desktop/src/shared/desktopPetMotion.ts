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

type PetSeatReturnKind = 'hop' | 'rocket' | 'drop'
export interface PetSeatReturn {
  kind: PetSeatReturnKind
  /** Offset from the seat at release, in screen pixels. */
  from: PetPoint
  flight: number
  landing: number
}
export interface PetSeatFrame extends PetPoint {
  scaleX: number
  scaleY: number
  rotation: number
  /** Downward exhaust, 0 to 1. */
  thrust: number
}

const PET_SEAT_LANDING = 260

export function planPetSeatReturn(from: PetPoint): PetSeatReturn {
  const distance = Math.hypot(from.x, from.y)
  const kind: PetSeatReturnKind = distance < 40 ? 'hop' : from.y < -24 && Math.abs(from.x) < 3 * -from.y ? 'drop' : 'rocket'
  const flight = kind === 'hop' ? 260
    : kind === 'drop' ? Math.round(Math.max(300, Math.min(520, 220 + Math.sqrt(-from.y) * 26)))
      : Math.round(Math.max(420, Math.min(600, 340 + distance * 1.1)))
  return { kind, from, flight, landing: PET_SEAT_LANDING }
}

const settleScale = (t: number): Pick<PetSeatFrame, 'scaleX' | 'scaleY'> => {
  const keys = [[0, 0], [0.3, 1], [0.62, -0.35], [0.85, 0.1], [1, 0]]
  const next = keys.findIndex(([at]) => at >= t)
  const [a, va] = keys[Math.max(0, next - 1)], [b, vb] = keys[Math.max(0, next)]
  const k = b === a ? 1 : (t - a) / (b - a)
  const squash = va + (vb - va) * k * k * (3 - 2 * k)
  return { scaleX: 1 + 0.16 * squash, scaleY: 1 - 0.18 * squash }
}

/** `progress` runs across flight then landing; the seat is the origin. */
export function samplePetSeatReturn(plan: PetSeatReturn, progress: number): PetSeatFrame {
  const total = plan.flight + plan.landing
  const time = Math.max(0, Math.min(1, progress)) * total
  if (time >= plan.flight) return { x: 0, y: 0, rotation: 0, thrust: 0, ...settleScale((time - plan.flight) / plan.landing) }
  const t = time / plan.flight
  const { x: x0, y: y0 } = plan.from
  const lean = Math.max(-8, Math.min(8, -x0 / 14))
  if (plan.kind === 'drop') {
    const fall = t * t
    const across = 1 - (1 - t) * (1 - t)
    const brake = Math.max(0, (t - 0.62) / 0.38)
    return { x: x0 * (1 - across), y: y0 * (1 - fall), rotation: lean * (1 - t), scaleX: 1 - 0.06 * fall, scaleY: 1 + 0.1 * fall * (1 - brake), thrust: brake > 0 ? Math.sin(brake * Math.PI) : 0 }
  }
  if (plan.kind === 'hop') {
    const ease = t * t * (3 - 2 * t)
    return { x: x0 * (1 - ease), y: y0 * (1 - ease) - 4 * t * (1 - t) * 16, rotation: lean * Math.sin(Math.PI * t), scaleX: 1 - 0.04 * Math.sin(Math.PI * t), scaleY: 1 + 0.06 * Math.sin(Math.PI * t), thrust: 0 }
  }
  const distance = Math.hypot(x0, y0)
  const peak = Math.min(y0, 0) - Math.max(28, Math.min(72, distance * 0.32))
  const ease = t < 0.5 ? 2 * t * t : 1 - 2 * (1 - t) * (1 - t)
  const u = 1 - ease
  const cx = x0 * 0.25
  return {
    x: u * u * x0 + 2 * u * ease * cx,
    y: u * u * y0 + 2 * u * ease * peak,
    rotation: lean * Math.sin(Math.PI * t),
    scaleX: 1 - 0.05 * Math.sin(Math.PI * t),
    scaleY: 1 + 0.07 * Math.sin(Math.PI * t),
    thrust: t < 0.08 ? t / 0.08 : t < 0.7 ? 1 : Math.max(0, 1 - (t - 0.7) / 0.22)
  }
}
