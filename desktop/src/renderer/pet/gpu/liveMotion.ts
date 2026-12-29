import { matrix } from './motionChannels'
import { readColor } from './paints'
import { rigParts } from './atlas'
import type { Sample } from './scene'

export function liveMotion(svg: SVGSVGElement, loops: Animation[]) {
  const indices = new Map(Array.from(svg.querySelectorAll('*'), (el, i) => [el, i]))
  const driven = new Set(loops.map(a => (a.effect as KeyframeEffect).target))
  const finite = new Set<Element>()
  const changed = new Set<Element>()
  const targets = new Set<Element>()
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
    for (const el of finite) if (!driven.has(el)) targets.add(el)
    finite.clear()
    for (const animation of svg.getAnimations({ subtree: true })) {
      if (animation.effect?.getTiming().iterations === Infinity) continue
      const el = (animation.effect as KeyframeEffect).target
      if (!el || !indices.has(el) || !el.isConnected) continue
      targets.add(el)
      if (animation.pending || animation.playState === 'running') finite.add(el)
    }
    const samples: Sample[] = []
    for (const el of targets) {
      if (el.isConnected && indices.has(el)) samples.push(sample(el))
    }
    if (finite.size) schedule()
    return samples
  }

  function schedule() {
    if (!send || frame) return
    frame = requestAnimationFrame(() => {
      frame = 0
      send?.(capture())
    })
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
      post(capture(true))
    },
    stop() {
      send = undefined
      cancelAnimationFrame(frame)
      frame = 0
      observer.disconnect()
      svg.removeEventListener('transitionrun', schedule)
      svg.removeEventListener('animationstart', schedule)
    }
  }
}
