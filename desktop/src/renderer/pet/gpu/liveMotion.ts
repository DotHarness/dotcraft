import { matrix } from './motionChannels'
import { readColor } from './paints'
import { rigParts } from './atlas'
import type { Sample } from './scene'

export function liveMotion(svg: SVGSVGElement, loops: Animation[], sync: (animation: Animation) => void) {
  const indices = new Map(Array.from(svg.querySelectorAll('*'), (el, i) => [el, i]))
  const driven = new Map<Element, Animation[]>()
  for (const loop of loops) {
    const el = (loop.effect as KeyframeEffect).target
    if (el) driven.set(el, [...driven.get(el) ?? [], loop])
  }
  const finite = new Set<Element>()
  const filled = new Set<Element>()
  const changed = new Set<Element>()
  const targets = new Set<Element>()
  const projected = !!svg.closest('[data-pet-projection]')
  const starts = new WeakMap<Animation, number>()
  const watched = new WeakSet<Animation>()
  let frame = 0
  let bridging = false
  let full = false
  let send: ((samples: Sample[]) => void) | undefined

  // The scene's own tracks no longer describe an element once one of its loops is cancelled.
  const held = (el: Element) => driven.get(el)?.every(loop => loop.playState !== 'idle') ?? false

  function sample(el: Element): Sample {
    const style = getComputedStyle(el)
    const index = indices.get(el)!
    if (el instanceof SVGStopElement) return { index, color: readColor(style.stopColor) }
    const box = (el as SVGGraphicsElement).getBBox()
    const pose = matrix(style, box)
    if (el instanceof SVGEllipseElement && el.parentElement?.hasAttribute('data-decoration-motion')) {
      const ratio = el.rx.baseVal.value / (widths.get(el) || 1)
      pose[0] *= ratio
      pose[4] += (1 - ratio) * el.cx.baseVal.value
    }
    return { index, pose, color: el.matches('.creator-fx-visor-eyes') ? readColor(style.fill) : undefined }
  }

  const widths = new Map(Array.from(svg.querySelectorAll<SVGEllipseElement>('[data-decoration-motion] > ellipse'),
    el => [el, el.rx.baseVal.value]))
  function capture(initial = false) {
    targets.clear()
    if (initial) {
      for (const el of svg.querySelectorAll(rigParts)) if (!held(el)) targets.add(el)
    }
    if (bridging) for (const el of driven.keys()) if (!held(el)) targets.add(el)
    for (const el of changed) targets.add(el)
    changed.clear()
    for (const el of finite) targets.add(el)
    for (const el of filled) targets.add(el)
    finite.clear()
    filled.clear()
    const samples: Sample[] = []
    for (const animation of svg.getAnimations({ subtree: true })) {
      // Loops of the next pose are not in the scene yet. The scene's own loops are paused.
      const loops = animation.effect?.getTiming().iterations === Infinity
      if (loops && (!bridging || animation.playState !== 'running')) continue
      const el = (animation.effect as KeyframeEffect).target
      if (!el || !indices.has(el) || !el.isConnected) continue
      if (animation.playState === 'running' && projected) {
        const now = performance.now()
        const start = starts.get(animation) ?? now - Number(animation.currentTime)
        starts.set(animation, start)
        const elapsed = now - start
        if (elapsed >= Number(animation.effect?.getComputedTiming().endTime)) animation.finish()
        else animation.currentTime = elapsed
      }
      if (animation.pending || animation.playState === 'running') finite.add(el)
      else if (driven.has(el)) {
        // A finished animation keeps its last frame over the loop until it is cancelled.
        filled.add(el)
        if (!watched.has(animation)) {
          watched.add(animation)
          animation.addEventListener('cancel', schedule, { once: true })
        }
      }
      targets.add(el)
    }
    for (const el of targets) {
      if (!el.isConnected || !indices.has(el)) continue
      if (held(el) && !finite.has(el) && !filled.has(el)) {
        samples.push({ index: indices.get(el)!, override: false })
        continue
      }
      const loops = driven.get(el)
      loops?.forEach(sync)
      const value = sample(el)
      if (loops) value.override = true
      samples.push(value)
    }
    if (finite.size) schedule()
    return samples
  }

  function schedule() {
    if (!send || frame) return
    const tick = () => {
      frame = 0
      const initial = full
      full = false
      send?.(capture(initial))
    }
    frame = projected ? window.setTimeout(tick, 1000 / 60) : requestAnimationFrame(tick)
  }

  const observer = new MutationObserver(records => {
    for (const { target } of records) {
      const el = target as Element
      if (indices.has(el) && !driven.has(el) && el.matches(rigParts)) changed.add(el)
    }
    if (changed.size) schedule()
  })
  return {
    capture,
    start(post: (samples: Sample[]) => void) {
      send = post
      observer.observe(svg, { subtree: true, attributes: true, attributeFilter: ['transform', 'style', 'opacity', 'rx'] })
      svg.addEventListener('transitionrun', schedule)
      svg.addEventListener('animationstart', schedule)
      svg.addEventListener('dca-work-wave', schedule)
      post(capture(true))
    },
    bridge() {
      bridging = full = true
      schedule()
    },
    stop() {
      send = undefined
      if (projected) window.clearTimeout(frame)
      else cancelAnimationFrame(frame)
      frame = 0
      observer.disconnect()
      svg.removeEventListener('transitionrun', schedule)
      svg.removeEventListener('animationstart', schedule)
      svg.removeEventListener('dca-work-wave', schedule)
    }
  }
}
