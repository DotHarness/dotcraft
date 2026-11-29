import { equip, isItemId, itemOf, items, originalAppearance, rarities, rarityWeights, slots, type Appearance, type ItemId, type ItemOf, type Rarity, type Slot } from '@dotcraft/avatar'
import type { PetDropProgress, PetOutfit, PetSettings } from '../../shared/pet'

export const FIND_RUNTIME_MS = 30 * 60_000
export const FIND_TOKEN_GOAL = 1_000_000
export const EXCHANGE_COUNT = 10

export type Random = () => number

function knownItem(id: unknown): id is ItemId {
  return typeof id === 'string' && isItemId(id)
}

type Worn = { [S in Slot]: ItemOf<S> | 'none' }

function outfitOf(appearance: Appearance): Worn {
  return {
    head: knownItem(appearance.head) && itemOf(appearance.head).slot === 'head' ? appearance.head as ItemOf<'head'> : 'none',
    face: knownItem(appearance.face) && itemOf(appearance.face).slot === 'face' ? appearance.face as ItemOf<'face'> : 'none',
    hand: knownItem(appearance.hand) && itemOf(appearance.hand).slot === 'hand' ? appearance.hand as ItemOf<'hand'> : 'none',
    back: knownItem(appearance.back) && itemOf(appearance.back).slot === 'back' ? appearance.back as ItemOf<'back'> : 'none',
    skin: knownItem(appearance.skin) && itemOf(appearance.skin).slot === 'skin' ? appearance.skin as ItemOf<'skin'> : 'none',
  }
}

function sanitizeOutfit(outfit: PetOutfit): Worn {
  let appearance: Appearance = { ...originalAppearance }
  for (const slot of slots) {
    const id = outfit[slot]
    if (!knownItem(id) || itemOf(id).slot !== slot) continue
    const result = equip(appearance, slot, id)
    if (result.cleared.length === 0) appearance = result.appearance
  }
  return outfitOf(appearance)
}

function ownedOnly(outfit: PetOutfit, bag: PetSettings['bag']): PetOutfit {
  const next = { ...outfit }
  for (const slot of slots) {
    const id = next[slot]
    if (id !== 'none' && !bag[id]) next[slot] = 'none'
  }
  return next
}

export function sanitizePetSettings(settings: PetSettings): PetSettings {
  const bag: PetSettings['bag'] = {}
  for (const [id, count] of Object.entries(settings.bag)) if (knownItem(id)) bag[id] = count
  const last = knownItem(settings.drops.last) ? settings.drops.last : null
  return { ...settings, bag, outfit: ownedOnly(sanitizeOutfit(settings.outfit), bag), drops: { ...settings.drops, last } }
}

export function safeAppearance(appearance: Appearance): Appearance {
  return { ...originalAppearance, palette: appearance.palette, ...sanitizeOutfit(outfitOf(appearance)) }
}

export function appearanceOf(settings: PetSettings): Appearance {
  if (!settings.customization) return { ...originalAppearance }
  return { ...originalAppearance, palette: settings.palette, ...(settings.outfit as Worn) }
}

export function findReady(drops: PetDropProgress): boolean {
  return drops.runtimeMs >= FIND_RUNTIME_MS && drops.tokens >= FIND_TOKEN_GOAL
}

function rollRarity(random: Random): Rarity {
  let roll = random() * rarities.reduce((sum, tier) => sum + rarityWeights[tier], 0)
  for (const tier of rarities) { roll -= rarityWeights[tier]; if (roll < 0) return tier }
  return rarities[rarities.length - 1]
}
function pickItem(rarity: Rarity, random: Random): ItemId {
  const pool = items.filter(item => item.rarity === rarity)
  return pool[Math.floor(random() * pool.length)].id
}
export function rollFind(random: Random): ItemId {
  return pickItem(rollRarity(random), random)
}
export function exchangeTarget(rarity: Rarity): Rarity {
  return rarities[Math.min(rarities.indexOf(rarity) + 1, rarities.length - 1)]
}
export function rollExchange(rarity: Rarity, random: Random, spent: readonly ItemId[] = []): ItemId {
  const target = exchangeTarget(rarity)
  const pool = items.filter(item => item.rarity === target && (target !== rarity || !spent.includes(item.id)))
  return pool[Math.floor(random() * pool.length)].id
}

