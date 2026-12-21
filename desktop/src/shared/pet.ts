import type { ItemId, Series, Slot } from '@dotcraft/avatar'

export type PetOutfit = Record<Slot, ItemId | 'none'>

export interface PetDropProgress {
  runtimeMs: number
  tokens: number
  found: number
  last: ItemId | null
  collected: ItemId[]
  duplicates: number
  featuredSeries: string
  featuredFinds: number
}

export interface PetCheckInProgress {
  lastClaimedDate: string | null
  streak: number
  lastItem: ItemId | null
}

export interface PetSettings {
  visible: boolean
  customization: boolean
  autoCollect: boolean
  /** -1 keeps the original brand paint, 0–11 pick a role palette. */
  palette: number
  outfit: PetOutfit
  /** Copies owned per item, including the worn one. */
  bag: Partial<Record<ItemId, number>>
  drops: PetDropProgress
  checkIn: PetCheckInProgress
}

export const PET_SLOTS: readonly Slot[] = ['head', 'face', 'hand', 'back', 'skin']
export const FEATURED_SERIES: readonly Series[] = ['cyberpunk', 'arcane', 'steampunk']
export const FEATURED_FIND_COUNT = 20
export const DUPLICATE_LIMIT = 3
const FEATURED_GROUP = [...FEATURED_SERIES].sort().join(',')
const PET_PALETTE_MIN = -1
const PET_PALETTE_MAX = 11
const BAG_MAX_ENTRIES = 500
const BAG_MAX_COUNT = 9999
/** The renderer validates ids against the registry, so main only keeps the shape sane. */
const ID_PATTERN = /^[a-z0-9-]{1,40}$/
const DATE_KEY_PATTERN = /^\d{4}-\d{2}-\d{2}$/
const CHECK_IN_MAX_STREAK = 7

const EMPTY_PET_OUTFIT: PetOutfit = { head: 'none', face: 'none', hand: 'none', back: 'none', skin: 'none' }
export const DEFAULT_PET_SETTINGS: PetSettings = {
  visible: true,
  customization: true,
  autoCollect: false,
  palette: PET_PALETTE_MIN,
  outfit: EMPTY_PET_OUTFIT,
  bag: {},
  drops: {
    runtimeMs: 0, tokens: 0, found: 0, last: null,
    collected: [], duplicates: 0, featuredSeries: FEATURED_GROUP, featuredFinds: 0
  },
  checkIn: {
    lastClaimedDate: null, streak: 0, lastItem: null
  }
}

function record(value: unknown): Record<string, unknown> | null {
  return value !== null && typeof value === 'object' && !Array.isArray(value) ? (value as Record<string, unknown>) : null
}

function itemId(value: unknown): ItemId | null {
  return typeof value === 'string' && ID_PATTERN.test(value) ? (value as ItemId) : null
}

function wholeNumber(value: unknown, max = Number.MAX_SAFE_INTEGER): number {
  if (typeof value !== 'number' || !Number.isFinite(value) || value < 0) return 0
  return Math.min(max, Math.floor(value))
}

function normalizePetPalette(value: unknown): number {
  if (typeof value !== 'number' || !Number.isFinite(value)) return PET_PALETTE_MIN
  return Math.min(PET_PALETTE_MAX, Math.max(PET_PALETTE_MIN, Math.round(value)))
}

function normalizePetOutfit(raw: unknown): PetOutfit {
  const source = record(raw)
  const outfit: PetOutfit = { ...EMPTY_PET_OUTFIT }
  if (!source) return outfit
  for (const slot of PET_SLOTS) {
    const id = itemId(source[slot])
    if (id) outfit[slot] = id
  }
  return outfit
}

function normalizePetBag(raw: unknown): PetSettings['bag'] {
  const source = record(raw)
  const bag: PetSettings['bag'] = {}
  if (!source) return bag
  let entries = 0
  for (const [key, value] of Object.entries(source)) {
    const id = itemId(key)
    const count = wholeNumber(value, BAG_MAX_COUNT)
    if (!id || count === 0) continue
    bag[id] = count
    if (++entries >= BAG_MAX_ENTRIES) break
  }
  return bag
}

function normalizePetDrops(raw: unknown): PetDropProgress {
  const source = record(raw)
  if (!source) return { ...DEFAULT_PET_SETTINGS.drops }
  const collected = new Set<ItemId>()
  if (Array.isArray(source.collected)) {
    for (const value of source.collected) {
      const id = itemId(value)
      if (id) collected.add(id)
      if (collected.size >= BAG_MAX_ENTRIES) break
    }
  }
  return {
    runtimeMs: wholeNumber(source.runtimeMs),
    tokens: wholeNumber(source.tokens),
    found: wholeNumber(source.found),
    last: itemId(source.last),
    collected: [...collected],
    duplicates: wholeNumber(source.duplicates, DUPLICATE_LIMIT),
    featuredSeries: FEATURED_GROUP,
    featuredFinds: source.featuredSeries === FEATURED_GROUP ? wholeNumber(source.featuredFinds, FEATURED_FIND_COUNT) : 0
  }
}

function normalizePetCheckIn(raw: unknown): PetCheckInProgress {
  const source = record(raw)
  if (!source) return { ...DEFAULT_PET_SETTINGS.checkIn }
  const date = typeof source.lastClaimedDate === 'string' && DATE_KEY_PATTERN.test(source.lastClaimedDate)
    ? source.lastClaimedDate
    : null
  if (!date) return { ...DEFAULT_PET_SETTINGS.checkIn }
  const streak = wholeNumber(source.streak, CHECK_IN_MAX_STREAK)
  if (streak === 0) return { ...DEFAULT_PET_SETTINGS.checkIn }
  return {
    lastClaimedDate: date,
    streak,
    lastItem: itemId(source.lastItem)
  }
}

export function resolvePetSettings(raw: unknown): PetSettings {
  const source = record(raw) ?? {}
  return {
    visible: source.visible !== false,
    customization: source.customization !== false,
    autoCollect: source.autoCollect === true,
    palette: normalizePetPalette(source.palette),
    outfit: normalizePetOutfit(source.outfit),
    bag: normalizePetBag(source.bag),
    drops: normalizePetDrops(source.drops),
    checkIn: normalizePetCheckIn(source.checkIn)
  }
}

export function normalizePetSetting(raw: unknown): PetSettings | undefined {
  const settings = resolvePetSettings(raw)
  return JSON.stringify(settings) === JSON.stringify(DEFAULT_PET_SETTINGS) ? undefined : settings
}
