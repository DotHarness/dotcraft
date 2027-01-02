import type { SkinId } from './items.js'

export interface PaintMaterial {
  shadow: string
  accent: string
}

export const paintMaterials = {
  chrome: { shadow: '#1f2733', accent: '#c3ccd8' },
  holographic: { shadow: '#5b3a8c', accent: '#c98aff' },
  gold: { shadow: '#5a3a10', accent: '#f6d365' },
  lava: { shadow: '#3a0a05', accent: '#ff6a2a' },
  galaxy: { shadow: '#0b0620', accent: '#7c3aed' },
  bumblebee: { shadow: '#3a2c08', accent: '#f6c343' },
  aurora: { shadow: '#06131f', accent: '#34d399' },
  terminal: { shadow: '#020604', accent: '#7dff8a' },
  patina: { shadow: '#123a33', accent: '#58b39a' },
  thermal: { shadow: '#12072e', accent: '#ff7a1f' },
  candy: { shadow: '#2a0309', accent: '#ff4d63' },
  racer: { shadow: '#1f4f73', accent: '#f28a1c' },
  'plush-fleece': { shadow: '#6b2341', accent: '#f472b6' },
  prism: { shadow: '#151830', accent: '#a276ff' },
  void: { shadow: '#030206', accent: '#8b5cf6' },
  afterglow: { shadow: '#22304a', accent: '#e3247f' },
  'blue-hour': { shadow: '#1b2450', accent: '#7a62f2' },
  pixel: { shadow: '#22348c', accent: '#6f97ff' },
  ghost: { shadow: '#4a54b8', accent: '#6fa8ff' },
  'laser-sticker': { shadow: '#1b2360', accent: '#c77dff' },
  'rain-jacket': { shadow: '#0b0818', accent: '#ff2e88' },
  'moonsilver-mail': { shadow: '#2a3448', accent: '#dfe8f5' },
  'brass-plating': { shadow: '#4a2c10', accent: '#f3d27a' },
  porcelain: { shadow: '#1b3566', accent: '#2450a6' },
  'ink-wash': { shadow: '#15181d', accent: '#59616c' },
  glacier: { shadow: '#24506f', accent: '#93cbee' },
  'folded-paper': { shadow: '#14544f', accent: '#8fe0d6' },
  bellows: { shadow: '#43307d', accent: '#cdbcf7' },
} as const satisfies Partial<Record<SkinId, PaintMaterial>>

export type PaintSkinId = keyof typeof paintMaterials
export function isPaintSkin(id: string): id is PaintSkinId { return id in paintMaterials }
export function paintMaterialOf(id: string): PaintMaterial | undefined { return isPaintSkin(id) ? paintMaterials[id] : undefined }
