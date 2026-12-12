import { useCallback, useLayoutEffect, useMemo, useRef, type CSSProperties, type JSX } from 'react'

export interface AnimatedEffortOption {
  value: string
  label: string
}

const DURATION_MS = 300
const BOUNCE = 0.1
const BLUR_PX = '4px'

function buildSpringLinearEasing(durationMs: number, bounce: number, samples = 32): string {
  const zeta = 1 - bounce
  const omega = (2 * Math.PI) / (durationMs / 1000)
  const omegaD = omega * Math.sqrt(Math.max(0.0001, 1 - zeta * zeta))
  const points: string[] = []
  for (let i = 0; i <= samples; i++) {
    const progress = i / samples
    if (i === 0) {
      points.push('0')
      continue
    }
    if (i === samples) {
      points.push('1')
      continue
    }
    const t = (progress * durationMs) / 1000
    const decay = Math.exp(-zeta * omega * t)
    const value = 1 - decay * (Math.cos(omegaD * t) + (zeta / Math.sqrt(1 - zeta * zeta)) * Math.sin(omegaD * t))
    points.push(value.toFixed(4))
  }
  return `linear(${points.join(', ')})`
}

const SPRING_EASING = buildSpringLinearEasing(DURATION_MS, BOUNCE)

function resolveTiming(): KeyframeAnimationOptions {
  const supportsLinear = typeof CSS !== 'undefined' && typeof CSS.supports === 'function' && CSS.supports('animation-timing-function', 'linear(0, 1)')
  return {
    duration: DURATION_MS,
    easing: supportsLinear ? SPRING_EASING : 'ease-out',
    fill: 'both'
  }
}

function canAnimate(): boolean {
  if (typeof window === 'undefined' || typeof Element === 'undefined') return false
  if (typeof Element.prototype.animate !== 'function') return false
  const configured = document.documentElement.dataset.reduceMotion
  if (configured === 'on') return false
  if (configured !== 'off' && window.matchMedia?.('(prefers-reduced-motion: reduce)').matches) return false
  return true
}

function commitAndCancel(animation: Animation): void {
  animation.onfinish = null
  const target = animation.effect instanceof KeyframeEffect ? animation.effect.target : null
  if (animation.playState !== 'idle' && target?.isConnected && target.getClientRects().length > 0) {
    try {
      animation.commitStyles()
    } catch {
      // Ignore if target became unrendered mid-frame.
    }
  }
  animation.cancel()
}

export function AnimatedEffortLabel({
  effortKey,
  label,
  options,
  className,
  style,
  muted = false
}: {
  effortKey: string
  label: string
  options: readonly AnimatedEffortOption[]
  className?: string
  style?: CSSProperties
  muted?: boolean
}): JSX.Element {
  const rootRef = useRef<HTMLSpanElement>(null)
  const layersRef = useRef<HTMLSpanElement>(null)
  const animationsRef = useRef<Animation[]>([])
  const lastEffortRef = useRef<string | null>(null)
  const lastSignatureRef = useRef<string | null>(null)

  const allOptions = useMemo(() => {
    const map = new Map<string, string>()
    for (const option of options) map.set(option.value, option.label)
    map.set(effortKey, label)
    return Array.from(map, ([value, text]) => ({ value, label: text }))
  }, [effortKey, label, options])

  const sync = useCallback(() => {
    const root = rootRef.current
    const layers = layersRef.current
    if (!root || !layers) return

    const nodes = Array.from(layers.querySelectorAll<HTMLElement>('[data-reasoning-effort]'))
    const activeNode = nodes.find((node) => node.dataset.reasoningEffort === effortKey)
    if (!activeNode) return

    const targetWidth = parseFloat(getComputedStyle(activeNode).width)
    const animateEnabled = canAnimate()
    const signature = `${effortKey}:${label}:${targetWidth}:${animateEnabled}`
    if (lastSignatureRef.current === signature) return

    const prevEffort = lastEffortRef.current
    const shouldTransition = prevEffort !== null && prevEffort !== effortKey && animateEnabled && targetWidth > 0
    lastEffortRef.current = effortKey
    lastSignatureRef.current = signature

    animationsRef.current.forEach(commitAndCancel)
    animationsRef.current = []

    const blur = getComputedStyle(layers).getPropertyValue('--effort-blur').trim() || BLUR_PX
    const targets: Array<[HTMLElement, Record<string, string>]> = [
      ...(targetWidth > 0 ? [[root, { width: `${targetWidth}px` }] as [HTMLElement, Record<string, string>]] : []),
      ...nodes.map((node): [HTMLElement, Record<string, string>] => [
        node,
        {
          opacity: node === activeNode ? '1' : '0',
          filter: node === activeNode ? 'blur(0px)' : `blur(${blur})`
        }
      ])
    ]

    if (!shouldTransition) {
      if (targetWidth <= 0) root.style.width = ''
      for (const [element, to] of targets) Object.assign(element.style, to)
      return
    }

    const timing = resolveTiming()
    const nextAnimations: Animation[] = []
    for (const [element, to] of targets) {
      const computed = getComputedStyle(element)
      const from: Record<string, string> = {}
      for (const prop of Object.keys(to)) {
        from[prop] = computed.getPropertyValue(prop)
      }
      const anim = element.animate([from, to], timing)
      anim.onfinish = () => commitAndCancel(anim)
      nextAnimations.push(anim)
    }
    animationsRef.current = nextAnimations
  }, [effortKey, label])

  useLayoutEffect(() => {
    sync()
  }, [allOptions, sync])

  useLayoutEffect(() => {
    const layers = layersRef.current
    if (!layers || typeof ResizeObserver === 'undefined') return undefined
    const observer = new ResizeObserver(() => sync())
    observer.observe(layers)
    return () => observer.disconnect()
  }, [sync])

  useLayoutEffect(() => () => {
    animationsRef.current.forEach((anim) => anim.cancel())
    animationsRef.current = []
    lastEffortRef.current = null
    lastSignatureRef.current = null
  }, [])

  const isPersistent = effortKey === 'persistent'
  const isHighlighted = effortKey === 'ultra'

  return (
    <span
      ref={rootRef}
      className={className ? `model-picker-trigger-effort ${className}` : 'model-picker-trigger-effort'}
      data-reasoning-effort={effortKey}
      data-persistent={isPersistent || undefined}
      data-highlighted={isHighlighted || undefined}
      data-muted={muted || undefined}
      style={style}
    >
      <span className="model-picker-trigger-effort__sr">{label}</span>
      <span className="model-picker-trigger-effort__viewport" aria-hidden>
        <span ref={layersRef} className="model-picker-trigger-effort__layers">
          {allOptions.map((option) => (
            <span
              key={option.value}
              className="model-picker-trigger-effort__text"
              data-reasoning-effort={option.value}
              data-persistent={option.value === 'persistent' || undefined}
              data-highlighted={option.value === 'ultra' || undefined}
            >
              {option.label}
            </span>
          ))}
        </span>
      </span>
    </span>
  )
}