function bagAdd(bag: PetSettings['bag'], id: ItemId): PetSettings['bag'] {
  return { ...bag, [id]: (bag[id] ?? 0) + 1 }
}
function bagRemove(bag: PetSettings['bag'], id: ItemId): PetSettings['bag'] {
  const next = { ...bag }
  const left = (next[id] ?? 0) - 1
  if (left > 0) next[id] = left
  else delete next[id]
  return next
}
export function bagEntries(bag: PetSettings['bag']): Array<{ id: ItemId; count: number }> {
  return items.flatMap(item => (bag[item.id] ?? 0) > 0 ? [{ id: item.id, count: bag[item.id]! }] : [])
}
export function bagTotal(bag: PetSettings['bag']): number {
  return bagEntries(bag).reduce((sum, entry) => sum + entry.count, 0)
}
export function isWorn(outfit: PetOutfit, id: ItemId): boolean {
  return outfit[itemOf(id).slot] === id
}
function spareOf(entry: { id: ItemId; count: number }, outfit: PetOutfit): number {
  return entry.count - (isWorn(outfit, entry.id) ? 1 : 0)
}
export function spareTotal(bag: PetSettings['bag'], outfit: PetOutfit, rarity: Rarity): number {
  return bagEntries(bag)
    .filter(entry => itemOf(entry.id).rarity === rarity)
    .reduce((sum, entry) => sum + spareOf(entry, outfit), 0)
}
export function spareLeft(bag: PetSettings['bag'], outfit: PetOutfit, tray: readonly ItemId[], id: ItemId): number {
  return spareOf({ id, count: bag[id] ?? 0 }, outfit) - tray.filter(other => other === id).length
}
/** Another rarity starts a new tray, and a full tray or an item with no spare left is returned unchanged. */
export function addToTray(bag: PetSettings['bag'], outfit: PetOutfit, tray: readonly ItemId[], id: ItemId): ItemId[] {
  const rarity = itemOf(id).rarity
  const current = tray.length && itemOf(tray[0]).rarity === rarity ? tray : []
  if (current.length >= EXCHANGE_COUNT || spareLeft(bag, outfit, current, id) <= 0) return [...tray]
  return [...current, id]
}
/** Duplicates go first so single finds stay in the bag when possible. */
export function fillTray(bag: PetSettings['bag'], outfit: PetOutfit, tray: readonly ItemId[]): ItemId[] {
  const next = [...tray]
  if (!next.length) return next
  const rarity = itemOf(next[0]).rarity
  const entries = bagEntries(bag)
    .filter(entry => itemOf(entry.id).rarity === rarity)
    .sort((a, b) => b.count - a.count)
  const inTray = (id: ItemId): number => next.filter(other => other === id).length
  for (const entry of entries) {
    while (next.length < EXCHANGE_COUNT && entry.count - inTray(entry.id) > 1 && spareLeft(bag, outfit, next, entry.id) > 0) next.push(entry.id)
  }
  for (const entry of entries) {
    while (next.length < EXCHANGE_COUNT && spareLeft(bag, outfit, next, entry.id) > 0) next.push(entry.id)
  }
  return next
}
export function fitTray(bag: PetSettings['bag'], outfit: PetOutfit, tray: readonly ItemId[]): ItemId[] {
  const kept: ItemId[] = []
  for (const id of tray) if (spareLeft(bag, outfit, kept, id) > 0) kept.push(id)
  return kept
}
export function trayValid(bag: PetSettings['bag'], outfit: PetOutfit, tray: readonly ItemId[]): boolean {
  if (!tray.length) return false
  const rarity = itemOf(tray[0]).rarity
  if (tray.length !== EXCHANGE_COUNT || tray.some(id => itemOf(id).rarity !== rarity)) return false
  return fitTray(bag, outfit, tray).length === tray.length
}

export function wearItem(settings: PetSettings, id: ItemId): PetSettings {
  if (!settings.bag[id]) return settings
  const result = equip(appearanceOf({ ...settings, customization: true }), itemOf(id).slot, id)
  return { ...settings, outfit: outfitOf(result.appearance) }
}
export function clearSlot(settings: PetSettings, slot: Slot): PetSettings {
  return { ...settings, outfit: { ...settings.outfit, [slot]: 'none' } }
}
export function recordFind(settings: PetSettings, id: ItemId): PetSettings {
  return { ...settings, bag: bagAdd(settings.bag, id), drops: { runtimeMs: 0, tokens: 0, found: settings.drops.found + 1, last: id } }
}
export function exchangeItems(settings: PetSettings, tray: readonly ItemId[], id: ItemId): PetSettings {
  const bag = bagAdd(tray.reduce((left, spent) => bagRemove(left, spent), settings.bag), id)
  return { ...settings, bag, outfit: ownedOnly(settings.outfit, bag) }
}
