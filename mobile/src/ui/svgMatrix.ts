import { Platform } from 'react-native'
import type { GProps } from 'react-native-svg'

const WEB = Platform.OS === 'web'

export function placed(matrix: number[]): GProps & { matrix?: number[] } {
  'worklet'
  return WEB ? { transform: `matrix(${matrix.join(' ')})` } : { matrix }
}
