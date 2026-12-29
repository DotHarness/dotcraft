import { useEffect, useImperativeHandle, useRef, useState, type Ref } from 'react'
import { Platform, StyleSheet, View, type ScrollView, type ScrollViewProps } from 'react-native'
import { GestureDetector, GestureStateManager, usePanGesture } from 'react-native-gesture-handler'
import { KeyboardChatScrollView, type KeyboardChatScrollViewProps } from 'react-native-keyboard-controller'
import Animated, {
  cancelAnimation,
  Easing,
  Extrapolation,
  interpolate,
  measure,
  ReduceMotion,
  useAnimatedRef,
  useAnimatedStyle,
  useScrollOffset,
  useSharedValue,
  type AnimatedRef,
  type SharedValue,
  withDelay,
  withRepeat,
  withSequence,
  withTiming,
} from 'react-native-reanimated'
import { scheduleOnRN } from 'react-native-worklets'
import { useComputerLink } from '../app-state/SessionContext'
import { HOP_LOOP_MS, HOP_MASCOT_SIZE, HopMascot } from './mascot/HopMascot'
import { useReducedMotion } from './motion'

const SLOP = 6
const DRAG_RATE = 0.6
const TRIGGER = 72
const OVERDRAG_RATE = 0.25
const MAX_GAP = 132
const HOLD = 80
const FOOTING = 4
const LIFT = 10
const DROP_MS = 130
const LANDED_MS = DROP_MS + 330
// Keeps a refresh that settles at once from cutting the landing short.
const MIN_REFRESH_MS = LANDED_MS + HOP_LOOP_MS
const CROUCH_MS = 130
const JUMP_MS = 340
const PERCH_MS = 170
const PERCH_RISE = 1
const BEHIND_BAR = { x: 0, y: -20, scale: 0.7, opacity: 1, rise: 0 }
const IN_PLACE = { x: 0, y: 28, scale: 0.6, opacity: 0, rise: 0 }

export interface MascotPerch {
  ref: AnimatedRef<View>
  shown: SharedValue<number>
}

type Phase = 'idle' | 'pulling' | 'refreshing'

function gapFor(distance: number): number {
  'worklet'
  const pulled = Math.max(0, distance) * DRAG_RATE
  return pulled <= TRIGGER ? pulled : Math.min(MAX_GAP, TRIGGER + (pulled - TRIGGER) * (OVERDRAG_RATE / DRAG_RATE))
}

/** Height of the arc that climbs `climb` and comes down onto its end from `rise` above it. */
function arcFor(climb: number, rise: number): number {
  return (climb + 2 * rise + 2 * Math.sqrt(rise * (rise + climb))) / 4
}

