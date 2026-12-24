import { coveredSlots, equip, isItemId, itemOf, items, originalAppearance, rarities, slots, type Appearance, type ItemId, type ItemOf, type Rarity, type Slot } from '@dotcraft/avatar'
import { DUPLICATE_LIMIT, FEATURED_FIND_COUNT, FEATURED_SERIES, type PetDropProgress, type PetOutfit, type PetSettings } from '../../shared/pet'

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
  const collected = new Set(settings.drops.collected.filter(knownItem))
  for (const [id, count] of Object.entries(settings.bag)) {
    if (!knownItem(id)) continue
    bag[id] = count
    collected.add(id)
  }
  const last = knownItem(settings.drops.last) ? settings.drops.last : null
  if (last) collected.add(last)
  const checkInItem = knownItem(settings.checkIn.lastItem) ? settings.checkIn.lastItem : null
  if (checkInItem) collected.add(checkInItem)
  const checkIn = { ...settings.checkIn, lastItem: checkInItem }
  return { ...settings, bag, outfit: ownedOnly(sanitizeOutfit(settings.outfit), bag), drops: { ...settings.drops, last, collected: [...collected] }, checkIn }
}

export function safeAppearance(appearance: Appearance): Appearance {
  return { ...originalAppearance, palette: appearance.palette, ...sanitizeOutfit(outfitOf(appearance)) }
}

export function appearanceOf(settings: PetSettings): Appearance {
  if (!settings.customization) return { ...originalAppearance }
  return { ...originalAppearance, palette: settings.palette, ...(settings.outfit as Worn) }
}

export function findReady(drops: Pick<PetDropProgress, 'runtimeMs' | 'tokens'>): boolean {
  return drops.runtimeMs >= FIND_RUNTIME_MS && drops.tokens >= FIND_TOKEN_GOAL
}

const findWeights: Record<Rarity, number> = { common: 45, uncommon: 28, rare: 16, epic: 8, legendary: 3 }

function rollRarity(random: Random): Rarity {
  let roll = random() * 100
  for (const tier of rarities) {
    roll -= findWeights[tier]
    if (roll < 0) return tier
  }
  return rarities[rarities.length - 1]
}

export function rollFind(drops: PetDropProgress, random: Random): ItemId {
  const rarity = rollRarity(random)
  const collected = new Set(drops.collected)
  const pool = items.filter(item => item.rarity === rarity)
  const missing = pool.filter(item => !collected.has(item.id))
  const protectedPick = drops.duplicates >= DUPLICATE_LIMIT && missing.length > 0
  const candidates = protectedPick ? missing : pool
  const bonus = drops.featuredFinds < FEATURED_FIND_COUNT ? missing.filter(item => FEATURED_SERIES.includes(item.series)) : []
  const tickets = candidates.concat(bonus)
  const pick = () => tickets[Math.floor(random() * tickets.length)].id
  const first = pick()
  return collected.has(first) && missing.length > 0 ? pick() : first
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

export function isCovered(outfit: PetOutfit, id: ItemId): boolean {
  return coveredSlots(outfit.skin).includes(itemOf(id).slot)
}
export function wearItem(settings: PetSettings, id: ItemId): PetSettings {
  if (!settings.bag[id] || isCovered(settings.outfit, id)) return settings
  const result = equip(appearanceOf({ ...settings, customization: true }), itemOf(id).slot, id)
  return { ...settings, outfit: outfitOf(result.appearance) }
}
export function clearSlot(settings: PetSettings, slot: Slot): PetSettings {
  return { ...settings, outfit: { ...settings.outfit, [slot]: 'none' } }
}
export function recordFind(settings: PetSettings, id: ItemId): PetSettings {
  const { drops } = settings
  const duplicate = drops.collected.includes(id)
  return {
    ...settings,
    bag: bagAdd(settings.bag, id),
    drops: {
      ...drops, runtimeMs: 0, tokens: 0, found: drops.found + 1, last: id,
      collected: duplicate ? drops.collected : [...drops.collected, id],
      duplicates: duplicate ? Math.min(drops.duplicates + 1, DUPLICATE_LIMIT) : 0,
      featuredFinds: Math.min(drops.featuredFinds + 1, FEATURED_FIND_COUNT)
    }
  }
}
export function exchangeItems(settings: PetSettings, tray: readonly ItemId[], id: ItemId): PetSettings {
  const bag = bagAdd(tray.reduce((left, spent) => bagRemove(left, spent), settings.bag), id)
  const { drops } = settings
  const collected = drops.collected.includes(id) ? drops.collected : [...drops.collected, id]
  return { ...settings, bag, outfit: ownedOnly(settings.outfit, bag), drops: { ...drops, collected } }
}
