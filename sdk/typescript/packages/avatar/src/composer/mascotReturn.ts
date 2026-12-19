import { MASCOT_ACTIVE_IDLE_TRAVEL_MS, type MascotActiveIdleMotion } from './constants.js'

export const QUICK_RETURN_MS = 600

function layers(root: HTMLElement) {
  const layer = (name: string) => root.querySelector<HTMLElement>('.composer-mascot-' + name)!
  return { stage: layer('stage'), travel: layer('travel'), lift: layer('lift'), body: layer('body'), trail: layer('trail') }
}

function transform(node: HTMLElement) {
  const value = getComputedStyle(node).transform
  return value === 'none' ? 'matrix(1,0,0,1,0,0)' : value
}

// A parked trip offsets the scaled stage, while a trip in flight moves the two inner layers.
export function sampleTrip(root: HTMLElement) {
  const { stage, travel, lift, body, trail } = layers(root)
  const park = getComputedStyle(stage)
  const scale = Number(park.getPropertyValue('--mascot-idle-stage-scale') || 1)
  const x = parseFloat(park.left) / scale + new DOMMatrixReadOnly(transform(travel)).m41
  const y = parseFloat(park.top) / scale + new DOMMatrixReadOnly(transform(lift)).m42
  return {
    x, y, body: transform(body), trail: transform(trail),
    duration: Math.round(400 + (QUICK_RETURN_MS - 400) * Math.min(1, Math.hypot(x, y) / 280))
  }
}

type Sample = ReturnType<typeof sampleTrip>

function frame(offset: number, transform: string, easing = 'ease-in-out'): Keyframe {
  return { offset, transform, easing }
}

function hop(start: Sample) {
  const high = 'translateY(-15px) rotate(5deg) scale(.97, 1.05)'
  const low = 'scale(1.09, .88)'
  return [
    frame(0, start.body, 'ease-out'),
    frame(.09, low, 'ease-out'),
    frame(.27, high, 'ease-in'),
    frame(.48, low, 'ease-out'),
    frame(.67, 'translateY(-10px) rotate(3deg) scale(.98, 1.03)', 'ease-in'),
    frame(.88, low, 'ease-out'),
    frame(1, 'none'),
  ]
}

export function returnHome(root: HTMLElement, motion: MascotActiveIdleMotion, start: Sample, done: () => void) {
  const { travel, lift, body, trail } = layers(root)
  root.style.setProperty('--mascot-return-time', start.duration + 'ms')
  const options = { duration: start.duration, fill: 'both' as const }
  const jumping = motion === 'hop'
  const rocket = motion === 'rocket'
  const move = (x: number) => 'translateX(' + x + 'px)'
  const rise = (y: number) => 'translateY(' + y + 'px)'
  const glide = travel.animate([
    frame(0, move(start.x), jumping ? 'ease-in-out' : 'cubic-bezier(.32,0,.22,1)'),
    ...(jumping ? [frame(.48, move(start.x * .45))] : []),
    frame(.9, move(0)),
    frame(1, move(0)),
  ], options)
  const arc = lift.animate([
    frame(0, rise(start.y), 'ease-out'),
    frame(.32, rise(rocket ? Math.min(start.y - 5, -40) : start.y - (jumping ? 0 : 5)), 'ease-in-out'),
    frame(.89, rise(0)),
    frame(1, rise(0)),
  ], options)
  const pose = body.animate(jumping ? hop(start) : [
    frame(0, start.body, 'ease-out'),
    frame(.2, rocket ? 'rotate(12deg) scale(.95,1.06)' : 'rotate(5deg)'),
    frame(.66, rocket ? 'rotate(6deg)' : 'rotate(2deg)'),
    frame(.89, 'scale(1.08,.91)', 'ease-out'),
    frame(1, 'none'),
  ], options)
  const straighten = trail.animate([{ transform: start.trail }, { transform: 'none' }], start.duration * .25)
  glide.onfinish = done
  return () => {
    root.style.removeProperty('--mascot-return-time')
    for (const animation of [glide, arc, pose, straighten]) animation.cancel()
  }
}

export function accelerateReturn(root: HTMLElement, motion: MascotActiveIdleMotion) {
  for (const animation of root.getAnimations({ subtree: true })) {
    if (animation instanceof CSSAnimation && animation.animationName.startsWith('composer-mascot-idle-')) {
      animation.updatePlaybackRate(MASCOT_ACTIVE_IDLE_TRAVEL_MS[motion] / QUICK_RETURN_MS)
    }
  }
}
