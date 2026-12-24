import { describe, expect, it } from 'vitest'
import { itemOf, items, type ItemId } from '@dotcraft/avatar'
import { DEFAULT_PET_SETTINGS, type PetSettings } from '../../shared/pet'
import {
  EXCHANGE_COUNT, FIND_RUNTIME_MS, FIND_TOKEN_GOAL, addToTray, appearanceOf, bagTotal, exchangeItems, fillTray, findReady, fitTray, rollExchange,
  recordFind, rollFind, sanitizePetSettings, spareTotal, trayValid, wearItem
} from '../pet/petModel'

function settings(partial: Partial<PetSettings> = {}): PetSettings {
  return { ...DEFAULT_PET_SETTINGS, ...partial }
}

describe('pet finds', () => {
  it('needs both the runtime and the token gate', () => {
    expect(findReady({ runtimeMs: FIND_RUNTIME_MS, tokens: FIND_TOKEN_GOAL - 1 })).toBe(false)
    expect(findReady({ runtimeMs: FIND_RUNTIME_MS - 1, tokens: FIND_TOKEN_GOAL })).toBe(false)
    expect(findReady({ runtimeMs: FIND_RUNTIME_MS, tokens: FIND_TOKEN_GOAL })).toBe(true)
  })

  it('keeps the same rarity odds during boosts and duplicate protection', () => {
    for (const duplicates of [0, 3]) {
      const counts: Record<string, number> = {}
      for (let i = 0; i < 100; i++) {
        const { rarity } = itemOf(rollFind({ ...DEFAULT_PET_SETTINGS.drops, duplicates }, () => (i + 0.5) / 100))
        counts[rarity] = (counts[rarity] ?? 0) + 1
      }
      expect(counts).toEqual({ common: 45, uncommon: 28, rare: 16, epic: 8, legendary: 3 })
    }
  })

  it('rerolls a duplicate once within the tier and counts only the final result', () => {
    const first = rollFind(DEFAULT_PET_SETTINGS.drops, () => 0)
    let pet = recordFind(DEFAULT_PET_SETTINGS, first)
    const rolls = [0, 0, 0.99]
    const second = rollFind(pet.drops, () => rolls.shift()!)
    expect(second).not.toBe(first)
    expect(itemOf(second).rarity).toBe('common')
    pet = recordFind(pet, second)
    expect(pet.drops.duplicates).toBe(0)
    for (let i = 0; i < 3; i++) pet = recordFind(pet, rollFind(pet.drops, () => 0))
    expect(pet.drops.duplicates).toBe(3)
    expect(pet.bag[first]).toBe(4)
    expect(pet.drops.collected).not.toContain(rollFind(pet.drops, () => 0))
  })

  it('carries protection through a complete tier until a discovery', () => {
    const collected = items.filter(item => item.rarity === 'common').map(item => item.id)
    const pet = settings({ drops: { ...DEFAULT_PET_SETTINGS.drops, collected, duplicates: 3 } })
    const repeat = recordFind(pet, rollFind(pet.drops, () => 0))
    expect(repeat.drops.duplicates).toBe(3)
    const discovered = recordFind(repeat, rollFind(repeat.drops, () => 0.99))
    expect(discovered.drops.duplicates).toBe(0)
    expect(discovered.drops.collected).toContain(discovered.drops.last)
  })

  it('doubles an unseen featured item through find 20, then returns it to equal odds', () => {
    const collected = items.filter(item => item.id !== 'wayfarer-map' && item.id !== 'beanie').map(item => item.id)
    const pet = settings({ drops: { ...DEFAULT_PET_SETTINGS.drops, collected, duplicates: 3, featuredFinds: 19 } })
    function featuredHits(state: PetSettings) {
      return Array.from({ length: 6 }, (_, i) => {
        const rolls = [0, (i + 0.5) / 6]
        return rollFind(state.drops, () => rolls.shift()!)
      }).filter(id => id === 'wayfarer-map').length
    }
    expect(featuredHits(pet)).toBe(4)
    const after = recordFind(pet, rollFind(pet.drops, () => 0.99))
    expect(featuredHits(after)).toBe(3)
  })
})

