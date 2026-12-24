import { useId, type ReactNode } from 'react'
import { body, buildTimeline, fx, IN, look, OUT, POP, SINE, type Kit, type Timeline } from './clipKit.js'
import { popIn, SPARK, sparks, strikeSparks, glyph } from './clipFx.js'
import type { HandId } from './items.js'
import { STILL, tipPath, toolTip, type BodyPose, type ToolPose } from './toolGeometry.js'

export type ToolVerb = 'strike' | 'turn' | 'inspect' | 'sweep' | 'cast'

const VERB_OF: Partial<Record<HandId, ToolVerb>> = {
  'thunder-hammer': 'strike',
  pickaxe: 'strike',
  wrench: 'turn',
  'master-key': 'turn',
  magnifier: 'inspect',
  'star-net': 'sweep',
  paintbrush: 'sweep',
  'magic-wand': 'cast',
  staff: 'cast',
}

export const toolVerbOf = (hand: string): ToolVerb | undefined => VERB_OF[hand as HandId]

export const TOOL_FX_SCOPE = '.dca-work-fx'

interface Verb {
  duration: number
  fx?: (hand: HandId, id: string) => ReactNode
  script: (kit: Kit, hand: HandId) => void
}

const RAISE_AT = 300
const RAISED = RAISE_AT + 360
const LOWER_MS = 520
const TRAIL = '#9fb5ff'

const lean = (y = 0, angle = 0, sx = 1, sy = 1, x = 0): BodyPose => ({ y, angle, sx, sy, x })
const pose = (arm: number, item: number, b: BodyPose = STILL): ToolPose => ({ arm, item, body: b })
const toBody = (b: BodyPose) => body(b.y, b.angle, b.sx, b.sy, b.x)

function place(kit: Kit, time: number, p: ToolPose, easing?: string) {
  kit.hold(time, p.arm, p.item, easing)
  kit.at('body', time, toBody(p.body), easing)
}

function raise(kit: Kit, first: ToolPose, gaze: string) {
  kit.stow(0); kit.at('body', RAISE_AT, body(0)); kit.at('eyes', RAISE_AT, look(-10, 4))
  place(kit, RAISED, first, OUT); kit.at('eyes', RAISED, gaze, OUT)
}

function lower(kit: Kit, duration: number, last: ToolPose) {
  const end = duration - 240
  place(kit, end - LOWER_MS, last)
  kit.stow(end, SINE); kit.at('body', end, body(0), SINE); kit.at('eyes', end, look(0, 0), SINE)
}

const STRIKE_READY = pose(110, -10, lean(0, -5, 1, 1, -10))
const STRIKE_WINDUP = pose(130, -20, lean(-6, -3, 0.98, 1.03, -6))
const STRIKE_REBOUND = pose(72, -126, lean(4, -5, 1.02, 0.98, -11))
const STRIKE_QUICK = pose(118, -22, lean(-4, -4, 0.99, 1.02, -8))
const STRIKE_HIT = pose(62, -140, lean(8, -6, 1.04, 0.96, -12))
const STRIKE_CHECK = pose(96, -60, lean(0, -5, 1, 1, -10))

function strikeContact(hand: HandId): [number, number] {
  const [x, y] = toolTip(hand, STRIKE_HIT)
  const a = STRIKE_HIT.item * Math.PI / 180
  return [x + Math.sin(a) * 56, y - Math.cos(a) * 56]
}

