export type Pose = Float32Array // a, b, c, d, x, y, opacity, brightness, saturation

export function compose(out: Pose, p: Pose, m: Pose) {
  out[0] = p[0] * m[0] + p[2] * m[1]
  out[1] = p[1] * m[0] + p[3] * m[1]
  out[2] = p[0] * m[2] + p[2] * m[3]
  out[3] = p[1] * m[2] + p[3] * m[3]
  out[4] = p[0] * m[4] + p[2] * m[5] + p[4]
  out[5] = p[1] * m[4] + p[3] * m[5] + p[5]
  for (let i = 6; i < 9; i++) out[i] = p[i] * m[i]
}

export function cssLength(value: string, size: number) {
  const n = parseFloat(value) || 0
  return value.endsWith('%') ? n * size / 100 : n
}

export function translation(value: string, box: DOMRect) {
  const [x, y = '0'] = value.split(/\s+/)
  return [cssLength(x, box.width), cssLength(y, box.height)]
}

export function rotation(value: string) {
  const angle = value.split(/\s+/).at(-1)!
  return [angle === 'none' || angle === '0' ? 0 : CSSNumericValue.parse(angle).to('rad').value]
}

export function scale(value: string) {
  if (value === 'none') return [1, 1]
  const [x, y = x] = value.split(/\s+/)
  return [cssLength(x, 1), cssLength(y, 1)]
}

export function filters(value: string) {
  const brightness = /brightness\(([^)]+)\)/.exec(value)
  const saturation = /saturate\(([^)]+)\)/.exec(value)
  return [brightness ? cssLength(brightness[1], 1) : 1, saturation ? cssLength(saturation[1], 1) : 1]
}

function affine(m: DOMMatrix) {
  return [m.a, m.b, m.c, m.d, m.e, m.f]
}

// Preserve the function list: a matrix alone loses whole turns and the order of rotation and stretch.
export function transformList(value: string, box: DOMRect) {
  if (value === 'none') return []
  const list = CSSStyleValue.parse('transform', value) as CSSTransformValue
  return Array.from(list, part => {
    if (part instanceof CSSRotate) return { kind: 'rotate', args: [part.angle.to('rad').value] }
    if (part instanceof CSSTranslate) {
      return { kind: 'translate', args: [cssLength(String(part.x), box.width), cssLength(String(part.y), box.height)] }
    }
    if (part instanceof CSSScale) {
      const m = part.toMatrix()
      return { kind: 'scale', args: [m.a, m.d] }
    }
    if (part instanceof CSSSkewX) return { kind: 'skew', args: [part.ax.to('rad').value, 0] }
    if (part instanceof CSSSkewY) return { kind: 'skew', args: [0, part.ay.to('rad').value] }
    return { kind: 'matrix', args: affine(part.toMatrix()) }
  })
}

type TransformList = ReturnType<typeof transformList>

function append(out: Pose, a: number, b: number, c: number, d: number, x = 0, y = 0) {
  const aa = out[0], ab = out[1], ac = out[2], ad = out[3]
  out[0] = aa * a + ac * b
  out[1] = ab * a + ad * b
  out[2] = aa * c + ac * d
  out[3] = ab * c + ad * d
  out[4] += aa * x + ac * y
  out[5] += ab * x + ad * y
}

const identity = [1, 0, 0, 1, 0, 0]
const unit = [1, 1]
const zero = [0, 0]

export function mix(a: number, b: number, t: number) {
  return a + (b - a) * t
}

