import { useEffect, useRef, useState } from 'react'
import { Pressable, StyleSheet, View } from 'react-native'
import Animated, { Easing, useAnimatedStyle, useSharedValue, withTiming } from 'react-native-reanimated'
import type { Speed } from '../../core/threadConfig'
import { Txt } from '../parts'
import { useTheme } from '../theme'

const SETTLE = { duration: 200, easing: Easing.bezier(0.23, 1, 0.32, 1) }

export function SpeedRow({
  label,
  options,
  value,
  disabled,
  onChange,
}: {
  label: string
  options: { value: Speed; label: string }[]
  value: Speed
  disabled: boolean
  onChange: (value: Speed) => Promise<unknown>
}) {
  const { colors } = useTheme()
  const [picked, setPicked] = useState<Speed | null>(null)
  const [boxes, setBoxes] = useState<Partial<Record<Speed, { x: number; width: number }>>>({})
  const shown = picked ?? value
  const box = boxes[shown]
  const left = useSharedValue(0)
  const width = useSharedValue(0)
  const placed = useRef(false)

  useEffect(() => {
    if (!box) return
    left.set(placed.current ? withTiming(box.x, SETTLE) : box.x)
    width.set(placed.current ? withTiming(box.width, SETTLE) : box.width)
    placed.current = true
  }, [box, left, width])

  const thumb = useAnimatedStyle(() => ({ width: width.get(), transform: [{ translateX: left.get() }] }))

  const pick = async (next: Speed) => {
    if (next === value) return
    setPicked(next)
    await onChange(next)
    setPicked(null)
  }

  return (
    <View style={styles.row}>
      <Txt numberOfLines={1} style={styles.label}>
        {label}
      </Txt>
      <View accessibilityRole="radiogroup" accessibilityLabel={label} style={[styles.track, { backgroundColor: colors.roundFill }]}>
        <Animated.View style={[styles.thumb, { backgroundColor: colors.roundFillPressed }, thumb]} />
        {options.map((option) => (
          <Pressable
            key={option.value}
            accessibilityRole="radio"
            aria-checked={option.value === shown}
            aria-disabled={disabled}
            disabled={disabled}
            hitSlop={{ top: 8, bottom: 8 }}
            onLayout={({ nativeEvent: { layout } }) =>
              setBoxes((current) => ({ ...current, [option.value]: { x: layout.x, width: layout.width } }))
            }
            onPress={() => void pick(option.value)}
            style={styles.option}
          >
            <Txt variant="meta" numberOfLines={1} tone={option.value === shown ? 'primary' : 'secondary'} style={styles.optionLabel}>
              {option.label}
            </Txt>
          </Pressable>
        ))}
      </View>
    </View>
  )
}

const styles = StyleSheet.create({
  row: { height: 48, flexDirection: 'row', alignItems: 'center', gap: 12, paddingHorizontal: 8 },
  label: { flex: 1, minWidth: 0, fontWeight: '500' },
  track: { flexDirection: 'row', height: 32, borderRadius: 16 },
  thumb: { position: 'absolute', left: 0, top: 0, bottom: 0, borderRadius: 16 },
  option: { justifyContent: 'center', paddingHorizontal: 12 },
  optionLabel: { fontWeight: '500' },
})
