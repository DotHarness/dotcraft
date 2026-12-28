import type { PetPoint } from '../../../shared/desktopPet'
import { planPetSeatReturn } from '../../../shared/desktopPetMotion'

export interface PetSeatReturnPlayback {
  /** False when cancelled. */
  finished: Promise<boolean>
  cancel: () => void
}

/** Exhaust length and nozzle offset, in the character's own pixels. */
const PLUME = 48
const SIDE_NOZZLE = 20

/**
 * Flies `target`, a `.composer-mascot-trail` whose `::after` and `::before` are the lower and side exhaust, from `from` screen pixels off its seat back home.
 * `scale` is the rendered scale of its parent.
 */
export function playPetSeatReturn(
  target: HTMLElement,
  from: PetPoint,
  scale: number,
  onTouchdown?: () => void,
  timeScale = 1
): PetSeatReturnPlayback {
  const plan = planPetSeatReturn(from)
  const flightFrames: Keyframe[] = []
  const jetFrames: Keyframe[] = []
  const sideFrames: Keyframe[] = []
  plan.frames.forEach((frame, i) => {
    const offset = i / (plan.frames.length - 1)
    flightFrames.push({
      offset,
      translate: `${frame.x / scale}px ${frame.y / scale}px`,
      rotate: `${frame.rotation}deg`,
      scale: `${frame.scaleX} ${frame.scaleY}`
    })
    // Near the seat the plume shortens and spreads.
    const room = Math.min(1, Math.hypot(frame.x, frame.y) / scale / PLUME)
    const length = Math.min(0.5 + 0.5 * room, 0.25 + 0.75 * frame.thrust)
    jetFrames.push({ offset, opacity: frame.thrust, transform: `translateX(-50%) scale(${1 + 0.9 * frame.thrust * (1 - room)}, ${length})` })
    const direction = frame.side < 0 ? -1 : 1
    const force = Math.abs(frame.side)
    sideFrames.push({ offset, opacity: force, transform: `translateX(${direction * SIDE_NOZZLE}px) scaleX(${direction * (0.25 + 0.75 * force)})` })
  })
  const landingFrames = plan.settle.map(({ scaleX, scaleY }) => ({ scale: `${scaleX} ${scaleY}` }))
  target.dataset.petReturn = plan.kind
  const flight = target.animate(flightFrames, { duration: plan.flight * timeScale, easing: 'linear', fill: 'both' })
  const exhaust = plan.kind === 'hop' ? [] : ([['::after', jetFrames], ['::before', sideFrames]] as const).map(([pseudoElement, frames]) =>
    target.animate(frames, { duration: plan.flight * timeScale, easing: 'linear', fill: 'both', pseudoElement }))
  let landing: Animation | null = null
  let cancelled = false
  const clear = (): void => {
    flight.cancel()
    for (const jet of exhaust) jet.cancel()
    landing?.cancel()
    delete target.dataset.petReturn
  }
  const finished = flight.finished.then(async () => {
    if (cancelled) return false
    // Touchdown hands the character back to the seat, so its feet tuck behind the card on the squash frame.
    target.style.removeProperty('translate')
    onTouchdown?.()
    if (plan.dropped) spawnLandingPuffs(target, timeScale)
    landing = target.animate(landingFrames, { duration: plan.landing * timeScale, easing: 'linear' })
    flight.cancel()
    for (const jet of exhaust) jet.cancel()
    const landed = await landing.finished.then(() => true, () => false)
    if (!landed) return false
    clear()
    return true
  }, () => false)
  return {
    finished,
    cancel: () => {
      if (cancelled) return
      cancelled = true
      clear()
    }
  }
}

function spawnLandingPuffs(target: HTMLElement, timeScale: number): void {
  const rect = target.getBoundingClientRect()
  const feet = { x: rect.left + rect.width / 2, y: rect.bottom - rect.height * 0.08 }
  for (const side of [-1, 1]) {
    for (const reach of [1, 2]) {
      const puff = document.createElement('i')
      puff.className = 'desktop-pet-puff'
      puff.setAttribute('aria-hidden', 'true')
      puff.style.left = `${feet.x + side * 6}px`
      puff.style.top = `${feet.y}px`
      document.body.appendChild(puff)
      const size = reach === 1 ? 1 : 0.7
      puff.animate([
        { opacity: 0.9, transform: `translate(-50%, -50%) scale(${0.4 * size})` },
        { opacity: 0, transform: `translate(calc(-50% + ${side * 14 * reach}px), calc(-50% - ${3 * reach}px)) scale(${size})` }
      ], { duration: (300 + 70 * reach) * timeScale, easing: 'cubic-bezier(0.2, 0.8, 0.3, 1)' }).finished.then(() => puff.remove(), () => puff.remove())
    }
  }
}

export interface PetReadyCue {
  update: (progress: number, armed: boolean, center: PetPoint) => void
  remove: () => void
}

export function createPetReadyCue(container: HTMLElement = document.body): PetReadyCue {
  const cue = document.createElement('div')
  cue.className = 'desktop-pet-ready-cue'
  cue.setAttribute('aria-hidden', 'true')
  if (container !== document.body) cue.style.position = 'absolute'
  container.appendChild(cue)
  return {
    update: (progress, armed, center) => {
      const box = cue.getBoundingClientRect()
      cue.style.setProperty('--pet-cue-progress', String(Math.max(0, Math.min(1, progress))))
      cue.style.setProperty('--pet-cue-x', `${center.x - box.left}px`)
      cue.style.setProperty('--pet-cue-y', `${center.y - box.top}px`)
      if (armed) cue.dataset.armed = 'true'
      else delete cue.dataset.armed
    },
    remove: () => {
      delete cue.dataset.armed
      cue.dataset.leaving = 'true'
      cue.style.setProperty('--pet-cue-progress', '0')
      window.setTimeout(() => cue.remove(), 180)
    }
  }
}
