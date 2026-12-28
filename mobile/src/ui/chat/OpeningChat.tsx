import { useEffect, useState, type ReactNode } from 'react'
import { StyleSheet, View } from 'react-native'
import Animated, { cancelAnimation, Easing, ReduceMotion, useAnimatedStyle, useSharedValue, withRepeat, withTiming } from 'react-native-reanimated'
import { scheduleOnRN } from 'react-native-worklets'
import { useI18n } from '../../i18n'
import { HOP_LOOP_MS, HOP_MASCOT_SIZE, HopMascot } from '../mascot/HopMascot'
import { QUIET_MS, useReducedMotion } from '../motion'
import { Txt } from '../parts'
import { metrics } from '../theme'

const FADE_MS = 180
const SIZE = 40

function HoppingMascot() {
  const still = useReducedMotion()
  const squash = useSharedValue(0)
  const grip = useSharedValue(0)
  const beat = useSharedValue(0)
  const busy = useSharedValue(1)
  useEffect(() => {
    beat.set(withRepeat(withTiming(1, { duration: HOP_LOOP_MS, easing: Easing.linear, reduceMotion: ReduceMotion.Never }), -1, false, undefined, ReduceMotion.Never))
    return () => cancelAnimation(beat)
  }, [beat])
  return (
    <View style={styles.mascot} importantForAccessibility="no-hide-descendants" aria-hidden>
      <View style={styles.scaled}>
        <HopMascot pose={{ squash, grip, beat, busy }} still={still} />
      </View>
    </View>
  )
}

export function OpeningChat({ waiting, bottom }: { waiting: boolean; bottom: number }) {
  const { t } = useI18n()
  const [mounted, setMounted] = useState(false)
  // The composer can grow as the chat arrives, and the mascot must not jump while it fades out.
  const [place, setPlace] = useState(bottom)
  if (waiting && place !== bottom) setPlace(bottom)
  const shown = useSharedValue(0)
  useEffect(() => {
    if (waiting) {
      const timer = setTimeout(() => {
        setMounted(true)
        shown.set(withTiming(1, { duration: FADE_MS }))
      }, QUIET_MS)
      return () => clearTimeout(timer)
    }
    shown.set(
      withTiming(0, { duration: FADE_MS }, (finished) => {
        if (finished) scheduleOnRN(setMounted, false)
      }),
    )
  }, [waiting, shown])
  const style = useAnimatedStyle(() => ({ opacity: shown.get() }))
  if (!mounted) return null
  return (
    <Animated.View
      pointerEvents="none"
      accessible
      accessibilityRole="progressbar"
      accessibilityLabel={t('chat.catchingUp')}
      accessibilityLiveRegion="polite"
      style={[styles.row, { bottom: place }, style]}
    >
      <HoppingMascot />
      <Txt tone="secondary">{t('chat.catchingUp')}</Txt>
    </Animated.View>
  )
}

export function OpenedChat({ waited, children }: { waited: boolean; children: ReactNode }) {
  const shown = useSharedValue(waited ? 0 : 1)
  useEffect(() => {
    shown.set(withTiming(1, { duration: FADE_MS }))
  }, [shown])
  const style = useAnimatedStyle(() => ({ opacity: shown.get() }))
  return <Animated.View style={[styles.fill, style]}>{children}</Animated.View>
}

const styles = StyleSheet.create({
  fill: { flex: 1 },
  row: { position: 'absolute', left: metrics.gutter, right: metrics.gutter, flexDirection: 'row', alignItems: 'center', gap: 10 },
  mascot: { width: SIZE, height: SIZE, alignItems: 'center', justifyContent: 'center' },
  scaled: { transform: [{ scale: SIZE / HOP_MASCOT_SIZE }] },
})
