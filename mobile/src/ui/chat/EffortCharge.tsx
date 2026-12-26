import { useEffect, useId } from 'react'
import { Image, StyleSheet, View } from 'react-native'
import Animated, {
  Easing,
  interpolate,
  useAnimatedStyle,
  useFrameCallback,
  useReducedMotion,
  useSharedValue,
  withTiming,
  type SharedValue,
} from 'react-native-reanimated'
import Svg, { Circle, Defs, LinearGradient, Rect, Stop } from 'react-native-svg'
import hueA from '../../../assets/images/effort-hue-a.png'
import hueB from '../../../assets/images/effort-hue-b.png'
import lightA from '../../../assets/images/effort-light-a.png'
import lightB from '../../../assets/images/effort-light-b.png'

export interface ChargeColors {
  start: string
  end: string
}

const ARRIVE = { duration: 800, easing: Easing.inOut(Easing.quad) }
const LEVEL = { duration: 360, easing: Easing.inOut(Easing.quad) }
const TINT = { duration: 280 }
const DRIFT = 6
const FAST_DRIFT = 28
const CELL = 8
const CLOUD_CYCLE_S = 14
const HUE_STOPS = [[0.08, 0], [0.285, 0.1], [0.49, 0.31], [0.695, 0.52], [0.9, 0.62]]
const STAR_GROUPS = [0, 1, 2]
const BURST_MS = 560
const BURST = [
  [0, -50], [25, -44], [44, -25], [50, 0], [44, 25], [25, 44],
  [0, 50], [-25, 44], [-44, 25], [-50, 0], [-44, -25], [-25, -44],
]

function hash(x: number, y: number): number {
  const value = Math.sin(x * 12.9898 + y * 78.233) * 43758.5453
  return value - Math.floor(value)
}

function starField(width: number, height: number) {
  const stars: { x: number; y: number; r: number; group: number }[] = []
  for (let column = 0; column < Math.floor(width / CELL); column++) {
    for (let row = 0; row < Math.floor(height / CELL); row++) {
      const chance = hash(column, row)
      if (chance <= 0.87) continue
      stars.push({
        x: (column + 0.2 + 0.6 * hash(column + 1.3, row + 1.3)) * CELL,
        y: (row + 0.2 + 0.6 * hash(column + 2.7, row + 2.7)) * CELL,
        r: 0.7 + 0.5 * hash(column + 4.1, row + 4.1),
        group: Math.floor(hash(column + 5.9, row + 5.9) * STAR_GROUPS.length),
      })
    }
  }
  return stars
}

function Stars({ group, width, height, clock, drift, presence }: {
  group: number
  width: number
  height: number
  clock: SharedValue<number>
  drift: SharedValue<number>
  presence: SharedValue<number>
}) {
  const stars = starField(width, height).filter((star) => star.group === group)
  const style = useAnimatedStyle(() => ({
    opacity: presence.get() * (0.6 + 0.4 * Math.sin(clock.get() * (2 + 1.7 * group) + 2.1 * group)),
    transform: [{ translateX: -(drift.get() % width) }],
  }))
  return (
    <Animated.View style={[styles.layer, { width: 2 * width }, style]}>
      <Svg width={2 * width} height={height}>
        {[0, width].flatMap((offset) =>
          stars.map(({ x, y, r }) => <Circle key={`${offset + x}-${y}`} cx={offset + x} cy={y} r={r} fill="#ffffff" />),
        )}
      </Svg>
    </Animated.View>
  )
}

