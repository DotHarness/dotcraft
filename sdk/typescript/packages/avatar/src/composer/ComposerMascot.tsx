import { useCallback, useEffect, useLayoutEffect, useRef, useState, type AnimationEvent, type CSSProperties } from 'react'
import { AppearanceAvatar } from '../Avatar.js'
import { deriveAppearance, mascotEnergyStyle, mascotPaletteOf, type AvatarPose } from '../index.js'
import { useAvatarCatalog } from '../pack.js'
import { clipPose, type AvatarClip } from '../motionClips.js'
import { useComposerAvatarBehavior } from './useComposerAvatarBehavior.js'
import { consumeMascotHandoff, recordMascotHandoff } from './mascotHandoff.js'
import { useComposerProfile } from './useComposerProfile.js'
import { useComposerMotion } from './useComposerMotion.js'
import { MASCOT_SIZE, MASCOT_SCALE, MASCOT_HIDDEN_RATIO, MASCOT_RAISE, MASCOT_SLEEP_AFTER_MS, MASCOT_WAVE_DURATION_MS, MASCOT_WAVE_SETTLE_MS, MASCOT_SPARKLES, MASCOT_SIGN_WAVE_AFTER_MS, MASCOT_IDLE_FIDGETS, MASCOT_ACTIVE_IDLE_MOTIONS, isMascotIdleFidget } from './constants.js'
import { useMascotActiveIdle } from './useMascotActiveIdle.js'
import { useSharedAnimationClock } from '../sharedClock.js'
import type { ComposerMascotProps, ComposerMascotContext, MascotExpression, MascotLight } from './types.js'

type ClickReaction = 'wave' | 'hop-wave' | 'nod' | 'bow'
const CLICK_REACTIONS: readonly ClickReaction[] = ['wave', 'hop-wave', 'nod', 'bow']
const IDLE_PLAN = { motions: [...MASCOT_ACTIVE_IDLE_MOTIONS, ...MASCOT_IDLE_FIDGETS] }

