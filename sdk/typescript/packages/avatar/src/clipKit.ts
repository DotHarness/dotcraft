type Face = 'neutral' | 'happy' | 'operator' | 'sleep'

const CHANNELS = {
  armL: { selector: '.dca-part-arm-l-w, .dca-part-arm-l-b, .dca-part-arm-l', property: 'transform' },
  wrist: { selector: '.dca-part-held', property: 'transform' },
  armR: { selector: '.dca-part-arm-r-w, .dca-part-arm-r-b', property: 'transform' },
  body: { selector: '.dca-body-motion', property: 'transform' },
  eyes: { selector: '.dca-face-motion', property: 'transform' },
  lids: { selector: '.dca-part-eyes', property: 'transform' },
  antenna: { selector: '.dca-part-antenna-w', property: 'transform' },
  bulb: { selector: '.dca-part-light, .dca-part-glow', property: 'transform' },
  glow: { selector: '.dca-part-glow', property: 'opacity' },
  faceNeutral: { selector: '.dca-part-face-neutral', property: 'opacity' },
  faceHappy: { selector: '.dca-part-face-happy', property: 'opacity' },
  faceOperator: { selector: '.dca-part-face-operator', property: 'opacity' },
  faceSleep: { selector: '.dca-part-face-sleep', property: 'opacity' },
} as const

export type Channel = keyof typeof CHANNELS
type Property = 'transform' | 'opacity' | 'strokeDashoffset'

export interface Track { selector: string; property: Property; frames: Keyframe[] }
export interface Timeline { duration: number; tracks: Track[] }

export const MOVED_SELECTOR = Object.values(CHANNELS).filter(channel => channel.property === 'transform').map(channel => channel.selector).join(', ')

export const SINE = 'cubic-bezier(0.45, 0, 0.55, 1)'
export const OUT = 'cubic-bezier(0.2, 0.7, 0.3, 1)'
export const IN = 'cubic-bezier(0.6, 0, 0.8, 0.45)'
export const POP = 'cubic-bezier(0.3, 1.5, 0.6, 1)'
const STEP = 'steps(1, end)'

const ARM_MAX = 143
const SWING_MAX = 10
const clamp = (value: number, limit: number) => Math.max(-limit, Math.min(limit, value))

export const swing = (angle = 0) => 'translate(0px, 0px) rotate(' + clamp(angle, SWING_MAX) + 'deg) scaleY(1)'
export const REST = swing(0)
/** Raised arms use the wave hinge, where 90 is level. */
export const upL = (angle: number) => 'translate(48px, 88px) rotate(' + Math.min(angle, ARM_MAX) + 'deg) scaleY(0.8)'
export const upR = (angle: number) => 'translate(-48px, 88px) rotate(' + -Math.min(angle, ARM_MAX) + 'deg) scaleY(0.8)'
export const body = (y = 0, angle = 0, sx = 1, sy = 1, x = 0) =>
  'translate(' + x + 'px, ' + y + 'px) rotate(' + angle + 'deg) scale(' + sx + ', ' + sy + ')'
export const look = (x = 0, y = 0) => 'translate(' + x + 'px, ' + y + 'px)'
export const fx = (x = 0, y = 0, scale = 1, angle = 0) =>
  'translate(' + x + 'px, ' + y + 'px) rotate(' + angle + 'deg) scale(' + scale + ')'

const FACE_CHANNEL: Record<Face, Channel> = { neutral: 'faceNeutral', happy: 'faceHappy', operator: 'faceOperator', sleep: 'faceSleep' }

export interface Kit {
  at: (channel: Channel, time: number, value: string, easing?: string) => void
  fxAt: (name: string, time: number, value: { transform?: string; opacity?: number; dash?: number }, easing?: string) => void
  face: (time: number, face: Face) => void
  /** `item` is the held item's angle from upright while the arm is raised to `arm`. */
  hold: (time: number, arm: number, item?: number, easing?: string) => void
  stow: (time: number, easing?: string) => void
  antennaAt: (time: number, x: number, y: number, scale?: number, easing?: string) => void
  blink: (time: number) => void
}