const STRIKE: Verb = {
  duration: 4800,
  fx: hand => {
    const [x, y] = strikeContact(hand)
    return <>
      <rect data-fx="block" x={x - 80} y={y} width={160} height={72} rx={18} fill="#1d2433" stroke="#fff" strokeWidth={16} />
      {sparks('hit', x, y, 120)}
    </>
  },
  script: kit => {
    kit.fxAt('block', RAISE_AT, { opacity: 0 }); kit.fxAt('block', RAISED, { opacity: 1 })
    kit.fxAt('block', 4800 - 240 - LOWER_MS, { opacity: 1 }); kit.fxAt('block', 4800 - 240, { opacity: 0 })
    raise(kit, STRIKE_READY, look(-28, 18))
    const hits = [1100, 1740, 2380, 3240, 3700]
    hits.forEach((t, i) => {
      const quick = i >= 3
      place(kit, t - (quick ? 200 : 260), quick ? STRIKE_QUICK : STRIKE_WINDUP, SINE)
      place(kit, t, STRIKE_HIT, IN)
      place(kit, t + (quick ? 90 : 110), STRIKE_REBOUND, OUT)
    })
    strikeSparks(kit, 'hit', hits)
    place(kit, 2700, STRIKE_CHECK, SINE); place(kit, 2880, STRIKE_CHECK)
    kit.at('eyes', 2700, look(-34, 22)); kit.at('eyes', 2880, look(-24, 12))
    kit.antennaAt(2700, 0, 0, 1); kit.antennaAt(2840, 0, -12, 1.12); kit.antennaAt(3000, 0, 0, 1)
    kit.at('glow', 2700, '0'); kit.at('glow', 2840, '0.7'); kit.at('glow', 3040, '0')
    lower(kit, 4800, pose(96, -50, STRIKE_READY.body))
  },
}

const TURN_READY = pose(92, 0, lean(0, -3))

const TURN: Verb = {
  duration: 4400,
  script: kit => {
    raise(kit, TURN_READY, look(-26, 6))
    ;[1000, 1320, 1640, 1960, 2280].forEach(t => {
      place(kit, t, pose(96, -38, lean(4, -5, 1.02, 0.98)), OUT)
      place(kit, t + 200, TURN_READY, IN)
    })
    kit.at('eyes', 2550, look(-12, -4)); kit.blink(2650)
    place(kit, 2900, TURN_READY); place(kit, 3150, pose(100, -54, lean(6, -6, 1.03, 0.97)), OUT); place(kit, 3450, TURN_READY, IN)
    kit.at('eyes', 3000, look(-26, 6))
    kit.antennaAt(3150, 0, 0, 1); kit.antennaAt(3300, 0, -14, 1.15, OUT); kit.antennaAt(3550, 0, 0, 1)
    kit.at('glow', 3150, '0'); kit.at('glow', 3300, '0.8'); kit.at('glow', 3600, '0')
    lower(kit, 4400, TURN_READY)
  },
}

const INSPECT: Verb = {
  duration: 4800,
  fx: () => glyph('found', '!', 900, 260, 230, SPARK),
  script: kit => {
    raise(kit, pose(96, 6, lean(0, -4)), look(-34, 10))
    place(kit, 1400, pose(118, -6, lean(-4, -1))); kit.at('eyes', 1400, look(-22, -16))
    place(kit, 2100, pose(96, 8, lean(2, -5))); kit.at('eyes', 2100, look(-36, 14))
    place(kit, 2550, pose(106, 0, lean(0, -4))); kit.at('eyes', 2550, look(-30, 4))
    kit.at('body', 2650, body(-12, -4, 0.97, 1.04), OUT); kit.at('body', 2850, body(0, -4))
    kit.antennaAt(2600, 0, 0, 1); kit.antennaAt(2760, 0, -22, 1.25, OUT); kit.antennaAt(3100, 0, 0, 1)
    kit.at('glow', 2600, '0'); kit.at('glow', 2760, '1'); kit.at('glow', 3300, '0')
    popIn(kit, 'found', 2650, 3500)
    place(kit, 3200, pose(100, 4, lean(6, -7, 1.02, 0.98, -6))); kit.at('eyes', 3200, look(-36, 16))
    lower(kit, 4800, pose(98, 6, lean(4, -6, 1.02, 0.98, -6)))
  },
}

