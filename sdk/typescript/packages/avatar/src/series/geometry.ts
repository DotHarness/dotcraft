export type Pt = readonly [number, number]
export const n1 = (v: number) => Math.round(v * 10) / 10

export function closed(points: readonly Pt[]) {
  const mid = (i: number) => { const a = points[(i + points.length) % points.length]!, b = points[(i + 1) % points.length]!; return `${n1((a[0] + b[0]) / 2)} ${n1((a[1] + b[1]) / 2)}` }
  return `M${mid(-1)}${points.map((p, i) => `Q${n1(p[0])} ${n1(p[1])} ${mid(i)}`).join('')}Z`
}

export function blot(cx: number, cy: number, r: number, seed: number) {
  return closed(Array.from({ length: 30 }, (_, i) => {
    const a = (i / 30) * Math.PI * 2
    const d = r * (1 + .06 * (Math.sin(a * 3 + seed) + .7 * Math.sin(a * 5 + seed * 2.3) + .5 * Math.sin(a * 8 + seed * 4.1)))
    return [cx + d * Math.cos(a), cy + d * Math.sin(a)] as const
  }))
}

export function ribbon(curve: (t: number) => Pt, width: (t: number) => number, offset: (t: number) => number = () => 0) {
  const left: Pt[] = [], right: Pt[] = []
  for (let i = 0; i <= 30; i++) {
    const t = i / 30, [x, y] = curve(t), [ax, ay] = curve(t - .004), [bx, by] = curve(t + .004)
    const len = Math.hypot(bx - ax, by - ay), nx = (by - ay) / len, ny = (ax - bx) / len, w = width(t) / 2, o = offset(t)
    left.push([x + nx * (o + w), y + ny * (o + w)]); right.push([x + nx * (o - w), y + ny * (o - w)])
  }
  return closed([...left, ...right.reverse()])
}

export const between = (a: number, b: number, curve: (degrees: number) => Pt) => (t: number) => curve(a + (b - a) * t)

export const polar = (deg: number, r: number) => `${n1(r * Math.sin(deg * Math.PI / 180))} ${n1(-r * Math.cos(deg * Math.PI / 180))}`

export const leafAt = (x: number, y: number, len: number, w: number, deg: number) => {
  const a = deg * Math.PI / 180, p = (u: number, v: number) => `${n1(x + u * Math.cos(a) - v * Math.sin(a))} ${n1(y + u * Math.sin(a) + v * Math.cos(a))}`
  return `M${p(0, 0)}C${p(len * .2, -w * .7)} ${p(len * .6, -w * .6)} ${p(len, 0)}C${p(len * .6, w * .5)} ${p(len * .2, w * .6)} ${p(0, 0)}Z`
}

export const poly = (...points: Pt[]) => `M${points.map(([x, y]) => `${n1(x)} ${n1(y)}`).join('L')}Z`

export function fluff(cx: number, cy: number, rx: number, ry: number, r: number) {
  const inset = r * .55, edge = Array.from({ length: 240 }, (_, i): Pt => {
    const a = i / 240 * Math.PI * 2, c = Math.cos(a), s = Math.sin(a), k = (Math.abs(c) ** 3.4 + Math.abs(s) ** 3.4) ** (-1 / 3.4)
    return [cx + (rx - inset) * k * c, cy + Math.max(ry - inset, 1) * k * s]
  })
  const steps = edge.map(([x, y], i) => { const [px, py] = edge[(i + 239) % 240]!; return Math.hypot(x - px, y - py) })
  const gap = steps.reduce((sum, step) => sum + step, 0) / Math.round(steps.reduce((sum, step) => sum + step, 0) / (r * 1.45))
  let walked = gap
  const puffs = edge.filter((_, i) => { walked += steps[i]!; if (walked < gap) return false; walked -= gap; return true })
  return `${closed(edge.filter((_, i) => i % 6 === 0))}${puffs.map(([x, y]) => `M${n1(x - r)} ${n1(y)}a${r} ${r} 0 1 1 ${r * 2} 0a${r} ${r} 0 1 1 ${-r * 2} 0Z`).join('')}`
}
