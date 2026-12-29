import type { compileMotion } from './motion'
import type { Pose } from './motionChannels'

export interface Joint {
  local: Pose
  world: Pose
  parent?: Joint
}

export interface Gradient {
  radial: boolean
  repeat: boolean
  coords: number[]
  stops: { offset: number; color: Float32Array }[]
}

export interface Grain {
  base: Float32Array
  accent: Float32Array
  wash: Pose
  lights: { x: number; y: number; r: number; color: Float32Array; pose: Pose }[]
}

export interface Paint {
  color?: Float32Array
  gradient?: Gradient
  dash?: { offset: Float32Array; on: number; period: number; length: number }
  grain?: Grain
}

export interface Tile {
  joint: Joint
  x: number
  y: number
  w: number
  h: number
  u: number
  v: number
  paint?: Paint
  clip?: number
  endClip?: boolean
  cut?: boolean
}

export interface Scene {
  size: number
  width: number
  height: number
  density: number
  joints: Joint[]
  tiles: Tile[]
  nodes: Map<number, Pose>
  paints: Map<number, Float32Array>
  tracks: ReturnType<typeof compileMotion>['tracks']
  veil?: Float32Array
  veiled: Pose[]
}

export interface Sample {
  index: number
  override?: boolean
  pose?: Pose
  color?: Float32Array
}

export interface Atlas {
  bitmap: ImageBitmap
  scene: Scene
}
