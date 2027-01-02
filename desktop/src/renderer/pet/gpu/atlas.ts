import { compileMotion } from './motion'
import { matrix, type Pose } from './motionChannels'
import { dashPaint, paintsOf, readColor } from './paints'
import { spriteSheet } from './sprites'
import type { Atlas, Joint, Paint, Tile } from './scene'

export const rigParts = [
  '.dca-body-motion', '.dca-action-jelly', '.dca-face-motion', '.dca-part-eyes', '.dca-part-face',
  '.dca-part-caret', '.dca-part-antenna-w', '.dca-part-light', '.dca-part-glow', '.dca-part-held',
  '.dca-part-arm-l', '.dca-part-arm-l-w', '.dca-part-arm-r-w', '.dca-part-arm-l-b', '.dca-part-arm-r-b',
  '.dca-part-prop-laptop', '.dca-part-prop-sign', '.dca-part-laptop-lines', '.dca-part-laptop-caret',
  '.dca-part-temple', '.dca-fx-laser-foil', '.dca-fx-laser-glints', '[data-decoration-motion] > *',
  '[data-fx]', '[data-craft-part]', '[data-conduct-part]', '[data-faceplate]', '.creator-fx-visor-eyes'
].join(',')

const veilParts = ':is(.dca-part-robot > g, .dca-part-sheet) > :not(.dca-face-motion, .dca-part-arm-l, .dca-part-glow, .dca-part-prop-laptop, .dca-part-prop-sign, .dca-part-sheet)'
const reference = (value: string) => /#([^"')]+)/.exec(value)?.[1] ?? ''

export async function compileAtlas(svg: SVGSVGElement, animations: Animation[]): Promise<Atlas> {
  const motion = compileMotion(animations)
  const sheet = spriteSheet(svg)
  const joints: Joint[] = []
  const nodes = new Map<number, Pose>()
  const paints = new Map<number, Float32Array>()
  const veiled: Pose[] = []
  const indices = new Map(Array.from(svg.querySelectorAll('*'), (el, i) => [el, i]))
  const defs = new Map(Array.from(svg.querySelectorAll('defs [id]'), el => [el.id, el]))
  const moving = new Set<Element>(svg.querySelectorAll(rigParts))
  const split = new Set<Element>()
  const painted = new Map<Element, { fill?: Paint; stroke?: Paint }>()
  for (const el of motion.byNode.keys()) moving.add(el)
  for (const animation of svg.getAnimations({ subtree: true })) {
    const target = (animation.effect as KeyframeEffect).target
    if (!target) continue
    moving.add(target)
    if (motion.colors.has(target)) continue
    if (target instanceof SVGStopElement) motion.colors.set(target, readColor(getComputedStyle(target).stopColor))
    else if (target.matches('.creator-fx-visor-eyes')) motion.colors.set(target, readColor(getComputedStyle(target).fill))
  }
  const materials = paintsOf(svg, motion)
  for (const el of svg.querySelectorAll<SVGGeometryElement>('path,rect,circle,ellipse,polygon,polyline,line')) {
    if (el.closest('defs')) continue
    const style = getComputedStyle(el)
    const tint = motion.colors.get(el)
    const dash = motion.dashes.get(el)
    const fill = tint && style.fill !== 'none' ? { color: tint } : materials.get(reference(style.fill))
    const stroke = dash ? { ...dashPaint(el, dash), color: readColor(style.stroke) }
      : tint && style.fill === 'none' ? { color: tint } : materials.get(reference(style.stroke))
    if (fill || stroke) {
      painted.set(el, { fill, stroke })
      moving.add(el)
    }
  }
  if (motion.veil) for (const el of svg.querySelectorAll(veilParts)) moving.add(el)
  // A moving clip or mask, such as the arms, needs its own stencil even when the art it reveals is static.
  for (const el of svg.querySelectorAll('[clip-path], [style*="clip-path"], [mask]')) {
    const stencil = defs.get(reference(getComputedStyle(el).clipPath)) ?? defs.get(reference(el.getAttribute('mask') ?? ''))
    if (el.firstElementChild && stencil && Array.from(stencil.querySelectorAll('*')).some(shape => moving.has(shape))) {
      moving.add(el.firstElementChild)
    }
  }
  for (const target of moving) {
    for (let n = target.parentElement as Element | null; n && n !== svg && !split.has(n); n = n.parentElement) split.add(n)
  }
  for (const [el, color] of motion.colors) paints.set(indices.get(el)!, color)

  function visit(el: SVGGraphicsElement, parent?: Joint, depth = 0, clip = false, filter?: string, mask?: string) {
    if (el.localName === 'defs') return
    const style = getComputedStyle(el)
    if (style.display === 'none') return
    const box = el.getBBox()
    const local = motion.byNode.get(el) ?? matrix(style, box)
    const joint = { local, parent, world: new Float32Array(9) }
    joints.push(joint)
    const index = indices.get(el)!
    if (moving.has(el)) nodes.set(index, local)
    if (motion.veil && el.matches(veilParts)) veiled.push(local)

    if (split.has(el)) {
      const clipPath = defs.get(reference(style.clipPath))
      const maskId = el.getAttribute('mask')
      const maskNode = maskId && defs.get(reference(maskId))
      const stencil = clipPath || (maskNode && maskNode.querySelector('path, circle') ? maskNode : null)
      const childFilter = style.filter.startsWith('url(') ? style.filter : filter
      const childMask = maskId && !stencil ? maskId : mask
      let masks: Tile[] = []
      if (stencil) {
        const start = sheet.tiles.length
        for (const shape of stencil.children) {
          if (shape instanceof SVGGraphicsElement) visit(shape, joint, depth + 1, true)
        }
        masks = sheet.tiles.slice(start)
      }
      for (const child of el.children) {
        if (child instanceof SVGGraphicsElement) {
          visit(child, joint, depth + Number(!!stencil), clip, childFilter, childMask)
        }
      }
      sheet.endClip(masks)
      return
    }
    if (!box.width && !box.height) return
    const paint = painted.get(el)
    if (clip) {
      const dash = motion.dashes.get(el)
      sheet.emit(el, joint, box, dash && dashPaint(el as SVGGeometryElement, dash), undefined, depth)
    } else if (paint) {
      const channels = style.paintOrder.startsWith('stroke') ? ['stroke', 'fill'] as const : ['fill', 'stroke'] as const
      for (const channel of channels) {
        if (style[channel] !== 'none') sheet.emit(el, joint, box, paint[channel], channel, undefined, filter, mask)
      }
    } else {
      const tint = motion.colors.get(el)
      sheet.emit(el, joint, box, tint ? { color: tint } : undefined, undefined, undefined, filter, mask)
    }
  }
  for (const child of svg.children) if (child instanceof SVGGraphicsElement) visit(child)
  const { bitmap, ...sprites } = await sheet.build()
  return {
    bitmap,
    scene: {
      ...sprites, size: svg.width.baseVal.value, joints, nodes, paints,
      tracks: motion.tracks, veil: motion.veil, veiled
    }
  }
}
