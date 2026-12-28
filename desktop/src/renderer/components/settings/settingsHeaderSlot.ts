import { createContext } from 'react'

export const SettingsHeaderSlotContext = createContext<HTMLElement | null>(null)

export const SettingsScrollToTopContext = createContext<() => void>(() => undefined)
