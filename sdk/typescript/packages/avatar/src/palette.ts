import { paintMaterialOf, type PaintMaterial } from './paintMaterials.js'

export interface PaletteLookup {
  paletteOf(palette: number): PaletteEntry | undefined
  paintMaterialOf(skin: string): PaintMaterial | undefined
}

export interface PaletteEntry {
  key: string
  bodyD: string
  bodyM: string
  bodyL: string
  markD: string
  markL: string
  shadow: string
  accent: string
}

export interface MascotPaintPalette extends PaletteEntry {
  markM: string
}

export const DEFAULT_MASCOT_PALETTE: MascotPaintPalette = {
  key: 'default',
  bodyD: '#2458f7',
  bodyM: '#5f82f7',
  bodyL: '#8fa5ff',
  markD: '#2257f5',
  markM: '#577df7',
  markL: '#8ca2ff',
  shadow: '#0b3d62',
  accent: '#5f82f7'
}

export const PALETTE: PaletteEntry[] = [
  { key: 'blue', bodyD: '#2454e0', bodyM: '#4f78f2', bodyL: '#85a2fa', markD: '#1e44bd', markL: '#4f78f2', shadow: '#07307c', accent: '#4f78f2' },
  { key: 'indigo', bodyD: '#4341cf', bodyM: '#6366e6', bodyL: '#9296f5', markD: '#3230a8', markL: '#6366e6', shadow: '#1e1b4b', accent: '#6366e6' },
  { key: 'violet', bodyD: '#6531c9', bodyM: '#8658e0', bodyL: '#b191f2', markD: '#4e24a3', markL: '#8052d9', shadow: '#4c1d95', accent: '#8658e0' },
  { key: 'fuchsia', bodyD: '#91299e', bodyM: '#b84ec4', bodyL: '#d98ee3', markD: '#701d7a', markL: '#ab42b8', shadow: '#581c87', accent: '#b84ec4' },
  { key: 'pink', bodyD: '#ad2863', bodyM: '#d4528a', bodyL: '#ed91b8', markD: '#871d4c', markL: '#c4457b', shadow: '#831843', accent: '#d4528a' },
  { key: 'rose', bodyD: '#b52842', bodyM: '#db536b', bodyL: '#f090a1', markD: '#8c1d32', markL: '#cc455d', shadow: '#881337', accent: '#db536b' },
  { key: 'orange', bodyD: '#ba4b1e', bodyM: '#de6f3c', bodyL: '#f0a278', markD: '#913814', markL: '#cc5e2d', shadow: '#7c2d12', accent: '#de6f3c' },
  { key: 'amber', bodyD: '#b86f14', bodyM: '#d6942f', bodyL: '#ebc16c', markD: '#8c530d', markL: '#bf7f1f', shadow: '#78350f', accent: '#d6942f' },
  { key: 'lime', bodyD: '#4d731e', bodyM: '#6f9c38', bodyL: '#9ec46a', markD: '#395714', markL: '#608c2b', shadow: '#365314', accent: '#6f9c38' },
  { key: 'green', bodyD: '#1c6e45', bodyM: '#339463', bodyL: '#68bd92', markD: '#135433', markL: '#2b8256', shadow: '#14532d', accent: '#339463' },
  { key: 'teal', bodyD: '#166c6e', bodyM: '#2c9496', bodyL: '#66bfc2', markD: '#0f5254', markL: '#248082', shadow: '#134e4a', accent: '#2c9496' },
  { key: 'sky', bodyD: '#196eb0', bodyM: '#3893d4', bodyL: '#74bae8', markD: '#125387', markL: '#2d82bf', shadow: '#075985', accent: '#3893d4' }
]

export const INK_PALETTE: PaletteEntry = {
  key: 'ink', bodyD: '#0b0c0f', bodyM: '#24272d', bodyL: '#4a4f58', markD: '#16181d', markL: '#2c3038', shadow: '#0b0c0f', accent: '#4a4f58'
}

export function paletteOf(spec: { palette: number }, registry?: PaletteLookup): PaletteEntry {
  const custom = registry?.paletteOf(spec.palette)
  if (custom) return custom
  return spec.palette === -2 ? INK_PALETTE : PALETTE[spec.palette] ?? DEFAULT_MASCOT_PALETTE
}
export function mascotPaletteOf(spec?: { palette: number; skin?: string }, registry?: PaletteLookup): MascotPaintPalette {
  const skin = spec?.skin ?? 'none'
  const material = registry ? registry.paintMaterialOf(skin) : paintMaterialOf(skin)
  const resolved = spec ? paletteOf(spec, registry) : DEFAULT_MASCOT_PALETTE
  const paint: MascotPaintPalette = !spec || spec.palette === -1 ? DEFAULT_MASCOT_PALETTE : { ...resolved, markM: resolved.markL }
  return material ? { ...paint, ...material } : paint
}

export function mascotEnergyStyle(paint: MascotPaintPalette): Record<string, string> {
  return {
    '--mascot-body-dark': paint.bodyD,
    '--mascot-body-mid': paint.bodyM,
    '--mascot-body-light': paint.bodyL,
    '--mascot-mark-dark': paint.markD,
    '--mascot-mark-energy': paint.markM,
    '--mascot-energy-accent': paint.accent
  }
}
