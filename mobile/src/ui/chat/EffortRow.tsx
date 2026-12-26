import { useEffect, useRef, useState } from 'react'
import { Pressable, StyleSheet, View, type GestureResponderEvent } from 'react-native'
import Animated, {
  Easing,
  interpolate,
  interpolateColor,
  useAnimatedStyle,
  useSharedValue,
  withTiming,
  type SharedValue,
} from 'react-native-reanimated'
import { Icon } from '../icons'
import { Txt } from '../parts'
import { type, useTheme } from '../theme'
import { EffortBurst, EffortCharge, type ChargeColors } from './EffortCharge'

interface EffortStop {
  value: string
  label: string
}

interface Drag {
  x: number
  from: number
  index: number
  moved: boolean
}

const HEIGHT = 48
const EDGE = 8
const THUMB = 44
const TRACK = 36
const INSET = THUMB / 2
const TICK_GAP = 8
const TICK_INSET = 6
const SLOP = 4
const MIN_ROOM = 24
const FOLD_DELAY_MS = 380
const TOP_FOLD_DELAY_MS = 1000
const EASE = Easing.bezier(0.23, 1, 0.32, 1)
const SETTLE = { duration: 200, easing: EASE }

function snapped(fraction: number, last: number): number {
  const position = fraction * last
  const stop = Math.round(position)
  const offset = position - stop
  return (stop + (Math.sign(offset) * (2 * Math.abs(offset)) ** 2.2) / 2) / last
}

function useEffortColors(value: string | undefined): ChargeColors & { text: string } {
  const { colors } = useTheme()
  if (value === 'ultra') return { start: colors.effortUltraStart, end: colors.effortUltra, text: colors.effortUltra }
  if (value === 'persistent') return { start: colors.effortPersistentStart, end: colors.effortPersistent, text: colors.effortPersistentText }
  return { start: colors.accent, end: colors.effortTop, text: colors.accent }
}

function Stop({ chosen, hidden, index, last, width, fraction, reveal }: {
  chosen: boolean
  hidden: 'none' | 'reached' | 'all'
  index: number
  last: number
  width: number
  fraction: SharedValue<number>
  reveal: SharedValue<number>
}) {
  const { colors } = useTheme()
  const style = useAnimatedStyle(() => {
    const open = reveal.get()
    const inset = interpolate(open, [0, 1], [TICK_INSET, INSET])
    const span = interpolate(open, [0, 1], [last * TICK_GAP, width - 2 * INSET])
    const position = fraction.get() * last
    const current = chosen ? Math.max(0, 1 - Math.abs(position - index)) : 0
    const size = interpolate(open, [0, 1], [3, 5])
    const tall = interpolate(open, [0, 1], [3 + 9 * current, 5])
    const reached = chosen && index <= position + 0.01
    return {
      width: size,
      height: tall,
      opacity: hidden === 'all' || (hidden === 'reached' && reached) ? 1 - open : 1,
      borderRadius: size / 2,
      transform: [{ translateX: inset + (span * index) / last - size / 2 }],
      backgroundColor: interpolateColor(
        open,
        [0, 1],
        [current > 0.5 ? colors.textPrimary : colors.textDimmed, reached ? 'rgba(255, 255, 255, 0.7)' : colors.textDimmed],
      ),
    }
  })
  return <Animated.View style={[styles.stop, style]} />
}

function StopTitle({ value, label, index, last, fraction }: EffortStop & { index: number; last: number; fraction: SharedValue<number> }) {
  const { text } = useEffortColors(value)
  const style = useAnimatedStyle(() => ({ opacity: Math.min(1, Math.max(0, 1.5 - 3 * Math.abs(fraction.get() * last - index))) }))
  return (
    <Animated.Text numberOfLines={1} style={[type.detailTitle, styles.titleText, { color: text }, style]}>
      {label}
    </Animated.Text>
  )
}

