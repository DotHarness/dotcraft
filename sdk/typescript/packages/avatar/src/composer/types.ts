import type { ReactNode } from 'react'
import type { AvatarGesture, AvatarPose } from '../characters.js'
import type { Appearance } from '../appearanceModel.js'
import type { AvatarCatalog } from '../pack.js'
export type MascotExpression = 'neutral' | 'happy' | 'operator' | 'sleep'
export type MascotLight = 'default' | 'error' | 'success'
export interface ComposerMascotContext {
  size: number
  activity: 'error' | 'success' | 'sleeping' | 'dragging' | 'decision' | 'working' | 'focused' | 'idle'
  expression: MascotExpression
  light: MascotLight
  submitRevision: number
  reasoningEffort: 'off' | 'low' | 'medium' | 'high' | 'extraHigh' | 'max'
  speed: 'standard' | 'fast'
  reducedMotion: boolean
}
export interface ComposerMascotProps {
  name?: string
  catalog?: AvatarCatalog
  appearance?: Appearance
  appearanceOf?: (name: string) => Appearance
  motion?: 'system' | 'on' | 'off'
  /** A second display presents this same character and supplies its local reactions. */
  projection?: {
    pose: AvatarPose
    sequence: number
    direction?: AvatarGesture
    workWave?: boolean
    ambient: boolean
  }
  theme?: 'light' | 'dark'
  focused?: boolean
  dragOver?: boolean
  sendSignal?: number
  bounceSignal?: number
  /** `reaction` plays once each time its key changes: a long finish celebrates, a stopped turn shrugs. */
  interaction?: { expression?: MascotExpression; light?: MascotLight; hold?: 'sign'; bubble?: ReactNode; reaction?: { clip: 'celebrate' | 'shrug'; key: string } }
  reasoningEffort?: ComposerMascotContext['reasoningEffort']
  speed?: ComposerMascotContext['speed']
  anchorOffset?: number
  anchorPushSignal?: number
  handoff?: boolean
  beside?: ReactNode
  listening?: boolean
  catchSignal?: number
  celebrateSignal?: number
  outfitSignal?: number
  renderCharacter?: (character: ReactNode, context: ComposerMascotContext) => ReactNode
  renderMenu?: (position: { x: number; y: number }, close: () => void) => ReactNode
  onNameRendered?: (name: string | undefined) => void
}
