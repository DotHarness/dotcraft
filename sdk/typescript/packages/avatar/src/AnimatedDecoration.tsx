import { useEffect, useRef, type ReactNode } from 'react'
import { avatarFrame } from './sharedClock.js'
import type { HeadId } from './items.js'
import type { AvatarPose } from './characters.js'
import { HeadDecoration } from './Decorations.js'
import { advanceDecoration, decorationMotionProfiles, fittedMotion, frameTransform, requestDecorationEvent, restFrame, type DecorationClock, type DecorationFrame, type MotionProfile } from './decorationMotion.js'

export function AnimatedDecoration({ id, pose, sequence, enabled, paused, projected, profile: overrideProfile, showShadow = true, children }: {
  id: string; pose: AvatarPose; sequence: number; enabled: boolean; paused: boolean; projected: boolean; profile?: MotionProfile; showShadow?: boolean; children?: ReactNode
}) {
  const art = useRef<SVGGElement>(null)
  const shadow = useRef<SVGEllipseElement>(null)
  const clock = useRef<DecorationClock | null>(null)
  const profile = overrideProfile ?? (decorationMotionProfiles as Record<string, MotionProfile | undefined>)[id] ?? fittedMotion()
  const previousId = useRef(id)
  function paint(frame: DecorationFrame) {
    art.current?.setAttribute('transform', frameTransform(profile, frame))
    shadow.current?.setAttribute('opacity', String(.12 * frame.shadow))
    shadow.current?.setAttribute('rx', String(profile.shadow * (.7 + .3 * frame.shadow)))
  }
  useEffect(() => {
    if (previousId.current !== id || !enabled) { clock.current = null; previousId.current = id }
    clock.current = enabled ? requestDecorationEvent(clock.current, pose) : null
    paint(clock.current?.frame ?? restFrame)
  }, [id, pose, sequence, enabled])
  useEffect(() => {
    if (!enabled || paused) return
    let cancel: () => void
    let last: number | undefined
    const tick = (now: number) => {
      if (!clock.current) return
      clock.current = advanceDecoration(clock.current, profile, last === undefined ? 0 : now - last)
      last = now
      paint(clock.current.frame)
      if (clock.current.phase !== 'rest') cancel = avatarFrame(projected, tick)
    }
    cancel = avatarFrame(projected, tick)
    return () => cancel()
  }, [id, pose, sequence, enabled, paused, profile, projected])
  return <g data-decoration-motion={profile.kind}>
    {showShadow && profile.shadow > 0 && <ellipse ref={shadow} cx={profile.x} cy="404" rx={profile.shadow} ry="7" fill="#243344" opacity=".12" />}
    <g ref={art} transform={frameTransform(profile, restFrame)}>{children ?? <HeadDecoration id={id as HeadId} />}</g>
  </g>
}
