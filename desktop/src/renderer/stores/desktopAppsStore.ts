import { create } from 'zustand'
import type { DesktopApp } from '../../shared/desktopApps'

const REFRESH_MS = 30_000

interface DesktopAppsState {
  apps: DesktopApp[]
  refreshedAt: number
  refresh: () => void
}

export const useDesktopAppsStore = create<DesktopAppsState>((set, get) => ({
  apps: [],
  refreshedAt: 0,
  refresh: () => {
    if (!window.api.computerUse?.listApps || Date.now() - get().refreshedAt < REFRESH_MS) return
    set({ refreshedAt: Date.now() })
    void window.api.computerUse.listApps()
      .then((apps) => set({ apps }))
      .catch(() => set({ refreshedAt: 0 }))
  }
}))
