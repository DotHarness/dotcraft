import type { ReduceMotionMode } from './appearance'

interface OverlayPoint {
  x: number
  y: number
}

export interface ComputerUseOverlayCursor extends OverlayPoint {
  moveSequence: number
  /** Where the cursor appears before it travels to its first target on this display. */
  from?: OverlayPoint
  label?: string
  pressed?: boolean
}

interface ComputerUseOverlayStrings {
  usingComputer: string
  escToCancel: string
}

export interface ComputerUseOverlayAppearance {
  strings: ComputerUseOverlayStrings
  accent: string
  reduceMotion: ReduceMotionMode
}

export interface ComputerUseOverlayState extends ComputerUseOverlayAppearance {
  shown: boolean
  topInset: number
  cursor?: ComputerUseOverlayCursor
}

export interface ComputerUseOverlayApi {
  ready(): void
  cursorArrived(moveSequence: number): void
  onState(callback: (state: ComputerUseOverlayState) => void): void
}

export const COMPUTER_USE_OVERLAY_FADE_MS = 180
