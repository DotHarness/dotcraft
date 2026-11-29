import type { ReactNode } from 'react'
import { body, fx, IN, OUT, POP, type Kit } from './clipKit.js'

const INK = '#1d2433'
export const SPARK = '#ffcf11'
export const CONFETTI = ['#ffcf11', '#3161f7', '#5fd3a6', '#ff7aa8', '#ffcf11', '#3161f7', '#5fd3a6', '#ff7aa8']

export const glyph = (name: string, text: string, x: number, y: number, size: number, color = INK) =>
  <text data-fx={name} x={x} y={y} fontSize={size} fontWeight={800} fill={color} stroke="#fff" strokeWidth={size * 0.12}
    strokeLinejoin="round" paintOrder="stroke" textAnchor="middle" fontFamily="system-ui, sans-serif">{text}</text>

export function sparks(name: string, x: number, y: number, radius = 70): ReactNode {
  return <g data-fx={name} stroke={SPARK} strokeWidth={26} strokeLinecap="round">
    {[-150, -110, -70, -30, 10, 50].map(angle => {
      const a = angle * Math.PI / 180
      return <line key={angle} x1={x + Math.cos(a) * radius * 0.45} y1={y + Math.sin(a) * radius * 0.45} x2={x + Math.cos(a) * radius} y2={y + Math.sin(a) * radius} />
    })}
  </g>
}

export function strikeSparks(kit: Kit, name: string, times: number[]) {
  for (const t of times) {
    kit.fxAt(name, t - 1, { opacity: 0, transform: fx(0, 0, 0.4) })
    kit.fxAt(name, t, { opacity: 1, transform: fx(0, 0, 0.6) })
    kit.fxAt(name, t + 160, { opacity: 0.9, transform: fx(0, 0, 1.15) }, OUT)
    kit.fxAt(name, t + 300, { opacity: 0, transform: fx(0, 0, 1.3) })
  }
}

export function popIn(kit: Kit, name: string, from: number, to: number, bob = 0) {
  kit.fxAt(name, from, { opacity: 0, transform: fx(0, 20, 0.4) })
  kit.fxAt(name, from + 180, { opacity: 1, transform: fx(0, 0, 1.12) }, POP)
  kit.fxAt(name, from + 320, { opacity: 1, transform: fx(0, 0, 1) })
  if (bob) for (let t = from + 600, i = 0; t < to - 200; t += 400, i++) kit.fxAt(name, t, { opacity: 1, transform: fx(0, i % 2 ? 0 : -bob, 1) })
  kit.fxAt(name, to - 160, { opacity: 1, transform: fx(0, 0, 1) })
  kit.fxAt(name, to, { opacity: 0, transform: fx(0, -24, 0.8) })
}

export function hop(kit: Kit, t: number, height: number, lean = 0, settle = true) {
  kit.at('body', t, body(10, 0, 1.06, 0.93), OUT)
  kit.at('body', t + 330, body(-height, lean, 0.95, 1.07), OUT)
  kit.at('body', t + 550, body(8, 0, 1.06, 0.94), IN)
  if (settle) kit.at('body', t + 660, body(0))
}
