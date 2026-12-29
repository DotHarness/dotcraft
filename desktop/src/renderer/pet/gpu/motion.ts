import {
  cssLength, filters, geometry, interpolateTransform, mix, resolve, rotation, scale,
  transformList, translation, type Pose
} from './motionChannels'
import { readColor } from './paints'

type Curve = { table: Float32Array; stepped: boolean }
const curves = new Map<string, Curve>()

function curve(name = 'linear') {
  if (name === 'linear') return
  const cached = curves.get(name)
  if (cached) return cached
  const steps = /^steps\((\d+)/.exec(name)
  const stepped = !!steps || name.startsWith('step-')
  const count = stepped ? Number(steps?.[1] ?? 1) : 128
  const effect = new KeyframeEffect(null, [], { duration: count, fill: 'both', easing: name })
  const animation = new Animation(effect, null)
  const table = new Float32Array(count + 1)
  for (let i = 0; i <= count; i++) {
    // Sample inside each step, avoiding browser time rounding at its boundary.
    animation.currentTime = stepped && i < count ? i + .5 : i
    table[i] = effect.getComputedTiming().progress!
  }
  const result = { table, stepped }
  curves.set(name, result)
  return result
}

function ease(easing: Curve | undefined, progress: number) {
  if (!easing) return progress
  const { table, stepped } = easing
  const last = table.length - 1
  const position = Math.max(0, Math.min(1, progress)) * last
  const i = Math.floor(position)
  return stepped || i === last ? table[i] : mix(table[i], table[i + 1], position - i)
}

type Point<T> = { offset: number; easing?: Curve; value: T }
type Channel<T> = { points: Point<T>[]; out: Float32Array; initial?: Float32Array }
type Transform = ReturnType<typeof transformList>
type Values = ArrayLike<number>

function points<T>(frames: ComputedKeyframe[], property: string, parse: (css: string) => T, base: T) {
  const result: Point<T>[] = []
  for (const frame of frames) {
    const value = frame[property]
    if (value != null) result.push({ offset: frame.computedOffset, easing: curve(frame.easing), value: parse(String(value)) })
  }
  if (result.length) {
    if (result[0].offset > 0) result.unshift({ offset: 0, value: base })
    if (result.at(-1)!.offset < 1) result.push({ offset: 1, value: base })
  }
  return result
}

function sample<T>(points: Point<T>[], t: number, before: boolean) {
  let i = 0
  while (i < points.length - 2 && t >= points[i + 1].offset) i++
  const a = points[i], b = points[i + 1]
  const span = b.offset - a.offset
  const amount = span ? ease(a.easing, (t - a.offset) / span) : 1
  return { from: a.value, to: b.value, amount: before ? 0 : amount }
}

function scalar(value: string) {
  return [parseFloat(value) || 0]
}

const veilProperty = '--dca-ar-veil'

export function compileMotion(animations: Animation[]) {
  const byNode = new Map<Element, Pose>()
  const colors = new Map<Element, Float32Array>()
  const dashes = new Map<Element, Float32Array>()
  let veil: Float32Array | undefined
  const nodes = new Map<Element, ReturnType<typeof geometry>>()
  const owners = new Map<Element, Set<string>>()
  const tracks = animations.map(animation => {
    const effect = animation.effect as KeyframeEffect
    const target = effect.target!
    const timing = effect.getTiming()
    const style = getComputedStyle(target)
    const frames = effect.getKeyframes()
    const channels: Channel<Values>[] = []
    const properties = owners.get(target) ?? new Set<string>()
    owners.set(target, properties)

    // A delayed replacement must leave the lower animation running, not restore its own snapshot.
    function bind<T>(property: string, out: Float32Array, keys: Point<T>[]): Channel<T> {
      const initial = properties.has(property) ? undefined : out.slice()
      properties.add(property)
      return { points: keys, out, initial }
    }

    function add(property: string, out: Float32Array, parse: (css: string) => Values, source = frames) {
      const keys = points<Values>(source, property, parse, out.slice())
      if (keys.length) channels.push(bind(property, out, keys))
    }

    let node = nodes.get(target)
    let transform: Channel<Transform> | undefined
    if (target instanceof SVGGraphicsElement) {
      const box = target.getBBox()
      if (!node) {
        node = geometry(style, box)
        nodes.set(target, node)
        byNode.set(target, resolve(node))
      }
      const keys = points(frames, 'transform', value => transformList(value, box),
        [{ kind: 'matrix', args: Array.from(node.local) }])
      if (keys.length) transform = bind('transform', node.local, keys)
      add('translate', node.translate, value => translation(value, box))
      add('rotate', node.rotate, rotation)
      add('scale', node.scale, scale)
      add('opacity', node.pose.subarray(6, 7), scalar)
      add('filter', node.pose.subarray(7, 9), filters)
      const path = node.path
      if (path) add('offsetDistance', path.distance, value => [cssLength(value, path.total)])
    }
    for (const property of ['stopColor', 'fill', 'stroke'] as const) {
      if (!frames.some(frame => frame[property] != null)) continue
      const out = colors.get(target) ?? readColor(style[property])
      colors.set(target, out)
      add(property, out, readColor)
    }
    if (frames.some(frame => frame.strokeDashoffset != null)) {
      const out = dashes.get(target) ?? new Float32Array(scalar(style.strokeDashoffset))
      dashes.set(target, out)
      add('strokeDashoffset', out, scalar)
    }
    // Chromium omits registered custom properties from computed CSS keyframes, but not from a copy.
    const raw = animation instanceof CSSAnimation && animation.animationName === 'dca-ar-veil'
      ? new KeyframeEffect(effect).getKeyframes() : frames
    if (raw.some(frame => frame[veilProperty] != null)) {
      veil ??= new Float32Array(scalar(style.getPropertyValue(veilProperty)))
      add(veilProperty, veil, scalar, raw)
    }
    return {
      offset: 0, duration: Number(timing.duration) / 1000, delay: (timing.delay ?? 0) / 1000,
      rate: animation.playbackRate, iterationStart: timing.iterationStart ?? 0,
      backwards: timing.fill === 'both' || timing.fill === 'backwards',
      reverse: timing.direction === 'reverse' || timing.direction === 'alternate-reverse',
      alternate: timing.direction?.startsWith('alternate'), easing: curve(timing.easing),
      channels, transform, node
    }
  })
  return { byNode, tracks, colors, dashes, veil }
}

export function updateMotion(tracks: ReturnType<typeof compileMotion>['tracks'], time: number) {
  for (const track of tracks) {
    const { duration, delay, channels, transform, node } = track
    // Match Chromium's seconds arithmetic at coincident keyframes (notably the work-story caret).
    const elapsed = (time - track.offset) * track.rate / 1000 - delay
    if (elapsed < 0 && !track.backwards) {
      if (transform?.initial) transform.out.set(transform.initial)
      for (const channel of channels) if (channel.initial) channel.out.set(channel.initial)
    } else {
      const loops = track.iterationStart + (duration > 0 ? Math.max(0, elapsed) / duration : 0)
      const phase = loops % 1
      const reverse = track.alternate && Math.floor(loops) % 2 ? !track.reverse : track.reverse
      const before = elapsed < 0 && !reverse && phase === 0
      const t = before ? 0 : ease(track.easing, reverse ? 1 - phase : phase)
      if (transform) {
        const { from, to, amount } = sample(transform.points, t, before)
        interpolateTransform(transform.out, from, to, amount)
      }
      for (const { points, out } of channels) {
        const { from, to, amount } = sample(points, t, before)
        for (let i = 0; i < out.length; i++) out[i] = mix(from[i], to[i], amount)
      }
    }
    if (node) resolve(node)
  }
}