describe('pet exchange', () => {
  it('remembers spent and received items without advancing find counters', () => {
    const pet = sanitizePetSettings(settings({ bag: { beanie: 10 }, drops: { ...DEFAULT_PET_SETTINGS.drops, duplicates: 2 } }))
    const after = exchangeItems(pet, Array<ItemId>(10).fill('beanie'), 'beret')
    expect(after.bag).toEqual({ beret: 1 })
    expect(after.drops).toEqual({ ...pet.drops, collected: ['beanie', 'beret'] })
  })

  it('rolls the next tier and excludes spent legendaries', () => {
    expect(itemOf(rollExchange('epic', () => 0)).rarity).toBe('legendary')
    const spent = ['neon-visor', 'galaxy', 'ufo'] as const
    const count = items.filter(item => item.rarity === 'legendary').length
    for (let index = 0; index < count; index++) {
      const id = rollExchange('legendary', () => index / count, spent)
      expect(itemOf(id).rarity).toBe('legendary')
      expect(spent).not.toContain(id)
    }
  })

  const hoard = settings({
    bag: { 'baseball-cap': 4, 'bucket-hat': 3, beanie: 2, banana: 3, 'task-board': 2, beret: 2, 'top-hat': 1 },
    outfit: { ...DEFAULT_PET_SETTINGS.outfit, head: 'top-hat' }
  })

  it('spends exactly ten spares of one rarity, never the worn copy, and yields the next rarity', () => {
    const worn = wearItem(hoard, 'baseball-cap')
    expect(fillTray(worn.bag, worn.outfit, [])).toEqual([])
    const tray = fillTray(worn.bag, worn.outfit, ['beanie'])
    expect(tray).toHaveLength(EXCHANGE_COUNT)
    expect(tray.filter(id => id === 'baseball-cap')).toHaveLength(3)
    expect(trayValid(worn.bag, worn.outfit, tray)).toBe(true)
    expect(trayValid(worn.bag, worn.outfit, tray.slice(0, EXCHANGE_COUNT - 1))).toBe(false)
    expect(trayValid(worn.bag, worn.outfit, Array(EXCHANGE_COUNT).fill('baseball-cap'))).toBe(false)
    expect(trayValid(worn.bag, worn.outfit, Array(EXCHANGE_COUNT).fill('hard-hat'))).toBe(false)
    const before = spareTotal(worn.bag, worn.outfit, 'common')
    const after = exchangeItems(worn, tray, rollExchange('common', () => 0.2)!)
    expect(bagTotal(after.bag)).toBe(bagTotal(worn.bag) - EXCHANGE_COUNT + 1)
    expect(spareTotal(after.bag, after.outfit, 'common')).toBe(before - EXCHANGE_COUNT)
    expect(after.outfit.head).toBe('baseball-cap')
  })

  it('trades ten spare legendaries like any other rarity', () => {
    const legends = settings({ bag: { galaxy: 5, ufo: 4, 'neon-visor': 2 }, outfit: { ...DEFAULT_PET_SETTINGS.outfit, skin: 'galaxy' } })
    const tray = fillTray(legends.bag, legends.outfit, ['ufo'])
    expect(tray).toHaveLength(EXCHANGE_COUNT)
    expect(tray.filter(id => id === 'galaxy')).toHaveLength(4)
    expect(trayValid(legends.bag, legends.outfit, tray)).toBe(true)
  })

  it('adds one spare per action, restarts for another rarity, and drops copies the bag no longer spares', () => {
    const bag = hoard.bag
    const outfit = hoard.outfit
    let tray = addToTray(bag, outfit, [], 'beanie')
    tray = addToTray(bag, outfit, tray, 'beanie')
    expect(addToTray(bag, outfit, tray, 'beanie')).toEqual(tray)
    expect(addToTray(bag, outfit, tray, 'top-hat')).toEqual(tray)
    expect(addToTray(bag, outfit, tray, 'beret')).toEqual(['beret'])
    const worn = wearItem(hoard, 'beanie')
    expect(fitTray(worn.bag, worn.outfit, tray)).toEqual(['beanie'])
  })

  it('takes an item off when its last copy leaves the bag', () => {
    const worn = wearItem(settings({ bag: { beret: 1, 'party-hat': 10 } }), 'beret')
    const tray = Array<'party-hat'>(EXCHANGE_COUNT).fill('party-hat')
    const after = exchangeItems({ ...worn, bag: { ...worn.bag, beret: 0 } }, tray, 'wizard-hat')
    expect(after.outfit.head).toBe('none')
  })
})

describe('pet outfit', () => {
  it('follows zone rules and only wears what the bag holds', () => {
    const owned = settings({ bag: { beanie: 1, headlamp: 1 } })
    expect(wearItem(owned, 'wizard-hat')).toBe(owned)
    const lamp = wearItem(owned, 'headlamp')
    const beanie = wearItem(lamp, 'beanie')
    expect(beanie.outfit).toMatchObject({ head: 'beanie', face: 'none' })
  })

  it('keeps a covered item in the outfit but refuses to wear another one', () => {
    let pet = settings({ bag: { crown: 1, 'cat-ears': 1, ghost: 1, galaxy: 1 } })
    pet = wearItem(wearItem(pet, 'crown'), 'ghost')
    expect(pet.outfit).toMatchObject({ head: 'crown', skin: 'ghost' })
    expect(wearItem(pet, 'cat-ears')).toBe(pet)
    expect(sanitizePetSettings(pet).outfit).toMatchObject({ head: 'crown', skin: 'ghost' })
    expect(wearItem(wearItem(pet, 'galaxy'), 'cat-ears').outfit).toMatchObject({ head: 'cat-ears', skin: 'galaxy' })
  })

  it('drops unknown or conflicting persisted items and keeps the paint while customization is off', () => {
    const raw = settings({
      palette: 4,
      bag: { beanie: 1, headlamp: 1, 'not-an-item': 3 } as PetSettings['bag'],
      outfit: { head: 'beanie', face: 'headlamp', hand: 'beanie', back: 'none', skin: 'none' } as PetSettings['outfit'],
      drops: { ...DEFAULT_PET_SETTINGS.drops, collected: ['not-an-item' as never], found: 1, last: 'not-an-item' as never }
    })
    const clean = sanitizePetSettings(raw)
    expect(clean.bag).toEqual({ beanie: 1, headlamp: 1 })
    expect(clean.outfit).toEqual({ head: 'beanie', face: 'none', hand: 'none', back: 'none', skin: 'none' })
    expect(clean.drops.last).toBeNull()
    expect(clean.drops.collected).toEqual(['beanie', 'headlamp'])
    expect(appearanceOf(clean)).toMatchObject({ palette: 4, head: 'beanie' })
    expect(appearanceOf({ ...clean, customization: false })).toMatchObject({ palette: -1, head: 'none' })
  })
})
