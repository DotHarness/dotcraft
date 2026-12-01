import { create } from 'zustand'
import type { BrowserFamily, BrowserMentionSettings, BrowserSetupResult } from '../../shared/chromeSetup'

interface BrowserControlState {
  setup: BrowserSetupResult | null
  setupLoading: boolean
  mentionsOff: BrowserMentionSettings
  hydrate: (settings: { browserMentions?: BrowserMentionSettings }) => void
  loadSetup: () => Promise<void>
  ensureSetup: () => void
  setMentionEnabled: (family: BrowserFamily, enabled: boolean) => Promise<void>
}

export const useBrowserControlStore = create<BrowserControlState>((set, get) => ({
  setup: null,
  setupLoading: false,
  mentionsOff: {},
  hydrate: (settings) => {
    set({ mentionsOff: settings.browserMentions ?? {} })
  },
  loadSetup: async () => {
    if (!window.api.chrome?.checkSetup) return
    set({ setupLoading: true })
    try {
      set({ setup: await window.api.chrome.checkSetup() })
    } finally {
      set({ setupLoading: false })
    }
  },
  ensureSetup: () => {
    if (get().setup == null && !get().setupLoading) void get().loadSetup().catch(() => {})
  },
  setMentionEnabled: async (family, enabled) => {
    const previous = get().mentionsOff
    const next: BrowserMentionSettings = { ...previous }
    if (enabled) delete next[family]
    else next[family] = false
    set({ mentionsOff: next })
    try {
      await window.api.settings.set({ browserMentions: next })
    } catch (error) {
      set({ mentionsOff: previous })
      throw error
    }
  }
}))