export function EffortRow({
  label,
  stops,
  value,
  valueLabel,
  fast,
  disabled,
  open,
  reveal,
  onOpenChange,
  onChange,
}: {
  label: string
  stops: EffortStop[]
  value: string | undefined
  valueLabel: string
  fast: boolean
  disabled: boolean
  open: boolean
  reveal: SharedValue<number>
  onOpenChange: (open: boolean) => void
  onChange: (value: string) => Promise<unknown>
}) {
  const { colors } = useTheme()
  const last = stops.length - 1
  const selected = stops.findIndex((stop) => stop.value === value)
  const [held, setHeld] = useState<number | null>(null)
  const [hostWidth, setHostWidth] = useState(0)
  const shown = held ?? selected
  const chosen = shown >= 0
  const at = Math.max(0, shown)
  const current = stops[shown]?.value ?? value
  const ultra = current === 'ultra'
  const top = shown === last
  const charge = useEffortColors(current)
  const [arrivals, setArrivals] = useState(0)
  const width = hostWidth - 2 * EDGE
  const fraction = useSharedValue(at / last)
  const host = useRef<View>(null)
  const hostLeft = useRef(0)
  const start = useRef({ x: 0, y: 0 })
  const drag = useRef<Drag | null>(null)
  const folding = useRef<ReturnType<typeof setTimeout>>(undefined)

  useEffect(() => {
    if (!drag.current) fraction.set(withTiming(at / last, SETTLE))
  }, [at, fraction, last])
  useEffect(() => () => clearTimeout(folding.current), [])

  const arrive = (from: number, to: number) => {
    if (to === last && from !== last) setArrivals((count) => count + 1)
  }

  const commit = async (index: number) => {
    if (index === selected) return setHeld(null)
    setHeld(index)
    await onChange(stops[index].value)
    setHeld((current) => (current === index ? null : current))
  }

  const letGo = (index: number) => {
    drag.current = null
    fraction.set(withTiming(Math.max(0, index) / last, SETTLE))
    folding.current = setTimeout(() => onOpenChange(false), index === last ? TOP_FOLD_DELAY_MS : FOLD_DELAY_MS)
    void commit(index)
  }

  const grab = ({ nativeEvent }: GestureResponderEvent) => {
    drag.current = { x: nativeEvent.pageX, from: at / last, index: shown, moved: !open }
    if (!open) onOpenChange(true)
  }

  const move = ({ nativeEvent }: GestureResponderEvent) => {
    const current = drag.current
    if (!current) return
    const distance = nativeEvent.pageX - current.x
    if (!current.moved && Math.abs(distance) < SLOP) return
    current.moved = true
    const left = hostLeft.current + EDGE
    const room = Math.max(MIN_ROOM, (distance > 0 ? left + width - current.x : current.x - left) - EDGE)
    const range = distance > 0 ? 1 - current.from : current.from
    const next = Math.min(1, Math.max(0, current.from + distance * Math.max(1 / (width - 2 * INSET), range / room)))
    fraction.set(snapped(next, last))
    const index = Math.round(next * last)
    arrive(current.index, index)
    current.index = index
    setHeld(index)
  }

  const release = ({ nativeEvent }: GestureResponderEvent) => {
    // The last move may not have rendered yet, so the drag's own index is the one let go of.
    if (drag.current?.moved) return letGo(drag.current.index)
    const tapped = (nativeEvent.pageX - hostLeft.current - EDGE - INSET) / (width - 2 * INSET)
    const index = Math.round(Math.min(1, Math.max(0, tapped)) * last)
    arrive(shown, index)
    letGo(index)
  }

  const scale = useAnimatedStyle(() => {
    const scaleWidth = interpolate(reveal.get(), [0, 1], [last * TICK_GAP + 2 * TICK_INSET, width])
    return { left: (hostWidth - scaleWidth) / 2, width: scaleWidth }
  })
  const track = useAnimatedStyle(() => {
    const height = interpolate(reveal.get(), [0, 1], [20, TRACK])
    return { top: (HEIGHT - height) / 2, height, opacity: reveal.get() }
  })
  const fill = useAnimatedStyle(() => {
    const inset = interpolate(reveal.get(), [0, 1], [TICK_INSET, INSET])
    const span = interpolate(reveal.get(), [0, 1], [last * TICK_GAP, width - 2 * INSET])
    return { width: inset + span * fraction.get() + interpolate(reveal.get(), [0, 1], [TICK_INSET, TRACK / 2]), opacity: chosen ? 1 : 0 }
  })
  const thumb = useAnimatedStyle(() => {
    const inset = interpolate(reveal.get(), [0, 1], [TICK_INSET, INSET])
    const span = interpolate(reveal.get(), [0, 1], [last * TICK_GAP, width - 2 * INSET])
    return {
      opacity: chosen ? reveal.get() : 0,
      transform: [{ translateX: inset + span * fraction.get() - THUMB / 2 }, { scale: interpolate(reveal.get(), [0, 1], [0.2, 1]) }],
    }
  })
  const resting = useAnimatedStyle(() => ({ opacity: Math.max(0, 1 - 3 * reveal.get()) }))
  const title = useAnimatedStyle(() => ({
    opacity: chosen ? reveal.get() : 0,
    transform: [{ translateY: interpolate(reveal.get(), [0, 1], [16, 0]) }],
  }))

  return (
    <View
      ref={host}
      onLayout={({ nativeEvent }) => setHostWidth(nativeEvent.layout.width)}
      onStartShouldSetResponderCapture={({ nativeEvent }) => {
        start.current = { x: nativeEvent.pageX, y: nativeEvent.pageY }
        host.current?.measureInWindow((x) => {
          hostLeft.current = x
        })
        clearTimeout(folding.current)
        return open && !disabled
      }}
      onMoveShouldSetResponder={({ nativeEvent }) => {
        const across = Math.abs(nativeEvent.pageX - start.current.x)
        return !disabled && across > SLOP && across > Math.abs(nativeEvent.pageY - start.current.y)
      }}
      onResponderGrant={(event) => {
        grab(event)
        // Keeps the sheet's scroll view from taking a drag that drifts vertically.
        return true
      }}
      onResponderTerminationRequest={() => false}
      onResponderMove={move}
      onResponderRelease={release}
      onResponderTerminate={() => letGo(selected)}
      style={styles.host}
    >
      <Animated.View aria-hidden style={[styles.title, title]}>
        {stops.map((stop, index) => (
          <StopTitle key={stop.value} {...stop} index={index} last={last} fraction={fraction} />
        ))}
      </Animated.View>
      <Pressable
        accessibilityRole="adjustable"
        disabled={disabled}
        accessibilityLabel={label}
        accessibilityValue={{ min: 0, max: last, now: at, text: held === null ? valueLabel : stops[shown].label }}
        accessibilityActions={[{ name: 'increment' }, { name: 'decrement' }]}
        onAccessibilityAction={({ nativeEvent }) =>
          void commit(Math.min(last, Math.max(0, at + (nativeEvent.actionName === 'increment' ? 1 : -1))))
        }
        onPress={() => {
          if (!open) onOpenChange(true)
        }}
        style={({ pressed }) => [styles.row, pressed && !open && { backgroundColor: colors.bgTertiary }]}
      >
        <Animated.View style={[styles.side, resting]}>
          <Txt numberOfLines={1} style={styles.label}>
            {label}
          </Txt>
        </Animated.View>
        <View style={{ width: last * TICK_GAP + 2 * TICK_INSET }} />
        <Animated.View style={[styles.side, styles.value, resting]}>
          <Txt numberOfLines={1} tone="secondary" style={styles.valueText}>
            {held === null ? valueLabel : stops[shown].label}
          </Txt>
          <Icon name="chevronRight" size={16} color={colors.textDimmed} />
        </Animated.View>
      </Pressable>
      {hostWidth > 0 ? (
        <Animated.View aria-hidden style={[styles.scale, scale]}>
          <Animated.View style={[styles.track, { backgroundColor: colors.roundFillPressed }, track]}>
            <Animated.View style={[styles.fill, fill]}>
              <EffortCharge active={open} charged={top || ultra} fast={fast} colors={charge} width={width} height={TRACK} />
            </Animated.View>
          </Animated.View>
          {stops.map((stop, index) => (
            <Stop
              key={stop.value}
              chosen={chosen}
              hidden={ultra ? 'all' : fast ? 'reached' : 'none'}
              index={index}
              last={last}
              width={width}
              fraction={fraction}
              reveal={reveal}
            />
          ))}
          <Animated.View style={[styles.thumbHost, thumb]}>
            <EffortBurst count={arrivals} colors={charge} />
            <View
              style={[
                styles.thumb,
                { boxShadow: top || ultra ? `0px 0px 0px 5px ${charge.end}47, ${colors.shadow1}` : colors.shadow1 },
              ]}
            />
          </Animated.View>
        </Animated.View>
      ) : null}
    </View>
  )
}

