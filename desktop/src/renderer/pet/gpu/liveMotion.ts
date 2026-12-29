import { matrix } from './motionChannels'
import { readColor } from './paints'
import { rigParts } from './atlas'
import type { Sample } from './scene'

export function liveMotion(svg: SVGSVGElement, loops: Animation[], sync: (animation: Animation) => void) {
  const indices = new Map(Array.from(svg.querySelectorAll('*'), (el, i) => [el, i]))
  const driven = new Map(loops.map(a => [(a.effect as KeyframeEffect).target, a]))
  const finite = new Set<Element>()
  const changed = new Set<Element>()
  const targets = new Set<Element>()
  const projected = !!svg.closest('[data-pet-projection]')
  const starts = new WeakMap<Animation, number>()
  let frame = 0
  let send: ((samples: Sample[]) => void) | undefined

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
      for (const el of svg.querySelectorAll(rigParts)) if (!driven.has(el)) targets.add(el)
    }
    for (const el of changed) targets.add(el)
    changed.clear()
    for (const el of finite) targets.add(el)
    finite.clear()
    const samples: Sample[] = []
    for (const animation of svg.getAnimations({ subtree: true })) {
      if (animation.effect?.getTiming().iterations === Infinity) continue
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
      if (finite.has(el) || !driven.has(el)) targets.add(el)
    }
    for (const el of targets) {
      if (!el.isConnected || !indices.has(el)) continue
      const loop = driven.get(el)
      if (loop && !finite.has(el)) {
        samples.push({ index: indices.get(el)!, override: false })
        continue
      }
      if (loop) sync(loop)
      const value = sample(el)
      if (loop) value.override = true
      samples.push(value)
    }
    if (finite.size) schedule()
    return samples
  }

  function schedule() {
    if (!send || frame) return
    const tick = () => {
      frame = 0
      send?.(capture())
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
