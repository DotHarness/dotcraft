import { createContext, useContext } from 'react'

export interface FloatingChatContextValue {
  active: boolean
  isCompact: boolean
  isMinimized: boolean
  forceExpanded: boolean
  working: boolean
  unread: boolean
  latestPreview: string | null
  expand: () => void
}

const DEFAULT_FLOATING_CHAT_CONTEXT: FloatingChatContextValue = {
  active: false,
  isCompact: false,
  isMinimized: false,
  forceExpanded: false,
  working: false,
  unread: false,
  latestPreview: null,
  expand: () => {}
}

export const FloatingChatContext = createContext<FloatingChatContextValue>(DEFAULT_FLOATING_CHAT_CONTEXT)

export function useFloatingChatContext(): FloatingChatContextValue {
  return useContext(FloatingChatContext)
}
