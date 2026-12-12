import { describe, expect, it } from 'vitest'
import {
  canShowFeatureGuide,
  canShowReleaseSpotlight,
  countRecentlyOpenedProjects,
  normalizeFeatureGuides,
  recordFeatureGuideClosed,
  recordFeatureGuideShown,
  recordReleaseSpotlightShown,
  recordSubagentChat,
  settleFeatureGuide
} from './featureGuides'

const DAY = 24 * 60 * 60 * 1000
const start = new Date(2026, 10, 24, 10).getTime()

describe('feature guide scheduling', () => {
  it('holds readiness and friction guides during the first session but lets entry guides through', () => {
    const state = normalizeFeatureGuides({ initializedAt: start })
    expect(canShowFeatureGuide(state, 'subagentModels', start, true)).toBe(false)
    expect(canShowFeatureGuide(state, 'findOutWhy', start, true)).toBe(false)
    expect(canShowFeatureGuide(state, 'creator', start, true)).toBe(true)
  })

  it('shows at most one non-entry guide per local day', () => {
    const shown = recordFeatureGuideShown(normalizeFeatureGuides({}), 'subagentModels', start)
    expect(canShowFeatureGuide(shown, 'findOutWhy', start + 60_000, false)).toBe(false)
    expect(canShowFeatureGuide(shown, 'creator', start + 60_000, false)).toBe(true)
    expect(canShowFeatureGuide(shown, 'findOutWhy', start + DAY, false)).toBe(true)
  })

  it('returns a closed guide once after seven days, then never', () => {
    let state = recordFeatureGuideShown(normalizeFeatureGuides({}), 'findOutWhy', start)
    state = recordFeatureGuideClosed(state, 'findOutWhy', start)
    expect(canShowFeatureGuide(state, 'findOutWhy', start + 6 * DAY, false)).toBe(false)
    expect(canShowFeatureGuide(state, 'findOutWhy', start + 7 * DAY, false)).toBe(true)
    state = recordFeatureGuideShown(state, 'findOutWhy', start + 7 * DAY)
    state = recordFeatureGuideClosed(state, 'findOutWhy', start + 7 * DAY)
    expect(canShowFeatureGuide(state, 'findOutWhy', start + 30 * DAY, false)).toBe(false)
  })

  it('never shows a settled guide, even one that never showed', () => {
    const state = settleFeatureGuide(normalizeFeatureGuides({}), 'subagentModels')
    expect(canShowFeatureGuide(state, 'subagentModels', start, false)).toBe(false)
  })

  it('shows nothing when feature tips are off', () => {
    const state = normalizeFeatureGuides({ enabled: false })
    expect(canShowFeatureGuide(state, 'creator', start, false)).toBe(false)
  })

  it('shows a control hint on every use until settled, outside the pacing limits, unless feature tips are off', () => {
    let state = recordFeatureGuideShown(normalizeFeatureGuides({ initializedAt: start }), 'subagentModels', start)
    for (let use = 0; use < 3; use += 1) {
      expect(canShowFeatureGuide(state, 'liveTranscription', start + 60_000, true)).toBe(true)
      state = recordFeatureGuideShown(state, 'liveTranscription', start + 60_000)
    }
    expect(canShowFeatureGuide(state, 'findOutWhy', start + DAY, false)).toBe(true)
    expect(canShowFeatureGuide({ ...state, enabled: false }, 'liveTranscription', start, false)).toBe(false)
    expect(canShowFeatureGuide(settleFeatureGuide(state, 'liveTranscription'), 'liveTranscription', start, false)).toBe(false)
  })

  it('keeps distinct subagent chats through a settings round trip', () => {
    let state = recordSubagentChat(normalizeFeatureGuides({}), 'thread-a')
    state = recordSubagentChat(state, 'thread-a')
    state = recordSubagentChat(state, 'thread-b')
    expect(normalizeFeatureGuides(JSON.parse(JSON.stringify(state))).subagentChats).toEqual(['thread-a', 'thread-b'])
  })
})

describe('release spotlight', () => {
  const spotlight = { version: '0.17.2', feature: 'conductor' } as const

  it('shows once to an installation that started on an earlier release, and settles the featured guide', () => {
    const state = normalizeFeatureGuides({ initializedAt: start - 30 * DAY })
    expect(canShowReleaseSpotlight(state, spotlight, '0.17.1', start)).toBe(false)
    expect(canShowReleaseSpotlight(state, spotlight, '0.17.2', start)).toBe(true)
    const shown = recordReleaseSpotlightShown(state, spotlight, start)
    expect(canShowReleaseSpotlight(shown, spotlight, '0.17.2', start + 30 * DAY)).toBe(false)
    expect(canShowFeatureGuide(shown, 'conductor', start + 30 * DAY, false)).toBe(false)
  })

  it('skips new installations, unknown versions, and features the person already knows', () => {
    const fresh = normalizeFeatureGuides({ initializedAt: start, initializedVersion: '0.17.2' })
    expect(canShowReleaseSpotlight(fresh, spotlight, '0.17.2', start + DAY)).toBe(false)
    const earlier = normalizeFeatureGuides({ initializedAt: start, initializedVersion: '0.17.1' })
    expect(canShowReleaseSpotlight(earlier, spotlight, '', start + DAY)).toBe(false)
    expect(canShowReleaseSpotlight(settleFeatureGuide(earlier, 'conductor'), spotlight, '0.17.2', start + DAY)).toBe(true)
    expect(canShowReleaseSpotlight(earlier, spotlight, '0.17.2', start + DAY)).toBe(true)
  })
})

describe('Oratorio guide signal', () => {
  it('counts only projects opened within the last seven days', () => {
    const iso = (offset: number): string => new Date(start - offset).toISOString()
    expect(countRecentlyOpenedProjects([iso(0), iso(6 * DAY), iso(8 * DAY), undefined, 'not a date'], start)).toBe(2)
  })
})
