import { items, rarities, type ItemId, type Rarity } from '@dotcraft/avatar'
import { DAILY_CHECK_IN_WEIGHTS, daySlotOf, type DailyDayTier } from '../../shared/dailyCheckIn'
import type { PetSettings } from '../../shared/pet'
import type { Random } from './petModel'

export interface DailyGiftRoll {
  itemId: ItemId
  rarity: Rarity
  floorRarity: Rarity
  isNew: boolean
  upgraded: boolean
}

function rarityRank(rarity: Rarity): number {
  return rarities.indexOf(rarity)
}

export function rollDailyRarity(tier: DailyDayTier, random: Random = Math.random): Rarity {
  const weights = DAILY_CHECK_IN_WEIGHTS[tier]
  let roll = random() * 100
  for (const tierName of rarities) {
    roll -= weights[tierName]
    if (roll < 0) return tierName
  }
  return 'legendary'
}

export function rollDailyCheckInGift(
  day: number,
  collected: ReadonlySet<ItemId>,
  random: Random = Math.random,
  forcedRarity?: Rarity
): DailyGiftRoll {
  const slot = daySlotOf(day)
  const rarity = forcedRarity ?? rollDailyRarity(slot.tier, random)
  const pool = items.filter((item) => item.rarity === rarity)
  const missing = pool.filter((item) => !collected.has(item.id))
  const isMilestone = slot.tier !== 'standard'

  let picked: ItemId
  if (isMilestone && missing.length > 0) {
    picked = missing[Math.floor(random() * missing.length)].id
  } else {
    const draw = () => pool[Math.floor(random() * pool.length)].id
    const first = draw()
    picked = collected.has(first) && missing.length > 0 ? draw() : first
  }

  return {
    itemId: picked,
    rarity,
    floorRarity: slot.floorRarity,
    isNew: !collected.has(picked),
    upgraded: rarityRank(rarity) > rarityRank(slot.floorRarity)
  }
}

export function recordDailyCheckIn(settings: PetSettings, id: ItemId, todayKey: string, day: number): PetSettings {
  const duplicate = settings.drops.collected.includes(id)
  return {
    ...settings,
    bag: { ...settings.bag, [id]: (settings.bag[id] ?? 0) + 1 },
    drops: {
      ...settings.drops,
      collected: duplicate ? settings.drops.collected : [...settings.drops.collected, id]
    },
    checkIn: {
      lastClaimedDate: todayKey,
      streak: daySlotOf(day).day,
      lastItem: id
    }
  }
}