// The tool turns with the arm, so its head travels a wide arc instead of pivoting in place.
const SWEEP_READY = pose(96, -40, lean(0, -2))
const SWEEP_UP = pose(126, -50, lean(-6, -5))
const SWEEP_DOWN = pose(60, -118, lean(4, 2))
const SCOOP_LOW = pose(60, -122, lean(6, 3))
const SCOOP_HIGH = pose(124, -46, lean(-10, -6, 0.97, 1.04))
const SWEEP_STROKES: [number, ToolPose, ToolPose][] = [
  [1000, SWEEP_READY, SWEEP_UP], [1400, SWEEP_UP, SWEEP_DOWN], [1800, SWEEP_DOWN, SWEEP_UP], [2200, SWEEP_UP, SWEEP_DOWN],
]
const SCOOP: [number, ToolPose, ToolPose] = [3000, SCOOP_LOW, SCOOP_HIGH]
const TRAIL_SHARE = 0.55

function trail(kit: Kit, name: string, length: number, start: number, end: number) {
  const tail = TRAIL_SHARE * length
  kit.fxAt(name, start, { opacity: 0.9, dash: tail })
  kit.fxAt(name, end, { opacity: 0.9, dash: tail - length }, IN)
  kit.fxAt(name, end + 300, { opacity: 0, dash: tail - length })
}

const sweepPaths = (hand: HandId) => [...SWEEP_STROKES, SCOOP].map(([, from, to]) => tipPath(hand, from, to))

const SWEEP: Verb = {
  duration: 4400,
  fx: hand => <g fill="none" stroke={TRAIL} strokeLinecap="round">
    {sweepPaths(hand).map(({ d, length }, index) =>
      <path key={index} data-fx={'trail' + index} d={d} strokeDasharray={TRAIL_SHARE * length + ' ' + length * 2} strokeWidth={index === 4 ? 34 : 28} />)}
  </g>,
  script: (kit, hand) => {
    const lengths = sweepPaths(hand).map(path => path.length)
    raise(kit, SWEEP_READY, look(-28, 6))
    let previous = RAISED
    SWEEP_STROKES.forEach(([t, , to], index) => {
      place(kit, t, to, IN)
      kit.at('eyes', t, look(-30, to === SWEEP_UP ? -14 : 14))
      trail(kit, 'trail' + index, lengths[index], previous, t)
      previous = t
    })
    place(kit, 2700, SCOOP_LOW, OUT); kit.at('eyes', 2700, look(-30, 18))
    place(kit, SCOOP[0], SCOOP_HIGH, IN); kit.at('eyes', SCOOP[0], look(-24, -18))
    trail(kit, 'trail4', lengths[4], 2700, SCOOP[0])
    place(kit, 3400, SWEEP_READY)
    kit.antennaAt(3000, 0, 0, 1); kit.antennaAt(3150, 0, -12, 1.12, OUT); kit.antennaAt(3400, 0, 0, 1)
    lower(kit, 4400, SWEEP_READY)
  },
}

const CAST_READY = pose(100, 0, lean(0, -2))
const CAST_CHARGE: [number, ToolPose][] = [
  [900, pose(110, 12, lean(0, -2))], [1200, pose(100, -8, lean(0, -2))], [1500, pose(110, 12, lean(0, -2))], [1800, pose(100, -8, lean(0, -2))],
]
const CAST_WINDUP = pose(94, -16, lean(4, 3, 1.02, 0.98))
const CAST_RELEASE = pose(122, 24, lean(-12, -6, 0.97, 1.05))
const CAST_AT = 2300

