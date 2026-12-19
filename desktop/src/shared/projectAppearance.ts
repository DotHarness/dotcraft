import { normalizeWorkspaceProjectKey } from './workspaceProjectKey'

export const PROJECT_COLORS = ['default', 'red', 'orange', 'yellow', 'green', 'blue', 'purple', 'pink'] as const
export type ProjectColor = typeof PROJECT_COLORS[number]

export const PROJECT_ICONS = [
  'folder', 'currency-dollar', 'book', 'graduation-cap', 'edit', 'writing', 'function', 'terminal',
  'music', 'popcorn', 'customize', 'palette', 'stethoscope', 'health', 'lotus', 'suitcase',
  'bar-chart', 'kettlebell', 'dumbbell', 'logs', 'scale', 'desk-globe', 'plane', 'globe',
  'wrench', 'paw', 'flask', 'brain', 'heart', 'plant'
] as const
export type ProjectIcon = typeof PROJECT_ICONS[number]

export type ProjectMarker =
  | { kind: 'icon'; icon: ProjectIcon }
  | { kind: 'emoji'; emoji: string }

export interface ProjectAppearance {
  color: ProjectColor
  marker: ProjectMarker
}

export const DEFAULT_PROJECT_APPEARANCE: ProjectAppearance = { color: 'default', marker: { kind: 'icon', icon: 'folder' } }

const MAX_PROJECT_APPEARANCES = 500
const MAX_EMOJI_LENGTH = 32
const PICTOGRAPHIC = /\p{Extended_Pictographic}|\p{Regional_Indicator}/u

export function isDefaultProjectAppearance(appearance: ProjectAppearance): boolean {
  return appearance.color === 'default' && appearance.marker.kind === 'icon' && appearance.marker.icon === 'folder'
}

function normalizeMarker(value: unknown): ProjectMarker | undefined {
  if (!value || typeof value !== 'object') return undefined
  const marker = value as Record<string, unknown>
  if (marker.kind === 'icon') {
    return PROJECT_ICONS.includes(marker.icon as ProjectIcon) ? { kind: 'icon', icon: marker.icon as ProjectIcon } : undefined
  }
  if (marker.kind === 'emoji' && typeof marker.emoji === 'string') {
    const emoji = marker.emoji.trim()
    return emoji && emoji.length <= MAX_EMOJI_LENGTH && !/\s/.test(emoji) && PICTOGRAPHIC.test(emoji)
      ? { kind: 'emoji', emoji }
      : undefined
  }
  return undefined
}

export function normalizeProjectAppearance(value: unknown, options?: { keepDefault?: boolean }): ProjectAppearance | undefined {
  if (!value || typeof value !== 'object') return undefined
  const { color, marker } = value as Record<string, unknown>
  const normalizedMarker = normalizeMarker(marker)
  if (!normalizedMarker || !PROJECT_COLORS.includes(color as ProjectColor)) return undefined
  const appearance: ProjectAppearance = { color: color as ProjectColor, marker: normalizedMarker }
  return !options?.keepDefault && isDefaultProjectAppearance(appearance) ? undefined : appearance
}

export function normalizeProjectAppearances(value: unknown): Record<string, ProjectAppearance> | undefined {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return undefined
  const result: Record<string, ProjectAppearance> = {}
  let count = 0
  for (const [rawKey, rawAppearance] of Object.entries(value)) {
    const key = normalizeWorkspaceProjectKey(rawKey)
    const appearance = normalizeProjectAppearance(rawAppearance)
    if (!key || !appearance) continue
    result[key] = appearance
    count += 1
    if (count >= MAX_PROJECT_APPEARANCES) break
  }
  return count > 0 ? result : undefined
}