const styles = StyleSheet.create({
  host: { height: HEIGHT, zIndex: 1 },
  title: { position: 'absolute', left: 0, right: 0, bottom: HEIGHT + 10, height: 27, pointerEvents: 'none' },
  titleText: { position: 'absolute', left: 0, right: 0, textAlign: 'center' },
  row: { height: HEIGHT, flexDirection: 'row', alignItems: 'center', gap: 12, paddingHorizontal: EDGE, borderRadius: 10 },
  side: { flex: 1, minWidth: 0 },
  label: { fontWeight: '500' },
  value: { flexDirection: 'row', alignItems: 'center', gap: 12 },
  valueText: { flex: 1, minWidth: 0, textAlign: 'right' },
  scale: { position: 'absolute', top: 0, height: HEIGHT, justifyContent: 'center', pointerEvents: 'none' },
  track: { position: 'absolute', left: 0, right: 0, overflow: 'hidden', borderRadius: TRACK / 2 },
  fill: { position: 'absolute', left: 0, top: 0, bottom: 0, overflow: 'hidden', borderRadius: TRACK / 2 },
  stop: { position: 'absolute', left: 0 },
  thumbHost: { position: 'absolute', left: 0, width: THUMB, height: THUMB },
  thumb: { width: THUMB, height: THUMB, borderRadius: THUMB / 2, backgroundColor: '#ffffff' },
})
