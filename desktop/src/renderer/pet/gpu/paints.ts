import type { compileMotion } from './motion'
import type { Gradient, Grain, Paint } from './scene'

type Motion = ReturnType<typeof compileMotion>

let pixel: CanvasRenderingContext2D | null = null

export function readColor(css: string) {
  if (!pixel) {
    const canvas = document.createElement('canvas')
    canvas.width = canvas.height = 1
    pixel = canvas.getContext('2d', { willReadFrequently: true })!
  }
  pixel.clearRect(0, 0, 1, 1)
  pixel.fillStyle = css
  pixel.fillRect(0, 0, 1, 1)
  return Float32Array.from(pixel.getImageData(0, 0, 1, 1).data, n => n / 255)
}

function gradient(el: SVGGradientElement, motion: Motion): Gradient {
  const n = (key: string) => Number(el.getAttribute(key))
  const radial = el instanceof SVGRadialGradientElement
  return {
    radial,
    repeat: el.getAttribute('spreadMethod') === 'repeat',
    coords: radial
      ? [n('cx'), n('cy'), n('r'), 0]
      : [n('x1'), n('y1'), n('x2') - n('x1'), n('y2') - n('y1')],
    stops: Array.from(el.querySelectorAll('stop'), stop => ({
      offset: stop.offset.baseVal,
      color: motion.colors.get(stop) ?? readColor(getComputedStyle(stop).stopColor)
    }))
  }
}

function grain(pattern: SVGPatternElement, motion: Motion): Grain {
  const energy = pattern.querySelector('.dca-skin-energy')!
  const pose = (el: Element) => motion.byNode.get(el) ?? new Float32Array([1, 0, 0, 1, 0, 0, Number(getComputedStyle(el).opacity), 1, 1])
  return {
    base: readColor(getComputedStyle(pattern.firstElementChild!).fill),
    accent: readColor(getComputedStyle(energy).fill),
    wash: pose(energy),
    lights: Array.from(pattern.querySelectorAll('.dca-fx-grain-light'), group => {
      const light = group.querySelector('circle')!
      return {
        x: light.cx.baseVal.value, y: light.cy.baseVal.value, r: light.r.baseVal.value,
        color: readColor(getComputedStyle(group.querySelector('stop')!).stopColor), pose: pose(group)
      }
    })
  }
}

export function paintsOf(svg: SVGSVGElement, motion: Motion) {
  const paints = new Map<string, Paint>()
  for (const el of svg.querySelectorAll<SVGGradientElement>('linearGradient,radialGradient')) {
    if (Array.from(el.querySelectorAll('stop')).some(stop => motion.colors.has(stop))) {
      paints.set(el.id, { gradient: gradient(el, motion) })
    }
  }
  for (const el of svg.querySelectorAll('pattern')) {
    if (el.querySelector('.dca-fx-grain-light')) paints.set(el.id, { grain: grain(el, motion) })
  }
  return paints
}

export function dashPaint(el: SVGGeometryElement, offset: Float32Array): Paint {
  const style = getComputedStyle(el)
  const [on, gap] = style.strokeDasharray.split(/[, ]+/).map(parseFloat)
  return { dash: { offset, on, period: on + gap, length: el.pathLength.baseVal || el.getTotalLength() } }
}

// Encode distance along the authored curve in the texture so the GPU can move the dash without rerasterizing it.
export function distanceStroke(el: SVGGeometryElement, copy: SVGElement) {
  const group = document.createElementNS(el.namespaceURI!, 'g') as SVGGElement
  const length = el.getTotalLength()
  const segments = Math.min(256, Math.ceil(length / 4))
  const width = copy.style.strokeWidth
  let from = el.getPointAtLength(0)
  for (let i = 1; i <= segments; i++) {
    const to = el.getPointAtLength(i * length / segments)
    const path = document.createElementNS(el.namespaceURI!, 'path')
    path.setAttribute('d', `M${from.x},${from.y}L${to.x},${to.y}`)
    path.setAttribute('stroke', `rgb(${Math.round(255 * (i - .5) / segments)} 0 0)`)
    path.setAttribute('stroke-width', width)
    path.setAttribute('stroke-linecap', 'round')
    group.append(path)
    from = to
  }
  return group
}
