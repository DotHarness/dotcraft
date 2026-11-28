import { create } from 'zustand'
import type { AddTabMenuAction } from '../../shared/addTabMenu'
import {
  DEFAULT_NEW_TAB_SHORTCUTS,
  normalizeNewTabShortcuts,
  withNewTabShortcutUse,
  type NewTabShortcuts
} from '../../shared/newTabShortcuts'

interface NewTabShortcutsState {
  shortcuts: NewTabShortcuts
  hydrate(settings: { newTabShortcuts?: unknown }): void
  recordUse(action: AddTabMenuAction): void
  arrange(pins: AddTabMenuAction[], order: AddTabMenuAction[]): void
  reset(): void
}

function persist(newTabShortcuts: NewTabShortcuts): void {
  void window.api.settings
    .set({ newTabShortcuts })
    .catch((err: unknown) => console.error('settings:set newTabShortcuts failed:', err))
}

export const useNewTabShortcutsStore = create<NewTabShortcutsState>((set, get) => {
  const commit = (shortcuts: NewTabShortcuts): void => {
    set({ shortcuts })
    persist(shortcuts)
  }
  return {
    shortcuts: DEFAULT_NEW_TAB_SHORTCUTS,
    hydrate(settings) {
      set({ shortcuts: normalizeNewTabShortcuts(settings.newTabShortcuts) ?? DEFAULT_NEW_TAB_SHORTCUTS })
    },
    recordUse(action) {
      commit(withNewTabShortcutUse(get().shortcuts, action, Date.now()))
    },
    arrange(pins, order) {
      commit({ ...get().shortcuts, pins, order })
    },
    reset() {
      commit(DEFAULT_NEW_TAB_SHORTCUTS)
    }
  }
})
