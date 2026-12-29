import { afterEach, expect, it, vi } from 'vitest'
import { compileAtlas } from '../pet/gpu/atlas'

function fixture(content: string) {
  const svg = document.createElementNS('http://www.w3.org/2000/svg', 'svg')
  svg.innerHTML = content
  svg.getAnimations = () => []
  document.body.append(svg)
  return svg
}

afterEach(() => {
  document.body.replaceChildren()
  vi.unstubAllGlobals()
})

it('rejects an empty atlas instead of entering the packing loop', async () => {
  await expect(compileAtlas(fixture('<defs/>'), [])).rejects.toThrow('No drawable pet sprites')
})

it('keeps both arm masks movable when the body paint is static', async () => {
  const svg = fixture(`
    <defs><clipPath id="arms">
      <rect class="dca-part-arm-l-b" />
      <rect class="dca-part-arm-r-b" />
    </clipPath></defs>
    <g class="dca-part-material" style="clip-path: url(#arms)"><rect fill="blue" /></g>
  `)
  // jsdom has no SVG layout or image decoding.
  Object.defineProperty(svg, 'width', { value: { baseVal: { value: 58 } } })
  for (const el of svg.querySelectorAll('g, rect')) {
    if (el.localName === 'rect') Object.setPrototypeOf(el, SVGGraphicsElement.prototype)
    Object.assign(el, { getBBox: () => new DOMRect(0, 0, 100, 100) })
  }
  vi.stubGlobal('Image', class { async decode() {} })
  vi.stubGlobal('createImageBitmap', async () => ({}))
  vi.stubGlobal('URL', { createObjectURL: () => 'blob:atlas', revokeObjectURL: () => {} })

  const { scene } = await compileAtlas(svg, [])
  const elements = Array.from(svg.querySelectorAll('*'))
  const arms = svg.querySelectorAll('#arms rect')
  expect(arms).toHaveLength(2)
  for (const arm of arms) {
    const pose = scene.nodes.get(elements.indexOf(arm))
    expect(pose).toBeDefined()
    expect(scene.tiles.some(tile => tile.clip && !tile.endClip && tile.joint.local === pose)).toBe(true)
  }
})
