import { create } from 'zustand'
import type { ModelSelection } from '../../shared/modelPreference'

interface ConductorModelState {
  model: ModelSelection | null
  hydrate: (settings: { conductorModel?: ModelSelection | null }) => void
  save: (model: ModelSelection | null) => Promise<void>
}

export const useConductorModelStore = create<ConductorModelState>((set) => ({
  model: null,
  hydrate: (settings) => {
    set({ model: settings.conductorModel ?? null })
  },
  save: async (model) => {
    await window.api.settings.set({ conductorModel: model })
    set({ model })
  }
}))
