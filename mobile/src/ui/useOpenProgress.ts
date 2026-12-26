import { useEffect, useMemo } from 'react'
import { Animated, Easing } from 'react-native'
import { nativeDriver } from './parts'

const OPEN = Easing.bezier(0.23, 1, 0.32, 1)

export function useOpenProgress(visible: boolean, duration: number): Animated.Value {
  // A reused native value can come back at 1, so every opening gets its own.
  // eslint-disable-next-line react-hooks/exhaustive-deps
  const progress = useMemo(() => new Animated.Value(0), [visible])
  useEffect(() => {
    if (visible) Animated.timing(progress, { toValue: 1, duration, easing: OPEN, useNativeDriver: nativeDriver }).start()
  }, [duration, progress, visible])
  return progress
}
