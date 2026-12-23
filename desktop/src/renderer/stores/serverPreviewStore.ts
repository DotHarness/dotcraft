import { create } from 'zustand'

const MAX_PREVIEWS = 20

export interface ServerPreviewSnapshot {
  readonly picture: string
  readonly title?: string
  readonly final: boolean
}

interface ServerPreviewState {
  snapshots: ReadonlyMap<string, ServerPreviewSnapshot>
  setSnapshot(key: string, snapshot: ServerPreviewSnapshot): void
}

export const useServerPreviewStore = create<ServerPreviewState>((set) => ({
  snapshots: new Map(),
  setSnapshot: (key, snapshot) => set((state) => ({
    snapshots: new Map([...state.snapshots, [key, snapshot] as const].slice(-MAX_PREVIEWS))
  }))
}))
