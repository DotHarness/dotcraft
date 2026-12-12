import { create } from 'zustand'

export type FloatingChatPresentation = 'compact' | 'expanded'
export type FloatingDockPosition =
  | 'bottom-right'
  | 'bottom-center'
  | 'bottom-left'
  | 'top-right'
  | 'top-left'

export interface FloatingChatSize {
  width: number
  height: number
}

interface PersistedFloatingChatPrefs {
  dockPosition?: FloatingDockPosition
  expandedSize?: FloatingChatSize | null
  compactWidth?: number | null
}

const STORAGE_KEY = 'dotcraft.floatingChat.v1'
const VALID_DOCKS = new Set<FloatingDockPosition>([
  'bottom-right',
  'bottom-center',
  'bottom-left',
  'top-right',
  'top-left'
])

function readPersistedPrefs(): PersistedFloatingChatPrefs {
  try {
    const raw = window.localStorage.getItem(STORAGE_KEY)
    if (!raw) return {}
    const parsed = JSON.parse(raw) as PersistedFloatingChatPrefs
    const dockPosition = parsed.dockPosition && VALID_DOCKS.has(parsed.dockPosition)
      ? parsed.dockPosition
      : undefined
    const expandedSize = parsed.expandedSize
      && Number.isFinite(parsed.expandedSize.width)
      && Number.isFinite(parsed.expandedSize.height)
      ? { width: Math.round(parsed.expandedSize.width), height: Math.round(parsed.expandedSize.height) }
      : null
    const compactWidth = typeof parsed.compactWidth === 'number' && Number.isFinite(parsed.compactWidth)
      ? Math.round(parsed.compactWidth)
      : null
    return { dockPosition, expandedSize, compactWidth }
  } catch {
    return {}
  }
}

function writePersistedPrefs(prefs: PersistedFloatingChatPrefs): void {
  try {
    window.localStorage.setItem(STORAGE_KEY, JSON.stringify(prefs))
  } catch {
  }
}

export interface FloatingChatState {
  presentation: FloatingChatPresentation
  minimized: boolean
  dockPosition: FloatingDockPosition
  expandedSize: FloatingChatSize | null
  compactWidth: number | null
  unreadByThread: Record<string, boolean>
  dismissedPreviewKey: string | null

  setPresentation(presentation: FloatingChatPresentation): void
  setMinimized(minimized: boolean): void
  setDockPosition(dockPosition: FloatingDockPosition): void
  setExpandedSize(size: FloatingChatSize | null): void
  setCompactWidth(width: number | null): void
  resetLayout(): void
  markUnread(threadId: string): void
  markRead(threadId: string): void
  dismissPreview(previewKey: string): void
  reset(): void
}

const initialPrefs = typeof window !== 'undefined' ? readPersistedPrefs() : {}

export const useFloatingChatStore = create<FloatingChatState>((set, get) => ({
  presentation: 'compact',
  minimized: false,
  dockPosition: initialPrefs.dockPosition ?? 'bottom-right',
  expandedSize: initialPrefs.expandedSize ?? null,
  compactWidth: initialPrefs.compactWidth ?? null,
  unreadByThread: {},
  dismissedPreviewKey: null,

  setPresentation(presentation) {
    set({ presentation })
  },

  setMinimized(minimized) {
    set({ minimized })
  },

  setDockPosition(dockPosition) {
    set({ dockPosition })
    const s = get()
    writePersistedPrefs({
      dockPosition,
      expandedSize: s.expandedSize,
      compactWidth: s.compactWidth
    })
  },

  setExpandedSize(expandedSize) {
    set({ expandedSize })
    const s = get()
    writePersistedPrefs({
      dockPosition: s.dockPosition,
      expandedSize,
      compactWidth: s.compactWidth
    })
  },

  setCompactWidth(compactWidth) {
    set({ compactWidth })
    const s = get()
    writePersistedPrefs({
      dockPosition: s.dockPosition,
      expandedSize: s.expandedSize,
      compactWidth
    })
  },

  resetLayout() {
    set({
      dockPosition: 'bottom-right',
      expandedSize: null,
      compactWidth: null,
      minimized: false,
      presentation: 'expanded'
    })
    writePersistedPrefs({ dockPosition: 'bottom-right', expandedSize: null, compactWidth: null })
  },

  markUnread(threadId) {
    set((state) => (
      state.unreadByThread[threadId]
        ? state
        : { unreadByThread: { ...state.unreadByThread, [threadId]: true } }
    ))
  },

  markRead(threadId) {
    set((state) => {
      if (!state.unreadByThread[threadId]) return state
      const next = { ...state.unreadByThread }
      delete next[threadId]
      return { unreadByThread: next }
    })
  },

  dismissPreview(previewKey) {
    set({ dismissedPreviewKey: previewKey })
  },

  reset() {
    set({
      presentation: 'compact',
      minimized: false,
      dockPosition: 'bottom-right',
      expandedSize: null,
      compactWidth: null,
      unreadByThread: {},
      dismissedPreviewKey: null
    })
  }
}))