const CAST: Verb = {
  duration: 4800,
  fx: (_, id) => <>
    <radialGradient id={id}><stop offset="0" stopColor="#fff8d6" /><stop offset="0.45" stopColor={SPARK} /><stop offset="1" stopColor={SPARK} stopOpacity="0" /></radialGradient>
    <circle data-fx="charge" cx={0} cy={0} r={70} fill={'url(#' + id + ')'} />
    {[0, 1, 2].map(i => <circle key={i} data-fx={'mote' + i} cx={0} cy={0} r={22} fill={SPARK} />)}
    <g data-fx="burst" fill={SPARK}>
      {[0, 1, 2, 3, 4, 5].map(i => {
        const a = (i * 60 - 90) * Math.PI / 180
        return <path key={i} transform={'translate(' + (Math.cos(a) * 120).toFixed(1) + ' ' + (Math.sin(a) * 120).toFixed(1) + ')'} d="M0 -26L7 -7L26 0L7 7L0 26L-7 7L-26 0L-7 -7Z" />
      })}
    </g>
  </>,
  script: (kit, hand) => {
    raise(kit, CAST_READY, look(-26, -12))
    CAST_CHARGE.forEach(([t, p]) => place(kit, t, p))
    const tips = CAST_CHARGE.map(([t, p]) => [t, ...toolTip(hand, p)] as const)
    const [readyX, readyY] = toolTip(hand, CAST_READY)
    kit.fxAt('charge', RAISED, { opacity: 0, transform: fx(readyX, readyY, 0.2) })
    tips.forEach(([t, x, y], index) => kit.fxAt('charge', t, { opacity: 0.25 + index * 0.15, transform: fx(x, y, 0.4 + index * 0.15) }))
    ;[0, 1, 2].forEach(i => {
      const [t, x, y] = tips[i + 1]
      const from = [[-130, 70], [110, 80], [20, -130]][i]
      kit.fxAt('mote' + i, t - 300, { opacity: 0, transform: fx(x + from[0], y + from[1], 0.5) })
      kit.fxAt('mote' + i, t - 120, { opacity: 1, transform: fx(x + from[0] * 0.5, y + from[1] * 0.5, 0.8) })
      kit.fxAt('mote' + i, t, { opacity: 0, transform: fx(x, y, 0.4) }, IN)
    })
    place(kit, 2140, CAST_WINDUP, OUT); kit.at('eyes', 2140, look(-20, -6))
    const [wx, wy] = toolTip(hand, CAST_WINDUP)
    kit.fxAt('charge', 2140, { opacity: 0.85, transform: fx(wx, wy, 1) })
    place(kit, CAST_AT, CAST_RELEASE, OUT); kit.at('eyes', CAST_AT, look(-30, -20))
    const [cx, cy] = toolTip(hand, CAST_RELEASE)
    kit.fxAt('charge', CAST_AT, { opacity: 1, transform: fx(cx, cy, 1.3) }, OUT)
    kit.fxAt('charge', CAST_AT + 160, { opacity: 0, transform: fx(cx, cy, 2) })
    kit.fxAt('burst', CAST_AT - 1, { opacity: 0, transform: fx(cx, cy, 0.3, 0) })
    kit.fxAt('burst', CAST_AT + 160, { opacity: 1, transform: fx(cx, cy, 1, 20) }, OUT)
    kit.fxAt('burst', CAST_AT + 520, { opacity: 0, transform: fx(cx, cy, 1.35, 40) })
    kit.antennaAt(2140, 0, 0, 1); kit.antennaAt(CAST_AT + 20, 0, -20, 1.3, POP); kit.antennaAt(2700, 0, 0, 1)
    kit.at('glow', 900, '0'); kit.at('glow', 2100, '0.6'); kit.at('glow', CAST_AT + 20, '1'); kit.at('glow', 2900, '0')
    place(kit, 2900, pose(104, 0, lean(0, -2))); kit.at('eyes', 2900, look(-26, -10))
    lower(kit, 4800, CAST_READY)
  },
}

const VERBS: Record<ToolVerb, Verb> = { strike: STRIKE, turn: TURN, inspect: INSPECT, sweep: SWEEP, cast: CAST }

const timelines = new Map<string, Timeline>()

export function toolStoryTimeline(hand: string): Timeline {
  let timeline = timelines.get(hand)
  if (!timeline) {
    const { duration, script } = VERBS[toolVerbOf(hand)!]
    timeline = buildTimeline(duration, TOOL_FX_SCOPE, kit => script(kit, hand as HandId), 'operator')
    timelines.set(hand, timeline)
  }
  return timeline
}

export const toolStoryDuration = (hand: string): number => toolStoryTimeline(hand).duration

export function ToolStoryFx({ hand }: { hand: string }) {
  const id = useId()
  const content = VERBS[toolVerbOf(hand)!].fx?.(hand as HandId, 'dca-cast-' + id.replace(/:/g, ''))
  return content ? <g className="dca-work-fx dca-motion-fx" aria-hidden="true">{content}</g> : null
}
