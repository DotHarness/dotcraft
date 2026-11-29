import type { ReactNode } from 'react'
import { body, buildTimeline, fx, IN, look, OUT, REST, swing, upL, upR, type Kit, type Timeline } from './clipKit.js'
import { CONFETTI, glyph, hop, popIn } from './clipFx.js'
import type { AvatarPose } from './characters.js'

export type AvatarClip =
  | 'hop-wave' | 'nod' | 'bow' | 'celebrate' | 'shrug' | 'sign-wave'
  | 'look-around' | 'step' | 'sway' | 'stretch' | 'doze' | 'wake'

export const CLIP_FX_SCOPE = '.dca-clip-fx'

interface ClipSpec {
  duration: number
  pose: AvatarPose
  face?: 'neutral' | 'happy' | 'operator' | 'sleep'
  fx?: ReactNode
  script: (kit: Kit) => void
}

const SPECS: Record<AvatarClip, ClipSpec> = {
  'hop-wave': {
    duration: 2200, pose: 'idle',
    script: kit => {
      hop(kit, 100, 110)
      kit.at('armR', 100, REST); kit.at('armR', 420, upR(132), OUT)
      ;[780, 960, 1140, 1320].forEach((t, i) => kit.at('armR', t, upR(i % 2 ? 128 : 98)))
      kit.at('armR', 1600, REST)
      kit.at('body', 900, body(0)); kit.at('body', 1100, body(0, 3)); kit.at('body', 1500, body(0))
      kit.face(250, 'happy'); kit.face(1700, 'neutral')
      kit.antennaAt(330, 0, 18, 1, OUT); kit.antennaAt(560, 0, -16, 1, IN); kit.antennaAt(760, 0, 0, 1)
    },
  },
  nod: {
    duration: 1600, pose: 'idle',
    script: kit => {
      kit.face(80, 'happy')
      kit.at('body', 0, body(0)); kit.at('eyes', 0, look(0, 0))
      ;[0, 360].forEach(t => {
        kit.at('body', t + 160, body(14, 0, 1.02, 0.96)); kit.at('body', t + 340, body(-4))
        kit.at('eyes', t + 160, look(0, 18)); kit.at('eyes', t + 340, look(0, -4))
        kit.antennaAt(t + 200, 0, 14, 1); kit.antennaAt(t + 380, 0, -6, 1)
      })
      kit.at('body', 900, body(0)); kit.at('eyes', 900, look(0, 0)); kit.antennaAt(900, 0, 0, 1)
      kit.face(1300, 'neutral')
    },
  },
  bow: {
    duration: 2400, pose: 'idle',
    script: kit => {
      kit.at('body', 200, body(0)); kit.at('body', 800, body(26, 0, 1.04, 0.9)); kit.at('body', 1500, body(26, 0, 1.04, 0.9)); kit.at('body', 2000, body(0))
      kit.at('eyes', 200, look(0, 0)); kit.at('eyes', 800, look(0, 22)); kit.at('eyes', 1500, look(0, 22)); kit.at('eyes', 2000, look(0, 0))
      kit.at('armL', 200, REST); kit.at('armL', 800, swing(-10)); kit.at('armL', 1500, swing(-10)); kit.at('armL', 2000, REST)
      kit.at('armR', 200, REST); kit.at('armR', 800, swing(10)); kit.at('armR', 1500, swing(10)); kit.at('armR', 2000, REST)
      kit.antennaAt(800, 0, 0, 1); kit.antennaAt(950, 0, 12, 1); kit.antennaAt(1100, 0, 0, 1)
      kit.face(700, 'happy'); kit.face(2100, 'neutral')
    },
  },
  celebrate: {
    duration: 2800, pose: 'idle',
    fx: <>{CONFETTI.map((color, i) => <rect key={i} data-fx={'c' + i} x={500} y={150} width={44} height={26} rx={6} fill={color} />)}</>,
    script: kit => {
      kit.at('armL', 100, REST); kit.at('armR', 100, REST)
      const pumps: [number, number][] = [[132, 110], [110, 132], [132, 132]]
      ;[100, 720, 1340].forEach((t, i) => {
        hop(kit, t, 120, i === 1 ? 4 : i === 2 ? 0 : -4, i === 2)
        kit.at('armL', t + 330, upL(pumps[i][0]), OUT); kit.at('armR', t + 330, upR(pumps[i][1]), OUT)
        kit.antennaAt(t + 330, 0, 20, 1); kit.antennaAt(t + 560, 0, -14, 1)
        kit.at('glow', t + 300, '0.8'); kit.at('glow', t + 600, '0.2')
      })
      kit.at('armL', 1900, upL(124)); kit.at('armR', 1900, upR(124))
      kit.at('armL', 2220, REST); kit.at('armR', 2220, REST); kit.antennaAt(2100, 0, 0, 1); kit.at('glow', 2100, '0')
      CONFETTI.forEach((_, i) => {
        const angle = (-160 + i * 20) * Math.PI / 180
        const dx = Math.cos(angle) * (360 + (i % 3) * 60)
        const dy = Math.sin(angle) * 300
        kit.fxAt('c' + i, 300, { opacity: 0, transform: fx(0, 0, 0.5, 0) })
        kit.fxAt('c' + i, 340, { opacity: 1, transform: fx(0, 0, 1, 0) })
        kit.fxAt('c' + i, 760, { opacity: 1, transform: fx(dx, dy, 1, i * 70) }, OUT)
        kit.fxAt('c' + i, 1900, { opacity: 0, transform: fx(dx * 1.1, dy + 820, 1, i * 70 + 300) }, IN)
      })
      kit.face(150, 'happy'); kit.face(2500, 'neutral')
    },
  },
  shrug: {
    duration: 2200, pose: 'idle',
    fx: glyph('unsure', '?', 860, 280, 150),
    script: kit => {
      kit.at('armL', 200, REST); kit.at('armL', 520, upL(98), OUT); kit.at('armL', 1400, upL(94)); kit.at('armL', 1700, REST)
      kit.at('armR', 200, REST); kit.at('armR', 520, upR(98), OUT); kit.at('armR', 1400, upR(94)); kit.at('armR', 1700, REST)
      kit.at('body', 200, body(0)); kit.at('body', 520, body(-14, 4)); kit.at('body', 1400, body(-12, 5)); kit.at('body', 1700, body(0))
      kit.at('eyes', 200, look(0, 0)); kit.at('eyes', 520, look(10, -16)); kit.at('eyes', 1500, look(10, -16)); kit.at('eyes', 1800, look(0, 0))
      popIn(kit, 'unsure', 600, 1600)
    },
  },
  'sign-wave': {
    duration: 2600, pose: 'waiting', face: 'operator',
    script: kit => {
      kit.at('armL', 0, REST); kit.at('armL', 260, upL(122), OUT); kit.at('armL', 500, upL(96)); kit.at('armL', 740, upL(120))
      kit.at('armL', 980, upL(96)); kit.at('armL', 1220, upL(114)); kit.at('armL', 1560, REST)
      kit.at('body', 0, body(0)); kit.at('body', 300, body(-4, -3)); kit.at('body', 1300, body(-2, -2)); kit.at('body', 1600, body(0))
      kit.at('eyes', 0, look(0, 0)); kit.at('eyes', 300, look(-8, -6)); kit.at('eyes', 1500, look(-8, -6)); kit.at('eyes', 1800, look(0, 0))
      kit.blink(2200)
    },
  },
  'look-around': {
    duration: 3600, pose: 'idle',
    script: kit => {
      kit.at('eyes', 200, look(0, 0)); kit.at('eyes', 600, look(-34, -2)); kit.at('eyes', 1400, look(-34, -2))
      kit.at('eyes', 1800, look(34, -2)); kit.at('eyes', 2600, look(34, -2)); kit.at('eyes', 3000, look(0, 0))
      kit.at('body', 200, body(0)); kit.at('body', 700, body(0, -3, 1, 1, -6)); kit.at('body', 1400, body(0, -3, 1, 1, -6))
      kit.at('body', 1900, body(0, 3, 1, 1, 6)); kit.at('body', 2600, body(0, 3, 1, 1, 6)); kit.at('body', 3000, body(0))
      kit.antennaAt(300, 0, 0, 1); kit.antennaAt(800, 10, 0, 1); kit.antennaAt(1100, 0, 0, 1)
      kit.antennaAt(2000, -10, 0, 1); kit.antennaAt(2300, 0, 0, 1)
      kit.blink(1600); kit.blink(3250)
    },
  },
  step: {
    duration: 2400, pose: 'idle',
    script: kit => {
      for (let i = 0; i < 4; i++) {
        const t = i * 600
        const side = i % 2 ? 1 : -1
        kit.at('body', t, body(0))
        kit.at('body', t + 200, body(-20, side * 3, 0.98, 1.02, side * 8), OUT)
        kit.at('body', t + 420, body(4, 0, 1.03, 0.97, side * 3), IN)
        kit.at('armL', t + 200, swing(side * 10)); kit.at('armR', t + 200, swing(side * 10))
        kit.at('eyes', t + 200, look(side * 8, 0))
      }
      kit.at('body', 2400, body(0)); kit.at('armL', 2400, REST); kit.at('armR', 2400, REST); kit.at('eyes', 2400, look(0, 0))
      kit.blink(1500)
    },
  },
  sway: {
    duration: 2400, pose: 'idle', face: 'happy',
    fx: <>{glyph('n0', '♪', 860, 300, 150)}{glyph('n1', '♫', 170, 260, 130)}</>,
    script: kit => {
      for (let i = 0; i < 4; i++) {
        const t = i * 600
        const side = i % 2 ? 1 : -1
        kit.at('body', t + 300, body(-6, side * 6, 1, 1, side * 10))
        kit.at('armL', t + 380, swing(side * 8)); kit.at('armR', t + 380, swing(side * 8))
        kit.antennaAt(t + 360, -side * 12, 0, 1)
        kit.at('eyes', t + 300, look(side * 10, -4))
      }
      kit.at('body', 0, body(0)); kit.at('body', 2400, body(0)); kit.at('armL', 0, REST); kit.at('armR', 0, REST)
      kit.at('armL', 2400, REST); kit.at('armR', 2400, REST); kit.antennaAt(0, 0, 0, 1); kit.antennaAt(2400, 0, 0, 1); kit.at('eyes', 2400, look(0, 0))
      ;['n0', 'n1'].forEach((name, i) => {
        const start = 200 + i * 1100
        kit.fxAt(name, start, { opacity: 0, transform: fx(0, 30, 0.6) })
        kit.fxAt(name, start + 250, { opacity: 1, transform: fx(0, 0, 1, i ? -8 : 8) })
        kit.fxAt(name, start + 1000, { opacity: 0, transform: fx(i ? -20 : 20, -70, 1, i ? 8 : -8) })
      })
    },
  },
  stretch: {
    duration: 3200, pose: 'idle',
    script: kit => {
      kit.at('body', 200, body(0)); kit.at('body', 480, body(12, 0, 1.04, 0.95)); kit.at('body', 1000, body(-22, 0, 0.96, 1.08), OUT)
      kit.at('body', 1350, body(-24, 2, 0.96, 1.08)); kit.at('body', 1700, body(-22, -2, 0.96, 1.08)); kit.at('body', 2100, body(6, 0, 1.03, 0.97)); kit.at('body', 2400, body(0))
      kit.at('armL', 480, REST); kit.at('armL', 1000, upL(134), OUT); kit.at('armL', 1700, upL(128)); kit.at('armL', 2100, REST)
      kit.at('armR', 480, REST); kit.at('armR', 1000, upR(134), OUT); kit.at('armR', 1700, upR(128)); kit.at('armR', 2100, REST)
      kit.antennaAt(600, 0, 0, 1); kit.antennaAt(1000, 0, -16, 1); kit.antennaAt(2000, 0, -12, 1); kit.antennaAt(2300, 0, 0, 1)
      kit.face(650, 'sleep'); kit.face(2250, 'neutral')
      kit.blink(2800)
    },
  },
  doze: {
    duration: 2500, pose: 'idle',
    fx: <>{glyph('z0', 'z', 820, 300, 120)}{glyph('z1', 'z', 900, 200, 90)}</>,
    script: kit => {
      kit.face(300, 'sleep')
      kit.at('body', 300, body(0)); kit.at('body', 1500, body(14, 4)); kit.at('body', 1800, body(10, 3)); kit.at('body', 2500, body(24, 6))
      ;['z0', 'z1'].forEach((name, i) => {
        for (const start of [600 + i * 400, 1500 + i * 200]) {
          kit.fxAt(name, start, { opacity: 0, transform: fx(0, 30, 0.6) })
          kit.fxAt(name, start + 300, { opacity: 1, transform: fx(10, 0, 1) })
          kit.fxAt(name, start + 800, { opacity: 0, transform: fx(30, -40, 1.1) })
        }
      })
    },
  },
  wake: {
    duration: 900, pose: 'idle', face: 'sleep',
    fx: glyph('wake', '!', 880, 250, 220, '#ffcf11'),
    script: kit => {
      kit.at('body', 0, body(24, 6)); kit.at('body', 120, body(-50, -2, 0.94, 1.08), OUT); kit.at('body', 350, body(6, 0, 1.04, 0.96), IN); kit.at('body', 550, body(0))
      kit.at('armL', 0, REST); kit.at('armL', 120, swing(10), OUT); kit.at('armL', 600, REST)
      kit.at('armR', 0, REST); kit.at('armR', 120, swing(-10), OUT); kit.at('armR', 600, REST)
      kit.face(100, 'operator'); kit.face(800, 'neutral')
      kit.antennaAt(50, 0, 0, 1); kit.antennaAt(150, 0, -28, 1.2, OUT); kit.antennaAt(500, 0, 0, 1)
      popIn(kit, 'wake', 120, 900)
    },
  },
}

const timelines = new Map<AvatarClip, Timeline>()

export function clipTimeline(clip: AvatarClip): Timeline {
  let timeline = timelines.get(clip)
  if (!timeline) {
    const spec = SPECS[clip]
    timeline = buildTimeline(spec.duration, CLIP_FX_SCOPE, spec.script, spec.face)
    timelines.set(clip, timeline)
  }
  return timeline
}

export const clipPose = (clip: AvatarClip): AvatarPose => SPECS[clip].pose
export const clipDuration = (clip: AvatarClip): number => SPECS[clip].duration

export function ClipFx({ clip }: { clip: AvatarClip }) {
  const content = SPECS[clip].fx
  return content ? <g className="dca-clip-fx dca-motion-fx" aria-hidden="true">{content}</g> : null
}
