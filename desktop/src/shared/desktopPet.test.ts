import { describe, expect, it } from 'vitest'
import { clampPet, petEdgeArmed, petEdgeDistance } from './desktopPet'

describe('pet screen placement', () => {
  const viewport = { width: 1400, height: 800 }
  it('measures to the left, top and right edges but never the bottom', () => {
    expect(petEdgeDistance({ x: 40, y: 400 }, viewport)).toBe(40)
    expect(petEdgeDistance({ x: 700, y: 30 }, viewport)).toBe(30)
    expect(petEdgeDistance({ x: 1350, y: 400 }, viewport)).toBe(50)
    expect(petEdgeDistance({ x: 700, y: 795 }, viewport)).toBe(700)
  })
  it('ignores an edge the seat already sits within reach of', () => {
    const seat = { x: 60, y: 600 }
    expect(petEdgeDistance({ x: 20, y: 600 }, viewport, seat)).toBe(600)
    expect(petEdgeDistance({ x: 20, y: 600 }, viewport)).toBe(20)
  })
  it('arms near an edge with slack on the way back', () => {
    expect(petEdgeArmed(80, false)).toBe(false)
    expect(petEdgeArmed(72, false)).toBe(true)
    expect(petEdgeArmed(85, true)).toBe(true)
    expect(petEdgeArmed(95, true)).toBe(false)
  })
  const area = { x: -1920, y: -200, width: 1920, height: 1040 }
  it('keeps the companion within negative-origin display work areas', () => {
    expect(clampPet({ x: -3000, y: -400 }, area)).toEqual({ x: -1912, y: -192 })
    expect(clampPet({ x: 500, y: 1500 }, area)).toEqual({ x: -88, y: 752 })
  })
  it('snaps only near a side edge on release', () => {
    expect(clampPet({ x: -1900, y: 200 }, area, 80, false).x).toBe(-1900)
    expect(clampPet({ x: -1900, y: 200 }, area, 80, true).x).toBe(-1912)
    expect(clampPet({ x: -800, y: 200 }, area, 80, true).x).toBe(-800)
  })
})
