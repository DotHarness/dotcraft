import { create } from 'zustand'
import {
  DEFAULT_PROJECT_APPEARANCE,
  isDefaultProjectAppearance,
  normalizeProjectAppearances,
  type ProjectAppearance
} from '../../shared/projectAppearance'
import { normalizeWorkspaceProjectKey } from '../../shared/workspaceProjectKey'

interface ProjectAppearanceState {
  appearances: Record<string, ProjectAppearance>
  hydrate(settings: { projectAppearances?: unknown }): void
  setAppearance(projectKey: string, appearance: ProjectAppearance | null): void
}

export const useProjectAppearanceStore = create<ProjectAppearanceState>((set, get) => ({
  appearances: {},

  hydrate(settings) {
    set({ appearances: normalizeProjectAppearances(settings.projectAppearances) ?? {} })
  },

  setAppearance(projectKey, appearance) {
    const key = normalizeWorkspaceProjectKey(projectKey)
    if (!key) return
    const appearances = { ...get().appearances }
    if (appearance == null || isDefaultProjectAppearance(appearance)) delete appearances[key]
    else appearances[key] = appearance
    set({ appearances })
    // Only this project's entry is sent so main merges it by key, and the default marker clears it.
    void window.api?.settings
      ?.set({ projectAppearances: { [key]: appearance ?? DEFAULT_PROJECT_APPEARANCE } })
      .catch((err: unknown) => console.error('settings:set projectAppearances failed:', err))
  }
}))

export function useProjectAppearance(projectKey: string | null | undefined): ProjectAppearance | null {
  return useProjectAppearanceStore((state) => {
    const key = normalizeWorkspaceProjectKey(projectKey)
    return key ? state.appearances[key] ?? null : null
  })
}
