import { create } from 'zustand'

const STORAGE_KEY = 'dotcraft.chatSteps'

function readShown(): Record<string, true> {
  try {
    const parsed: unknown = JSON.parse(localStorage.getItem(STORAGE_KEY) ?? '{}')
    return parsed && typeof parsed === 'object' ? parsed as Record<string, true> : {}
  } catch {
    return {}
  }
}

interface ChatStepsState {
  /** Chat-presented threads whose full transcript the person chose to see. */
  shown: Readonly<Record<string, true>>
  toggle(threadId: string): void
}

export const useChatStepsStore = create<ChatStepsState>((set) => ({
  shown: readShown(),
  toggle(threadId) {
    set((state) => {
      const shown = { ...state.shown }
      if (shown[threadId]) delete shown[threadId]
      else shown[threadId] = true
      try {
        localStorage.setItem(STORAGE_KEY, JSON.stringify(shown))
      } catch {}
      return { shown }
    })
  }
}))

export function useShowsChat(threadId: string | null | undefined, presentation: string | undefined): boolean {
  const showSteps = useChatStepsStore((state) => (threadId ? state.shown[threadId] === true : false))
  return presentation === 'chat' && !showSteps
}