interface PlayingClip { id: AvatarClip; sequence: number; layer: 'reaction' | 'sleep'; after?: () => void }
export function ComposerMascot({ name, catalog, appearance, appearanceOf, motion = 'system', projection, theme = 'dark', focused = false, dragOver = false, bounceSignal = 0, sendSignal = 0, interaction, reasoningEffort = 'off', speed = 'standard', anchorOffset = 0, anchorPushSignal = 0, handoff = false, beside, listening = false, catchSignal = 0, celebrateSignal = 0, outfitSignal = 0, renderCharacter, renderMenu, onNameRendered }: ComposerMascotProps) {
  const activeCatalog = useAvatarCatalog(catalog)
  const resolveAppearance = useCallback((target: string) => (appearanceOf ? appearanceOf(target) : deriveAppearance(target, activeCatalog.registry)), [appearanceOf, activeCatalog.registry])
  const reduced = !useComposerMotion(motion)
  const { avatar, profileTransition, profileTransitionRevision } = useComposerProfile(name, reduced, resolveAppearance, activeCatalog.registry)
  const look = appearance && !avatar ? appearance : resolveAppearance(avatar ?? '')
  useEffect(() => { onNameRendered?.(avatar) }, [avatar, onNameRendered])
  const [menuPos, setMenuPos] = useState<{ x: number; y: number } | null>(null)
  const [ambientSleeping, setSleeping] = useState(false)
  const sleeping = ambientSleeping || interaction?.expression === 'sleep'
  const [wave, setWave] = useState<'greeting' | 'working' | null>(null)
  const waving = wave === 'greeting'
  const [greetingSequence, setGreetingSequence] = useState(0)
  const [startled, setStartled] = useState(false)
  const [launching, setLaunching] = useState(false)
  const [cheering, setCheering] = useState(false)
  const [sparkling, setSparkling] = useState(false)
  const [shaking, setShaking] = useState(false)
  const [nodding, setNodding] = useState(false)
  const [landing, setLanding] = useState(false)
  const [pushLift, setPushLift] = useState(false)
  const [catching, setCatching] = useState(false)
  const [suiting, setSuiting] = useState(false)
  const [playing, setPlaying] = useState<PlayingClip | null>(null)
  const playingRef = useRef(playing)
  playingRef.current = playing
  const clipSequenceRef = useRef(0)
  const lastClickRef = useRef<ClickReaction | null>(null)
  const rootRef = useRef<HTMLDivElement | null>(null)
  useSharedAnimationClock(rootRef)
  const clearGestureRef = useRef<() => void>(() => {})

  const baseExpression: MascotExpression =
    interaction?.expression ?? (dragOver ? 'operator' : focused ? 'happy' : 'neutral')
  const light: MascotLight = interaction?.light ?? 'default'
  const hasMenu = renderMenu != null
  const bubble = interaction?.bubble ?? null
  const holdSign = interaction?.hold === 'sign'
  const reaction = interaction?.reaction
  const longFinish = reaction?.clip === 'celebrate'

  const canTravel = !projection && !reduced && !dragOver && !listening && !bubble && !holdSign && menuPos == null
  const ambient = canTravel && !focused && baseExpression === 'neutral' && light === 'default'
  const resting = sleeping || playing?.layer === 'sleep'
  const idle = useMascotActiveIdle({
    enabled: ambient && !resting,
    composer: canTravel && !resting ? { focused, sendSignal, rootRef } : undefined,
    onStart: () => clearGestureRef.current(),
    plan: () => IDLE_PLAN
  })
  const traveling = idle.activeIdle != null && !isMascotIdleFidget(idle.activeIdle.motion)
  const laptopActive =
    !traveling &&
    !sleeping &&
    !dragOver &&
    !holdSign &&
    bubble == null &&
    baseExpression === 'operator' &&
    light === 'default'
  const expression: MascotExpression = sleeping ? 'sleep' : waving ? 'happy' : baseExpression
  const semanticAvatarPose: AvatarPose = light === 'error'
    ? 'blocked'
    : light === 'success' && !longFinish
      ? 'done'
      : sleeping
        ? 'sleep'
        : waving
          ? 'greeting'
          : holdSign || bubble != null
            ? 'waiting'
            : laptopActive
              ? 'working'
              : 'idle'
  const fidget = idle.activeIdle && isMascotIdleFidget(idle.activeIdle.motion) ? idle.activeIdle.motion : undefined
  const play = useCallback((id: AvatarClip, layer: PlayingClip['layer'], after?: () => void) => {
    clearGestureRef.current()
    setPlaying({ id, layer, after, sequence: ++clipSequenceRef.current })
  }, [])
  const completeClip = useCallback((sequence: number) => {
    const current = playingRef.current
    if (current?.sequence !== sequence) return
    setPlaying(null)
    current.after?.()
  }, [])
  const avatarBehavior = useComposerAvatarBehavior({
    semanticPose: semanticAvatarPose,
    baseExpression,
    focused,
    dragOver,
    sleeping,
    waving,
    activeIdle: idle.activeIdle != null || playing != null,
    projected: projection?.ambient,
    directionalGestures: !projection,
    bounceSignal,
    reducedMotion: reduced
  })
  clearGestureRef.current = avatarBehavior.clearGesture
  const mascotPalette = mascotPaletteOf(look, activeCatalog.registry)
  const activity: ComposerMascotContext["activity"] = light === 'error'
    ? 'error'
    : light === 'success'
      ? 'success'
      : sleeping
        ? 'sleeping'
        : dragOver
          ? 'dragging'
          : holdSign
            ? 'decision'
            : baseExpression === 'operator'
              ? 'working'
              : focused
                ? 'focused'
                : 'idle'
  const context: ComposerMascotContext = {
    size: MASCOT_SIZE,
    activity,
    expression,
    light,
    submitRevision: bounceSignal,
    reasoningEffort,
    speed,
    reducedMotion: reduced
  }
  useLayoutEffect(() => {
    if (!handoff) return undefined
    const el = rootRef.current
    if (!el) return undefined
    let timer = 0
    const dy = reduced ? null : consumeMascotHandoff(el)
    if (dy != null) {
      const rising = dy > 0
      el.style.transition = 'none'
      el.style.transform = `translateY(${dy}px)`
      void el.offsetHeight
      el.style.transition = rising
        ? 'transform 420ms cubic-bezier(0.34, 1.56, 0.64, 1)'
        : 'transform 300ms cubic-bezier(0.55, 0, 0.8, 0.9)'
      el.style.transform = 'translateY(0)'
      if (rising) setStartled(true)
      timer = window.setTimeout(() => {
        el.style.transition = ''
        el.style.transform = ''
        if (!rising) setLanding(true)
      }, rising ? 430 : 310)
    }
    return () => {
      window.clearTimeout(timer)
      recordMascotHandoff(el)
    }
  }, [handoff])

  const previousAnchorOffsetRef = useRef(anchorOffset)
  useLayoutEffect(() => {
    const el = rootRef.current
    const previousOffset = previousAnchorOffsetRef.current
    previousAnchorOffsetRef.current = anchorOffset
    if (!el || previousOffset === anchorOffset || reduced) return undefined

    if (anchorOffset > previousOffset) {

      el.style.transition = ''
      el.style.transform = ''
      setLanding(false)
      return undefined
    }

    const currentVisualTop = el.getBoundingClientRect().top
    const offsetDelta = anchorOffset - previousOffset
    el.style.transition = 'none'
    el.style.transform = ''
    const targetTop = el.getBoundingClientRect().top
    const dy = currentVisualTop + offsetDelta - targetTop
    if (Math.abs(dy) < 1) return undefined

    const rising = dy > 0
    let timer = 0
    el.style.transform = `translateY(${dy}px)`
    void el.offsetHeight
    el.style.transition = rising
      ? 'transform 420ms cubic-bezier(0.34, 1.56, 0.64, 1)'
      : 'transform 300ms cubic-bezier(0.55, 0, 0.8, 0.9)'
    el.style.transform = 'translateY(0)'
    if (rising) {
      setStartled(true)
    } else {

      setStartled(false)
      setPushLift(false)
    }
    timer = window.setTimeout(() => {
      el.style.transition = ''
      el.style.transform = ''
      if (!rising) setLanding(true)
    }, rising ? 430 : 310)

    return () => window.clearTimeout(timer)
  }, [anchorOffset])

  const previousAnchorPushSignalRef = useRef(anchorPushSignal)
  useEffect(() => {
    if (anchorPushSignal === previousAnchorPushSignalRef.current) return
    previousAnchorPushSignalRef.current = anchorPushSignal
    if (!reduced) setPushLift(true)
  }, [anchorPushSignal])

  const prevBounceRef = useRef(bounceSignal)
  useEffect(() => {
    if (bounceSignal === prevBounceRef.current) return
    prevBounceRef.current = bounceSignal
    if (!reduced && !traveling) setLaunching(true)
  }, [bounceSignal, reduced, traveling])

  const prevCatchRef = useRef(catchSignal)
  useEffect(() => {
    if (catchSignal === prevCatchRef.current) return
    prevCatchRef.current = catchSignal
    if (!reduced) setCatching(true)
  }, [catchSignal])

  const prevCelebrateRef = useRef(celebrateSignal)
  useEffect(() => {
    if (celebrateSignal === prevCelebrateRef.current) return
    prevCelebrateRef.current = celebrateSignal
    if (reduced) return
    setCheering(true)
    setSparkling(true)
  }, [celebrateSignal])

  const prevOutfitRef = useRef(outfitSignal)
  useEffect(() => {
    if (outfitSignal === prevOutfitRef.current) return
    prevOutfitRef.current = outfitSignal
    if (!reduced) setSuiting(true)
  }, [outfitSignal])

  const prevLightRef = useRef(light)
  useEffect(() => {
    const prev = prevLightRef.current
    prevLightRef.current = light
    if (light === prev || reduced) return
    if (light === 'success' && !longFinish) {
      setCheering(true)
      setSparkling(true)
    } else if (light === 'error') {
      setShaking(true)
    }
  }, [light])

  useEffect(() => {
    if (!ambient) {
      setSleeping(false)
      setPlaying((current) => (current?.layer === 'sleep' ? null : current))
      return
    }
    if (resting || idle.activeIdle) return
    const timer = window.setTimeout(() => {
      play('stretch', 'sleep', () => play('doze', 'sleep', () => setSleeping(true)))
    }, MASCOT_SLEEP_AFTER_MS)
    return () => window.clearTimeout(timer)
  }, [ambient, idle.activityRevision, resting, idle.activeIdle, play])

  const wake = useCallback(() => {
    setSleeping(false)
    if (!reduced) play('wake', 'reaction')
  }, [reduced, play])

  useEffect(() => {
    if (semanticAvatarPose !== 'waiting' || reduced || playing) return
    const timer = window.setTimeout(() => play('sign-wave', 'reaction'), MASCOT_SIGN_WAVE_AFTER_MS)
    return () => window.clearTimeout(timer)
  }, [semanticAvatarPose, reduced, playing, play])

  useEffect(() => {
    if (!reaction || reduced) return
    idle.cancel()
    play(reaction.clip, 'reaction')
  }, [reaction?.key])

  const react = (): void => {
    if (reduced || wave || playingRef.current?.layer === 'reaction') return
    if (semanticAvatarPose === 'working') {
      setWave('working')
      return
    }
    if (semanticAvatarPose === 'waiting') {
      play('sign-wave', 'reaction')
      return
    }
    const pool = semanticAvatarPose === 'idle' ? CLICK_REACTIONS.filter((id) => id !== lastClickRef.current) : ['wave' as const]
    const pick = pool[Math.floor(Math.random() * pool.length)]
    lastClickRef.current = pick
    idle.cancel()
    if (pick !== 'wave') {
      play(pick, 'reaction')
      return
    }
    setPlaying(null)
    setWave('greeting')
    setGreetingSequence((value) => value + 1)
  }

  const waveInterrupted = wave === 'working' && !laptopActive
  useEffect(() => {
    if (!wave) return
    if (waveInterrupted || reduced) {
      setWave(null)
      return
    }
    const duration = MASCOT_WAVE_DURATION_MS + (wave === 'greeting' ? MASCOT_WAVE_SETTLE_MS : 0)
    const timer = window.setTimeout(() => setWave(null), duration)
    return () => window.clearTimeout(timer)
  }, [wave, waveInterrupted, reduced])

  useEffect(() => {
    if (!focused || reduced || traveling) return
    const onKeyDown = (event: KeyboardEvent): void => {
      if (event.ctrlKey || event.metaKey || event.altKey) return
      setNodding(true)
    }
    window.addEventListener('keydown', onKeyDown)
    return () => window.removeEventListener('keydown', onKeyDown)
  }, [focused, reduced, traveling])

  const onAnimationEnd = (event: AnimationEvent<HTMLDivElement>): void => {
    idle.onAnimationEnd(event)
    switch (event.animationName) {
      case 'dca-action-wave-arm':
        setWave(null)
        break
      case 'composer-mascot-launch':
        setLaunching(false)
        break
      case 'composer-mascot-cheer':
        setCheering(false)
        break
      case 'composer-mascot-sparkle':
        setSparkling(false)
        break
      case 'composer-mascot-shake':
        setShaking(false)
        break
      case 'composer-mascot-startle':
        setStartled(false)
        break
      case 'composer-mascot-nod':
        setNodding(false)
        break
      case 'composer-mascot-land':
        setLanding(false)
        break
      case 'composer-mascot-push-lift':
        setPushLift(false)
        break
      case 'composer-mascot-catch':
        setCatching(false)
        break
      case 'composer-mascot-suit':
        setSuiting(false)
        break
    }
  }

  const poseTransform = sleeping
    ? 'translateY(2px) rotate(2.6deg) scale(0.985)'
    : light === 'error'
      ? 'translateY(2px) rotate(-3deg) scale(0.98)'
      : 'scale(1)'

  const shotClass = suiting
    ? 'composer-mascot-suit'
    : catching
      ? 'composer-mascot-catch'
      : cheering
    ? 'composer-mascot-cheer'
    : shaking
      ? 'composer-mascot-shake'
      : pushLift
        ? 'composer-mascot-push-lift'
      : startled
        ? 'composer-mascot-startle'
        : landing
          ? 'composer-mascot-land'
          : launching
            ? 'composer-mascot-launch'
            : nodding
              ? 'composer-mascot-nod'
              : undefined

  const loopClass = sleeping
    ? 'composer-mascot-sleep-breathe'
    : dragOver
      ? 'composer-mascot-eager'
      : laptopActive
        ? null
        : baseExpression === 'operator' && light === 'default'
          ? 'composer-mascot-think'
          : 'composer-mascot-breathe'

  const rootClassName =
    [
      idle.className,
      sleeping ? 'composer-mascot-sleeping' : null,
    ]
      .filter(Boolean)
      .join(' ') || undefined

  const clip = playing?.id ?? fidget
  const pose = clip ? clipPose(clip) : waving ? avatarBehavior.pose : projection?.pose ?? avatarBehavior.pose
  const reactionSequence = projection?.pose === 'greeting' || projection?.pose === 'acknowledge' ? projection.sequence : 0
  const character = <AppearanceAvatar appearance={look} catalog={activeCatalog} size={MASCOT_SIZE} state={pose} projected={!!projection}
    workWave={wave === 'working' || projection?.workWave}
    expression={projection?.direction ? 'operator' : projection?.pose === 'greeting' ? 'happy' : avatarBehavior.expression}
    gesture={projection?.direction ?? avatarBehavior.gesture}
    gestureSequence={avatarBehavior.gestureSequence} onGestureComplete={avatarBehavior.completeGesture}
    clip={clip} clipSequence={playing?.sequence ?? -(idle.activityRevision + 1)} onClipComplete={completeClip}
    eventSequence={bounceSignal + greetingSequence + reactionSequence} motion={reduced ? 'off' : 'on'} />
  return (
    <div

      aria-hidden={interaction || beside != null ? undefined : true}
      data-composer-mascot-motion={reduced ? 'off' : 'on'}
      data-composer-avatar-pose={semanticAvatarPose}
      ref={rootRef}
      className={rootClassName}
      data-mascot-name={avatar ?? ''}
      data-mascot-theme={theme}
      data-mascot-effort={reasoningEffort}
      data-mascot-speed={speed}
      data-mascot-profile-transition={profileTransition ? 'active' : 'idle'}
      data-mascot-listening={listening && !reduced ? 'true' : undefined}
      {...idle.attributes}
      data-mascot-anchor-offset={anchorOffset}
      onAnimationEnd={onAnimationEnd}
      style={{
        ...mascotEnergyStyle(mascotPalette),
        '--mascot-profile-from-accent': profileTransition?.fromAccent ?? mascotPalette.accent,
        '--mascot-profile-to-accent': profileTransition?.toAccent ?? mascotPalette.accent,
        position: 'absolute',
        right: '40px',
        top: `${-(MASCOT_SIZE * (1 - MASCOT_HIDDEN_RATIO)) - MASCOT_RAISE - anchorOffset}px`,
        zIndex: 0,
        pointerEvents: 'none'
      } as CSSProperties}
    >
      {bubble && (
        <div
          style={{
            position: 'absolute',
            right: 0,
            bottom: 'calc(100% + 8px)',
            zIndex: 5,
            pointerEvents: 'auto'
          }}
        >
          {bubble}
        </div>
      )}
      {beside != null && <div className="composer-mascot-beside">{beside}</div>}
      <div
        key={profileTransitionRevision}
        aria-hidden={interaction ? undefined : true}
        className="composer-mascot-motion composer-mascot-stage"
        style={{
          '--mascot-idle-stage-scale': MASCOT_SCALE,
          transformOrigin: 'bottom center',
          transform: `scale(${MASCOT_SCALE})`,

          filter: `drop-shadow(0 5.3px 7.3px color-mix(in srgb, ${mascotPalette.shadow} 20%, transparent))`
        } as CSSProperties}
      >
        <div
          className="composer-mascot-travel"
          style={{
            transformOrigin: 'bottom center',
            transition: traveling ? 'none' : 'transform 280ms cubic-bezier(0.34, 1.56, 0.64, 1)',
            transform: poseTransform
          }}
        >
          <div className={shotClass ? `composer-mascot-lift ${shotClass}` : 'composer-mascot-lift'}>
            <div className={loopClass ? `composer-mascot-body ${loopClass}` : 'composer-mascot-body'}>
              <div
                className="composer-mascot-jelly composer-mascot-trail"
                style={{ pointerEvents: 'auto', cursor: hasMenu ? 'context-menu' : undefined }}
                onMouseEnter={sleeping ? wake : undefined}
                onClick={() => {
                  if (sleeping) wake()
                  else react()
                }}
                onContextMenu={
                  hasMenu
                    ? (e) => {
                        e.preventDefault()
                        setMenuPos({ x: e.clientX, y: e.clientY })
                      }
                    : undefined
                }
              >
                <div className="composer-mascot-fast-echo">
                  <div className="composer-mascot-character-stage">
                    {renderCharacter ? renderCharacter(character, context) : character}
                  </div>
                </div>
              </div>
            </div>
          </div>
        </div>

        {sleeping && (
          <div aria-hidden className="composer-mascot-zzz">
            <span>z</span>
            <span>z</span>
            <span>z</span>
          </div>
        )}
        {listening && !reduced && (
          <div aria-hidden className="composer-mascot-listen"><i /><i /></div>
        )}
        {catching && <div aria-hidden className="composer-mascot-absorb" />}
        {suiting && <div aria-hidden className="composer-mascot-suit-ring"><i /><i /><i /><i /><i /><i /></div>}
        {sparkling && (
          <div aria-hidden className="composer-mascot-sparkles">
            {MASCOT_SPARKLES.map((s, i) => (
              <i
                key={i}
                style={{ '--dx': s.dx, '--dy': s.dy, animationDelay: s.delay } as CSSProperties}
              />
            ))}
          </div>
        )}
      </div>

      {menuPos && renderMenu?.(menuPos, () => setMenuPos(null))}
    </div>
  )
}
