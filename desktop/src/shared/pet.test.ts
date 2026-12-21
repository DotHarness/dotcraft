import { describe, expect, it } from 'vitest'
import { DEFAULT_PET_SETTINGS, normalizePetSetting, resolvePetSettings } from './pet'

describe('resolvePetSettings', () => {
  it('returns the defaults for missing or corrupt input', () => {
    expect(resolvePetSettings(undefined)).toEqual(DEFAULT_PET_SETTINGS)
    expect(resolvePetSettings('nope')).toEqual(DEFAULT_PET_SETTINGS)
    expect(resolvePetSettings({ customization: 'yes', palette: 'blue', outfit: 4, bag: [], drops: null })).toEqual(DEFAULT_PET_SETTINGS)
  })

  it('clamps the palette and keeps only well-formed outfit, bag, and progress fields', () => {
    const settings = resolvePetSettings({
      visible: false,
      customization: false,
      palette: 99.6,
      outfit: { head: 'beret', hand: 'Coffee Mug', back: 'x'.repeat(41), skin: 42, extra: 'poop' },
      bag: { beret: 2, 'wizard-hat': 0, 'task-board': -3, 'bad id': 1, cape: 1e9, ufo: 1.9 },
      drops: { runtimeMs: -5, tokens: 1234.7, found: 'many', last: 'beret' }
    })
    expect(settings.visible).toBe(false)
    expect(settings.customization).toBe(false)
    expect(settings.palette).toBe(11)
    expect(settings.outfit).toEqual({ head: 'beret', face: 'none', hand: 'none', back: 'none', skin: 'none' })
    expect(settings.bag).toEqual({ beret: 2, cape: 9999, ufo: 1 })
    expect(settings.drops).toEqual({ ...DEFAULT_PET_SETTINGS.drops, tokens: 1234, last: 'beret' })
    expect(resolvePetSettings({ palette: -7 }).palette).toBe(-1)
  })

  it('keeps protection across restarts and renews only the boost for a different group', () => {
    const drops = {
      ...DEFAULT_PET_SETTINGS.drops, collected: ['beret', 'beret', 'bad id', 42], duplicates: 20, featuredFinds: 45
    }
    const saved = normalizePetSetting({ drops })!
    expect(saved.drops).toMatchObject({ collected: ['beret'], duplicates: 3, featuredFinds: 20 })
    expect(resolvePetSettings(saved)).toEqual(saved)
    expect(resolvePetSettings({ drops: { ...drops, featuredSeries: 'other' } }).drops)
      .toEqual({ ...saved.drops, featuredFinds: 0 })
  })

  it('persists nothing while the record equals the defaults', () => {
    expect(normalizePetSetting(undefined)).toBeUndefined()
    expect(normalizePetSetting({ customization: true, bag: {} })).toBeUndefined()
    expect(normalizePetSetting({ autoCollect: true })).toMatchObject({ autoCollect: true })
    expect(normalizePetSetting({ palette: 3 })).toMatchObject({ palette: 3 })
    expect(normalizePetSetting({ drops: { tokens: 50 } })?.drops.tokens).toBe(50)
    expect(normalizePetSetting({ checkIn: { lastClaimedDate: '2026-12-22', streak: 3, lastItem: 'crown' } })?.checkIn)
      .toEqual({ lastClaimedDate: '2026-12-22', streak: 3, lastItem: 'crown' })
  })

  it('sanitizes malformed daily check-in records', () => {
    expect(resolvePetSettings({ checkIn: { lastClaimedDate: 'bad', streak: 3, lastItem: 'crown' } }).checkIn)
      .toEqual(DEFAULT_PET_SETTINGS.checkIn)
    expect(resolvePetSettings({ checkIn: { lastClaimedDate: '2026-12-22', streak: 99, lastItem: 'crown' } }).checkIn)
      .toEqual({ lastClaimedDate: '2026-12-22', streak: 7, lastItem: 'crown' })
  })
})
