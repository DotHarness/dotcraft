import type { HandId } from './items.js'

/** Tool tips in the resting arm's coordinates, taken from each item's drawing. */
const TIPS: Partial<Record<HandId, [number, number]>> = {
  'thunder-hammer': [200, 485],
  pickaxe: [187, 424],
  'magic-wand': [181, 480],
  staff: [190, 398],
  'star-net': [182, 470],
  paintbrush: [176, 518],
}

const WRIST = { x: 233, y: 645 }
const HINGE = { x: 281, y: 602 }
const WRIST_REACH = (WRIST.y - 514) * 0.8

export interface BodyPose { y: number; angle: number; sx: number; sy: number; x: number }
export const STILL: BodyPose = { y: 0, angle: 0, sx: 1, sy: 1, x: 0 }
export interface ToolPose { arm: number; item: number; body: BodyPose }

const turn = (x: number, y: number, degrees: number) => {
  const a = degrees * Math.PI / 180
  return [x * Math.cos(a) - y * Math.sin(a), x * Math.sin(a) + y * Math.cos(a)] as const
}

export function toolTip(hand: HandId, { arm, item, body }: ToolPose): [number, number] {
  const [tx, ty] = TIPS[hand]!
  const [wx, wy] = turn(0, WRIST_REACH, arm)
  const [ix, iy] = turn(tx - WRIST.x, ty - WRIST.y, item)
  const inner = [HINGE.x + wx + ix, HINGE.y + wy + iy]
  const outer = [512 + 1.3 * (inner[0] - 512), 528 + 1.3 * (inner[1] - 512)]
  const [bx, by] = turn((outer[0] - 512) * body.sx, (outer[1] - 760) * body.sy, body.angle)
  return [512 + body.x + bx, 760 + body.y + by]
}

export function tipPath(hand: HandId, from: ToolPose, to: ToolPose, samples = 14): { d: string; length: number } {
  const mix = (a: number, b: number, u: number) => a + (b - a) * u
  const points = Array.from({ length: samples + 1 }, (_, index) => {
    const u = index / samples
    return toolTip(hand, {
      arm: mix(from.arm, to.arm, u),
      item: mix(from.item, to.item, u),
      body: {
        y: mix(from.body.y, to.body.y, u), angle: mix(from.body.angle, to.body.angle, u),
        sx: mix(from.body.sx, to.body.sx, u), sy: mix(from.body.sy, to.body.sy, u), x: mix(from.body.x, to.body.x, u),
      },
    })
  })
  const length = points.slice(1).reduce((sum, [x, y], index) => sum + Math.hypot(x - points[index][0], y - points[index][1]), 0)
  return { d: points.map(([x, y], index) => (index ? 'L' : 'M') + x.toFixed(1) + ' ' + y.toFixed(1)).join(' '), length }
}