/** The cloud images are alpha masks baked from the noise in Desktop's `modelPickerCharge.ts`. */
export function EffortCharge({ active, charged, fast, colors, width, height }: {
  active: boolean
  charged: boolean
  fast: boolean
  colors: ChargeColors
  width: number
  height: number
}) {
  const id = `effort-${useId().replace(/[^a-zA-Z0-9_-]/g, '')}`
  const reduced = useReducedMotion()
  const clock = useSharedValue(0)
  const drift = useSharedValue(0)
  const arrival = useSharedValue(0)
  const level = useSharedValue(0)
  const presence = useSharedValue(0)
  const speed = useSharedValue(DRIFT)
  const loop = useFrameCallback(({ timeSincePreviousFrame }) => {
    const seconds = (timeSincePreviousFrame ?? 0) / 1000
    clock.set(clock.get() + seconds)
    drift.set(drift.get() + speed.get() * seconds)
  }, false)
  const running = active && (charged || fast) && !reduced

  useEffect(() => {
    loop.setActive(running)
  }, [loop, running])
  useEffect(() => {
    if (!active) return
    if (charged) {
      arrival.set(0)
      arrival.set(withTiming(1, ARRIVE))
    }
    level.set(withTiming(charged ? 1 : 0, LEVEL))
  }, [active, arrival, charged, level])
  useEffect(() => {
    presence.set(withTiming(charged || fast ? 1 : 0, LEVEL))
    speed.set(withTiming(fast ? FAST_DRIFT : DRIFT, LEVEL))
  }, [charged, fast, presence, speed])

  const base = useAnimatedStyle(() => ({ backgroundColor: withTiming(colors.start, TINT) }))
  const hue = useAnimatedStyle(() => ({
    opacity: level.get(),
    transform: [{ translateX: (1 - arrival.get()) * width }],
  }))
  const cloudA = useAnimatedStyle(() => ({ opacity: 0.5 + 0.5 * Math.cos((clock.get() * 2 * Math.PI) / CLOUD_CYCLE_S) }))
  const cloudB = useAnimatedStyle(() => ({ opacity: 0.5 - 0.5 * Math.cos((clock.get() * 2 * Math.PI) / CLOUD_CYCLE_S) }))
  const size = { width, height }

  return (
    <>
      <Animated.View style={[StyleSheet.absoluteFill, base]} />
      <Animated.View style={[styles.hue, { width }, hue]}>
        <Svg width={width} height={height} style={styles.layer}>
          <Defs>
            <LinearGradient id={`${id}-hue`} x1="0" y1="0" x2="1" y2="0">
              {HUE_STOPS.map(([offset, opacity]) => (
                <Stop key={offset} offset={offset} stopColor={colors.end} stopOpacity={opacity} />
              ))}
            </LinearGradient>
          </Defs>
          <Rect width={width} height={height} fill={`url(#${id}-hue)`} />
        </Svg>
        <Animated.View style={[styles.layer, cloudA]}>
          <Image source={hueA} resizeMode="stretch" tintColor={colors.end} style={size} />
          <Image source={lightA} resizeMode="stretch" style={[styles.layer, size]} />
        </Animated.View>
        <Animated.View style={[styles.layer, cloudB]}>
          <Image source={hueB} resizeMode="stretch" tintColor={colors.end} style={size} />
          <Image source={lightB} resizeMode="stretch" style={[styles.layer, size]} />
        </Animated.View>
      </Animated.View>
      {STAR_GROUPS.map((group) => (
        <Stars key={group} group={group} width={width} height={height} clock={clock} drift={drift} presence={presence} />
      ))}
    </>
  )
}

function Spark({ index, color, progress }: { index: number; color: string; progress: SharedValue<number> }) {
  const [x, y] = BURST[index]
  const style = useAnimatedStyle(() => {
    const at = progress.get()
    const out = interpolate(at, [0, 0.22, 1], [0, 0, 1])
    return {
      opacity: interpolate(at, [0, 0.22, 1], [0, 1, 0]),
      transform: [{ translateX: x * out }, { translateY: y * out }, { scale: interpolate(at, [0, 0.22, 1], [0.25, 1.2, 0.5]) }],
    }
  })
  return <Animated.View style={[styles.spark, { backgroundColor: color }, style]} />
}

export function EffortBurst({ count, colors }: { count: number; colors: ChargeColors }) {
  const progress = useSharedValue(0)
  useEffect(() => {
    if (count === 0) return
    progress.set(0)
    progress.set(withTiming(1, { duration: BURST_MS, easing: Easing.steps(14) }))
  }, [count, progress])
  return (
    <View style={styles.burst}>
      {BURST.map((_, index) => (
        <Spark key={index} index={index} color={index % 3 === 2 ? colors.end : colors.start} progress={progress} />
      ))}
    </View>
  )
}

const styles = StyleSheet.create({
  layer: { position: 'absolute', left: 0, top: 0, bottom: 0 },
  hue: { position: 'absolute', right: 0, top: 0, bottom: 0 },
  burst: { position: 'absolute', left: '50%', top: '50%' },
  spark: { position: 'absolute', left: -2.5, top: -2.5, width: 5, height: 5 },
})
