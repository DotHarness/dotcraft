import { distanceStroke } from './paints'
import type { Joint, Paint, Tile } from './scene'

const ns = 'http://www.w3.org/2000/svg'
const props = ['fill', 'stroke', 'opacity', 'fill-opacity', 'stroke-opacity', 'stroke-width', 'fill-rule',
  'stroke-linecap', 'stroke-linejoin', 'stroke-dasharray', 'stroke-dashoffset', 'paint-order', 'filter', 'clip-path',
  'visibility', 'display', 'transform', 'transform-box', 'transform-origin', 'translate', 'rotate', 'scale', 'shape-rendering']

const localUrl = (s: string) => s.replace(/url\(["']?[^#)]*#/g, 'url("#')

function pack(sprites: Array<{ tile: Tile; width: number; height: number }>) {
  if (!sprites.length) throw new Error('No drawable pet sprites.')
  sprites.sort((a, b) => b.height - a.height)
  let width = 0, height = 0
  const min = Math.max(...sprites.map(s => s.width))
  for (let limit = min; limit <= Math.max(1536, min); limit += 32) {
    let w = 0, h = 0
    const rows: { u: number; v: number }[] = []
    const positions = sprites.map(s => {
      let row = rows.find(r => r.u + s.width <= limit)
      if (!row) {
        row = { u: 0, v: h ? h + 4 : 0 }
        rows.push(row)
        h = row.v + s.height
      }
      const u = row.u
      w = Math.max(w, u + s.width)
      row.u += s.width + 4
      return { u, v: row.v }
    })
    if (!width || w * h < width * height) {
      width = w
      height = h
      sprites.forEach((s, i) => Object.assign(s.tile, positions[i]))
    }
  }
  return { width, height }
}

function clone(el: Element): SVGElement {
  const copy = el.cloneNode(false) as SVGElement
  const style = getComputedStyle(el)
  copy.removeAttribute('style')
  const attributes = el instanceof SVGGraphicsElement ? props : ['stop-color', 'stop-opacity', 'flood-color', 'flood-opacity']
  for (const prop of attributes) copy.style.setProperty(prop, localUrl(style.getPropertyValue(prop)))
  for (const child of el.children) if (child.localName !== 'defs') copy.append(clone(child))
  if (el.localName === 'text') copy.textContent = el.textContent
  return copy
}

export function spriteSheet(svg: SVGSVGElement) {
  const serializer = new XMLSerializer()
  const defs = document.createElementNS(ns, 'defs')
  for (const child of svg.querySelectorAll('defs > *')) defs.append(clone(child))
  const definitions = serializer.serializeToString(defs)
  const sprites: Array<{ tile: Tile; width: number; height: number; body: string }> = []
  const density = .36
  const tiles: Tile[] = []
  const ends: [Tile, Tile][] = []

  function emit(el: SVGGraphicsElement, joint: Joint, box: DOMRect, paint?: Paint, channel?: 'fill' | 'stroke',
    clip?: number, filter?: string, mask?: string) {
    let copy = clone(el)
    const strokeWidth = parseFloat(copy.style.strokeWidth) || 0
    copy.removeAttribute('transform')
    copy.style.transform = copy.style.translate = copy.style.rotate = copy.style.scale = 'none'
    copy.style.opacity = '1'
    if (filter) copy.style.filter = localUrl(filter)
    if (mask) copy.setAttribute('mask', mask)
    if (copy.style.filter && !copy.style.filter.startsWith('url(')) copy.style.filter = 'none'
    const cut = !!clip && el.getAttribute('fill') === '#000'
    if (paint?.dash) {
      copy = distanceStroke(el as SVGGeometryElement, copy)
    } else if (clip) {
      copy.style.fill = 'white'
      if (copy.style.stroke !== 'none') copy.style.stroke = 'white'
    } else if (channel) {
      copy.style[channel === 'fill' ? 'stroke' : 'fill'] = 'none'
      if (paint) copy.style[channel] = paint.grain ? '#808080' : 'white'
    } else if (paint?.color) {
      for (const node of [copy, ...copy.querySelectorAll<SVGElement>('*')]) {
        if (node.style.fill !== 'none') node.style.fill = 'white'
        if (node.style.stroke !== 'none') node.style.stroke = 'white'
      }
    }
    const pad = Math.max(filter || el.hasAttribute('filter') ? 90 : 28, strokeWidth)
    const x = box.x - pad, y = box.y - pad
    const width = Math.ceil((box.width + pad * 2) * density)
    const height = Math.ceil((box.height + pad * 2) * density)
    const tile = { joint, x, y, w: width / density, h: height / density, u: 0, v: 0, paint, clip, cut }
    tiles.push(tile)
    sprites.push({ tile, width, height, body: serializer.serializeToString(copy) })
  }

  function endClip(masks: Tile[]) {
    for (const tile of masks) {
      const end = { ...tile, endClip: true }
      ends.push([tile, end])
      tiles.push(end)
    }
  }

  async function build() {
    const size = pack(sprites)
    for (const [tile, end] of ends) { end.u = tile.u; end.v = tile.v }
    const fragments = sprites.map(({ tile, width, height, body }) =>
      `<svg x="${tile.u}" y="${tile.v}" width="${width}" height="${height}" viewBox="${tile.x} ${tile.y} ${tile.w} ${tile.h}" overflow="hidden">${body}</svg>`)
    const xml = `<svg xmlns="${ns}" width="${size.width}" height="${size.height}">${definitions}${fragments.join('')}</svg>`
    const url = URL.createObjectURL(new Blob([xml], { type: 'image/svg+xml' }))
    const image = new Image()
    try {
      image.src = url
      await image.decode()
      const bitmap = await createImageBitmap(image, { premultiplyAlpha: 'premultiply' })
      return { bitmap, ...size, density, tiles }
    } finally { URL.revokeObjectURL(url) }
  }
  return { tiles, emit, endClip, build }
}