export function interpolateTransform(out: Pose, from: TransformList, to: TransformList, t: number) {
  out.set(identity)
  let i = 0, j = 0
  while (i < from.length || j < to.length) {
    const a = from[i], b = to[j]
    // Pad omitted functions with their identity (including transitions to and from none).
    const kind = b && (!a || to[j + 1]?.kind === a.kind) ? b.kind : a.kind
    const neutral = kind === 'scale' ? unit : kind === 'matrix' ? identity : zero
    const left = a?.kind === kind ? from[i++].args : neutral
    const right = b?.kind === kind ? to[j++].args : neutral
    const x = mix(left[0], right[0], t)
    if (kind === 'rotate') {
      const c = Math.cos(x), s = Math.sin(x)
      append(out, c, s, -s, c)
      continue
    }
    const y = mix(left[1], right[1], t)
    if (kind === 'translate') append(out, 1, 0, 0, 1, x, y)
    else if (kind === 'scale') append(out, x, 0, 0, y)
    else if (kind === 'skew') append(out, 1, Math.tan(y), Math.tan(x), 1)
    else append(out, x, y, mix(left[2], right[2], t), mix(left[3], right[3], t),
      mix(left[4], right[4], t), mix(left[5], right[5], t))
  }
}

function orbit(style: CSSStyleDeclaration) {
  const data = /path\(["']([^"']+)["']\)/.exec(style.offsetPath)
  if (!data) return
  const path = document.createElementNS('http://www.w3.org/2000/svg', 'path')
  path.setAttribute('d', data[1])
  const total = path.getTotalLength()
  if (!total) return
  const count = 512
  const points = new Float32Array((count + 1) * 2)
  for (let i = 0; i <= count; i++) {
    const point = path.getPointAtLength(total * i / count)
    points[2 * i] = point.x
    points[2 * i + 1] = point.y
  }
  return { points, total, count, distance: new Float32Array([cssLength(style.offsetDistance, total)]) }
}

export function geometry(style: CSSStyleDeclaration, box: DOMRect) {
  const { transform } = style
  const [x, y] = translation(style.transformOrigin, box)
  const fill = style.transformBox === 'fill-box' || style.transformBox === 'stroke-box'
  const local = new Float32Array(transform === 'none' ? identity : affine(new DOMMatrix(transform)))
  const pose = new Float32Array([...identity, Number(style.opacity), ...filters(style.filter)])
  return {
    pose, local, ox: x + (fill ? box.x : 0), oy: y + (fill ? box.y : 0),
    translate: new Float32Array(translation(style.translate, box)),
    rotate: new Float32Array(rotation(style.rotate)),
    scale: new Float32Array(scale(style.scale)), path: orbit(style)
  }
}

export function resolve(g: ReturnType<typeof geometry>) {
  const { pose, local, ox, oy, translate, rotate, scale, path } = g
  const c = Math.cos(rotate[0]), s = Math.sin(rotate[0])
  pose[0] = c * scale[0]
  pose[1] = s * scale[0]
  pose[2] = -s * scale[1]
  pose[3] = c * scale[1]
  pose[4] = ox + translate[0]
  pose[5] = oy + translate[1]
  if (path) {
    const { points, distance, total, count } = path
    const u = ((distance[0] / total % 1) + 1) % 1 * count
    const k = Math.floor(u) * 2
    const t = u - k / 2
    const x = mix(points[k], points[k + 2], t)
    const y = mix(points[k + 1], points[k + 3], t)
    // Interpolate central differences across the closed orbit, including its seam.
    const prev = k === 0 ? 2 * count - 2 : k - 2
    const next = (k + 4) % (2 * count)
    const dx = mix(points[k + 2] - points[prev], points[next] - points[k], t)
    const dy = mix(points[k + 3] - points[prev + 1], points[next + 1] - points[k + 1], t)
    const angle = Math.atan2(dy, dx)
    const cos = Math.cos(angle), sin = Math.sin(angle)
    append(pose, cos, sin, -sin, cos, x - ox, y - oy)
  }
  append(pose, local[0], local[1], local[2], local[3], local[4], local[5])
  pose[4] -= pose[0] * ox + pose[2] * oy
  pose[5] -= pose[1] * ox + pose[3] * oy
  return pose
}

export function matrix(style: CSSStyleDeclaration, box: DOMRect): Pose {
  return resolve(geometry(style, box))
}