type Key = { time: number; value: string; easing?: string; order: number }

const REST_OF: Partial<Record<string, string>> = {
  armL: REST, armR: REST, wrist: 'scaleY(1) rotate(0deg)', body: body(), eyes: look(), lids: 'scaleY(1)',
  antenna: look(), bulb: 'translate(0px, 0px) scale(1)', glow: '0',
}

export function buildTimeline(duration: number, fxScope: string, script: (kit: Kit) => void, startFace: Face = 'neutral'): Timeline {
  const tracks = new Map<string, { selector: string; property: Property; keys: Key[] }>()
  let order = 0
  const push = (id: string, selector: string, property: Property, time: number, value: string, easing?: string) => {
    let track = tracks.get(id)
    if (!track) { track = { selector, property, keys: [] }; tracks.set(id, track) }
    track.keys.push({ time: Math.max(0, Math.min(duration, time)), value, easing, order: order++ })
  }
  const at: Kit['at'] = (channel, time, value, easing) => push(channel, CHANNELS[channel].selector, CHANNELS[channel].property, time, value, easing)
  const face: Kit['face'] = (time, next) => {
    for (const [name, channel] of Object.entries(FACE_CHANNEL)) at(channel, time, name === next ? '1' : '0', STEP)
  }
  const kit: Kit = {
    at,
    face,
    fxAt: (name, time, value, easing) => {
      const selector = fxScope + ' [data-fx="' + name + '"]'
      if (value.transform !== undefined) push('fx:' + name + ':t', selector, 'transform', time, value.transform, easing)
      if (value.opacity !== undefined) push('fx:' + name + ':o', selector, 'opacity', time, String(value.opacity), easing)
      if (value.dash !== undefined) push('fx:' + name + ':d', selector, 'strokeDashoffset', time, String(value.dash), easing)
    },
    hold: (time, arm, item = 0, easing) => {
      const raise = Math.min(arm, ARM_MAX)
      at('armL', time, upL(raise), easing)
      at('wrist', time, 'scaleY(1.25) rotate(' + (item - raise) + 'deg)', easing)
    },
    stow: (time, easing) => {
      at('armL', time, REST, easing)
      at('wrist', time, 'scaleY(1) rotate(0deg)', easing)
    },
    antennaAt: (time, x, y, scale = 1, easing) => {
      at('antenna', time, look(x, y), easing)
      at('bulb', time, 'translate(' + x + 'px, ' + y + 'px) scale(' + scale + ')', easing)
    },
    blink: time => {
      at('lids', time - 1, 'scaleY(1)')
      at('lids', time + 60, 'scaleY(0.1)')
      at('lids', time + 130, 'scaleY(0.1)')
      at('lids', time + 200, 'scaleY(1)')
    },
  }
  face(0, startFace)
  script(kit)
  return {
    duration,
    tracks: [...tracks.entries()].map(([id, { selector, property, keys }]) => {
      const sorted = keys.sort((a, b) => a.time - b.time || a.order - b.order)
      const rest = id.endsWith(':o') ? '0' : REST_OF[id]
      if (sorted[0].time > 0) sorted.unshift({ ...sorted[0], value: rest ?? sorted[0].value, easing: undefined, time: 0, order: -1 })
      const last = sorted[sorted.length - 1]
      if (last.time < duration) sorted.push({ ...last, time: duration, order: order++ })
      const stepped = selector.includes('dca-part-face')
      return {
        selector,
        property,
        // A key's easing shapes the move into it, while a Web Animations keyframe eases the
        // segment after it, so each frame takes the easing of the key that follows.
        frames: sorted.map((key, index) => ({
          [property]: key.value,
          offset: key.time / duration,
          easing: sorted[index + 1]?.easing ?? (stepped ? STEP : SINE),
        })),
      }
    }),
  }
}
