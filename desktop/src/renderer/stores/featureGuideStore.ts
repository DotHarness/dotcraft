import { create } from 'zustand'
import {
  RELEASE_SPOTLIGHT,
  canShowFeatureGuide,
  canShowReleaseSpotlight,
  featureGuideMoment,
  normalizeFeatureGuides,
  recordFeatureGuideClosed,
  recordFeatureGuideShown,
  recordReleaseSpotlightShown,
  recordSubagentChat,
  settleFeatureGuide,
  type FeatureGuideId,
  type FeatureGuidesSettings
} from '../../shared/featureGuides'

export type ActiveFeatureGuide = FeatureGuideId | 'release'

interface FeatureGuideState {
  settings: FeatureGuidesSettings | null
  initializedThisSession: boolean
  active: ActiveFeatureGuide | null
  load: () => Promise<void>
  request: (id: FeatureGuideId) => boolean
  requestRelease: (appVersion: string) => boolean
  openRelease: () => void
  closeRelease: () => void
  close: (id: FeatureGuideId, acted: boolean) => void
  /** Gives up the slot without recording a showing, when the guide's moment passed unanswered. */
  withdraw: (id: FeatureGuideId) => void
  settle: (id: FeatureGuideId) => void
  noteSubagentChat: (threadId: string) => void
  setEnabled: (enabled: boolean) => Promise<void>
}

function persist(settings: FeatureGuidesSettings): Promise<void> {
  return window.api.settings.set({ featureGuides: settings }).then(() => undefined)
}

export const useFeatureGuideStore = create<FeatureGuideState>((set, get) => {
  const settledBeforeLoad = new Set<FeatureGuideId>()
  const update = (next: FeatureGuidesSettings): void => {
    if (next === get().settings) return
    set({ settings: next })
    void persist(next).catch(() => {})
  }

  return {
    settings: null,
    initializedThisSession: false,
    active: null,

    async load() {
      if (get().settings) return
      const stored = (await window.api.settings.get()).featureGuides
      if (get().settings) return
      const initial = normalizeFeatureGuides(stored ?? { initializedAt: Date.now() })
      let settings = initial
      for (const id of settledBeforeLoad) settings = settleFeatureGuide(settings, id)
      settledBeforeLoad.clear()
      set({ settings, initializedThisSession: stored === undefined })
      if (stored === undefined || settings !== initial) void persist(settings).catch(() => {})
    },

    request(id) {
      const { settings, active, initializedThisSession } = get()
      if (!settings || document.hidden) return false
      if (active !== null) return active === id
      const now = Date.now()
      if (!canShowFeatureGuide(settings, id, now, initializedThisSession)) return false
      set({ active: id })
      update(recordFeatureGuideShown(settings, id, now))
      return true
    },

    requestRelease(appVersion) {
      const { settings, active, initializedThisSession } = get()
      if (!settings || document.hidden) return false
      if (active !== null) return active === 'release'
      if (initializedThisSession) {
        if (settings.initializedVersion === undefined && appVersion) update({ ...settings, initializedVersion: appVersion })
        return false
      }
      const now = Date.now()
      if (!canShowReleaseSpotlight(settings, RELEASE_SPOTLIGHT, appVersion, now)) return false
      set({ active: 'release' })
      update(recordReleaseSpotlightShown(settings, RELEASE_SPOTLIGHT, now))
      return true
    },

    openRelease() {
      set({ active: 'release' })
    },

    closeRelease() {
      if (get().active === 'release') set({ active: null })
    },

    close(id, acted) {
      const { settings, active } = get()
      if (active === id) set({ active: null })
      if (!settings) return
      update(acted || featureGuideMoment(id) === 'entry' || featureGuideMoment(id) === 'hint'
        ? settleFeatureGuide(settings, id)
        : recordFeatureGuideClosed(settings, id, Date.now()))
    },

    withdraw(id) {
      if (get().active === id) set({ active: null })
    },

    settle(id) {
      const { settings, active } = get()
      if (active === id) set({ active: null })
      if (settings) update(settleFeatureGuide(settings, id))
      else settledBeforeLoad.add(id)
    },

    noteSubagentChat(threadId) {
      const { settings } = get()
      if (settings) update(recordSubagentChat(settings, threadId))
    },

    async setEnabled(enabled) {
      const { settings, active } = get()
      if (!settings) return
      let next = { ...settings, enabled }
      if (!enabled && active && active !== 'release') next = featureGuideMoment(active) === 'entry'
        ? settleFeatureGuide(next, active)
        : recordFeatureGuideClosed(next, active, Date.now())
      set({ settings: next, ...(enabled ? {} : { active: null }) })
      await persist(next)
    }
  }
})