export function RefreshScrollView({
  chatKey,
  top = 0,
  scrollRef,
  perch,
  keyboard,
  children,
  ...props
}: ScrollViewProps & {
  chatKey?: string
  top?: number
  scrollRef?: Ref<ScrollView>
  perch?: MascotPerch
  keyboard?: Pick<KeyboardChatScrollViewProps, 'keyboardLiftBehavior' | 'offset'>
}) {
  const link = useComputerLink()
  const still = useReducedMotion()
  const [phase, setPhase] = useState<Phase>('idle')
  const mounted = useRef(true)
  const pulled = useRef(false)
  const frame = useAnimatedRef<View>()
  const perchRef = perch?.ref
  const perchShown = perch?.shown
  const scroller = useAnimatedRef<Animated.ScrollView>()
  const offset = useScrollOffset(scroller)
  const startX = useSharedValue(0)
  const startY = useSharedValue(0)
  const gap = useSharedValue(0)
  const home = useSharedValue(top > 0 ? BEHIND_BAR : IN_PLACE)
  const trip = useSharedValue(0)
  const arc = useSharedValue(0)
  const lift = useSharedValue(0)
  const out = useSharedValue(0)
  const squash = useSharedValue(0)
  const grip = useSharedValue(0)
  const beat = useSharedValue(0)
  const busy = useSharedValue(0)

  useEffect(() => {
    mounted.current = true
    return () => {
      mounted.current = false
      cancelAnimation(beat)
    }
  }, [beat])

  useEffect(() => () => perchShown?.set(1), [perchShown])

  // A browser turns the pull's release into a click on the row the pull began on.
  useEffect(() => {
    if (Platform.OS !== 'web') return
    const node = frame.current as unknown as HTMLElement
    const swallow = (event: MouseEvent) => {
      if (pulled.current) event.stopPropagation()
    }
    node.addEventListener('click', swallow, true)
    return () => node.removeEventListener('click', swallow, true)
  }, [frame])

  useImperativeHandle(scrollRef, () => scroller.current as unknown as ScrollView, [scroller])

  // The two mascots overlap exactly when they trade places. Both change on the UI thread, because a
  // render in between would show both or neither for a frame.
  const trade = (taken: boolean) => {
    'worklet'
    out.set(taken ? 1 : 0)
    perchShown?.set(taken ? 0 : 1)
  }

  const settle = () => {
    cancelAnimation(beat)
    setPhase('idle')
  }

  const leave = () => {
    const { y, rise } = home.get()
    arc.set(arcFor(HOLD - FOOTING - HOP_MASCOT_SIZE / 2 - y, rise))
    busy.set(withTiming(0, { duration: CROUCH_MS, reduceMotion: ReduceMotion.Never }))
    squash.set(
      withSequence(
        withTiming(0.24, { duration: CROUCH_MS, easing: Easing.out(Easing.quad) }),
        withTiming(-0.14, { duration: 90 }),
        withTiming(0, { duration: JUMP_MS - 90 }),
        withTiming(0.18, { duration: 60, easing: Easing.out(Easing.quad) }),
        withTiming(0, { duration: PERCH_MS - 60, easing: Easing.out(Easing.quad) }),
      ),
    )
    grip.set(withDelay(CROUCH_MS, withSequence(withTiming(0.7, { duration: 110 }), withTiming(0, { duration: JUMP_MS - 110 }))))
    trip.set(withDelay(CROUCH_MS, withTiming(0, { duration: JUMP_MS, easing: Easing.linear })))
    gap.set(
      withDelay(
        CROUCH_MS + 60,
        withTiming(0, { duration: JUMP_MS + PERCH_MS - 60, easing: Easing.inOut(Easing.cubic) }, (finished) => {
          if (!finished) return
          trade(false)
          scheduleOnRN(settle)
        }),
      ),
    )
  }

  const refresh = async () => {
    setPhase('refreshing')
    await Promise.allSettled([link.refresh(chatKey), new Promise((resolve) => setTimeout(resolve, MIN_REFRESH_MS))])
    if (mounted.current) leave()
  }

  const pull = () => {
    pulled.current = true
    setPhase('pulling')
  }

  const release = (armed: boolean) => {
    setTimeout(() => (pulled.current = false), 50)
    if (armed) void refresh()
  }

  const pan = usePanGesture({
    enabled: phase !== 'refreshing',
    manualActivation: true,
    onTouchesDown: (event) => {
      'worklet'
      startX.set(event.allTouches[0].absoluteX)
      startY.set(event.allTouches[0].absoluteY)
    },
    onTouchesMove: (event) => {
      'worklet'
      const right = Math.abs(event.allTouches[0].absoluteX - startX.get())
      const down = event.allTouches[0].absoluteY - startY.get()
      if (event.numberOfTouches > 1 || offset.get() > 0.5 || down < -SLOP || (right > SLOP && right > down)) {
        GestureStateManager.fail(event.handlerTag)
      } else if (down > SLOP) {
        GestureStateManager.activate(event.handlerTag)
      }
    },
    onActivate: () => {
      'worklet'
      const from = perchRef ? measure(perchRef) : null
      const area = from ? measure(frame) : null
      if (from && area) {
        home.set({
          x: from.pageX + from.width / 2 - area.pageX - area.width / 2,
          y: from.pageY + from.height / 2 - area.pageY - top,
          scale: from.width / HOP_MASCOT_SIZE,
          opacity: 1,
          rise: PERCH_RISE,
        })
      } else {
        home.set(top > 0 ? BEHIND_BAR : IN_PLACE)
      }
      arc.set(0)
      squash.set(0)
      busy.set(0)
      trade(true)
      scheduleOnRN(pull)
    },
    onUpdate: (event) => {
      'worklet'
      const next = gapFor(event.translationY)
      const along = Math.min(1, next / TRIGGER)
      gap.set(next)
      trip.set(along * along * (3 - 2 * along))
      lift.set(LIFT * along)
      grip.set(along)
      squash.set(interpolate(next, [0, TRIGGER, MAX_GAP], [0, -0.04, -0.12], Extrapolation.CLAMP))
    },
    onDeactivate: (event) => {
      'worklet'
      const armed = !event.canceled && gap.get() >= TRIGGER
      scheduleOnRN(release, armed)
      if (!armed) {
        trip.set(withTiming(0, { duration: 220 }))
        lift.set(withTiming(0, { duration: 220 }))
        grip.set(withTiming(0, { duration: 220 }))
        squash.set(withTiming(0, { duration: 220 }))
        gap.set(
          withTiming(0, { duration: 240 }, (finished) => {
            if (!finished) return
            trade(false)
            scheduleOnRN(settle)
          }),
        )
        return
      }
      gap.set(withTiming(HOLD, { duration: 280, easing: Easing.out(Easing.cubic) }))
      trip.set(withTiming(1, { duration: DROP_MS }))
      lift.set(withTiming(0, { duration: DROP_MS, easing: Easing.in(Easing.quad) }))
      grip.set(withSequence(withTiming(0.75, { duration: DROP_MS }), withTiming(0, { duration: 220, easing: Easing.out(Easing.back(2)) })))
      squash.set(
        withSequence(
          withTiming(-0.12, { duration: DROP_MS }),
          withTiming(0.26, { duration: 80, easing: Easing.out(Easing.quad) }),
          withTiming(-0.06, { duration: 130 }),
          withTiming(0, { duration: 120 }),
        ),
      )
      beat.set(0)
      beat.set(withDelay(LANDED_MS, withRepeat(withTiming(1, { duration: HOP_LOOP_MS, easing: Easing.linear, reduceMotion: ReduceMotion.Never }), -1, false, undefined, ReduceMotion.Never), ReduceMotion.Never))
      busy.set(withDelay(LANDED_MS, withTiming(1, { duration: 160, reduceMotion: ReduceMotion.Never }), ReduceMotion.Never))
    },
  })

  const lowered = useAnimatedStyle(() => ({ transform: [{ translateY: gap.get() }] }))

  const place = useAnimatedStyle(() => {
    const from = home.get()
    const t = trip.get()
    const ground = gap.get() - FOOTING - HOP_MASCOT_SIZE / 2
    return {
      opacity: out.get() * (from.opacity + (1 - from.opacity) * t),
      transform: [
        { translateX: from.x * (1 - t) },
        { translateY: from.y + (ground - lift.get() - from.y) * t - 4 * arc.get() * t * (1 - t) - HOP_MASCOT_SIZE / 2 },
        { scale: from.scale + (1 - from.scale) * t },
      ],
    }
  })

  return (
    <View style={styles.fill}>
      <GestureDetector gesture={pan} touchAction="pan-y">
        <View ref={frame} collapsable={false} style={styles.clip}>
          <Animated.View style={[styles.fill, lowered]}>
            {keyboard ? (
              <KeyboardChatScrollView {...props} {...keyboard} ref={scroller as unknown as Ref<Animated.ScrollView>}>
                {children}
              </KeyboardChatScrollView>
            ) : (
              <Animated.ScrollView {...props} ref={scroller}>
                {children}
              </Animated.ScrollView>
            )}
          </Animated.View>
        </View>
      </GestureDetector>
      <View pointerEvents="none" importantForAccessibility="no-hide-descendants" aria-hidden style={[styles.stage, { top }]}>
        <Animated.View style={place}>
          <HopMascot pose={{ squash, grip, beat, busy }} still={still} />
        </Animated.View>
      </View>
    </View>
  )
}

const styles = StyleSheet.create({
  clip: { flex: 1, overflow: 'hidden' },
  fill: { flex: 1 },
  stage: { position: 'absolute', left: 0, right: 0, alignItems: 'center' },
})
