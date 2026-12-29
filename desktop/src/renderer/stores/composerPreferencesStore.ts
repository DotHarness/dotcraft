import { create } from 'zustand'
import type { FollowUpQueueMode } from '../../shared/desktopSettings'
import { normalizeNewTaskPromptMode, type NewTaskPromptMode } from '../../shared/threadTasks'
import {
  DEFAULT_VISIBLE_REASONING_EFFORTS,
  normalizeVisibleReasoningEfforts,
  type VisibleReasoningEffort
} from '../../shared/reasoningVisibility'

export type NewChatApprovalPolicy = 'prompt' | 'autoApprove'

interface ComposerPreferencesState {
  followUpQueueMode: FollowUpQueueMode
  newTaskPrompt: NewTaskPromptMode
  newChatApprovalPolicy: NewChatApprovalPolicy | null
  visibleReasoningEfforts: readonly VisibleReasoningEffort[]
  tokenHudVisible: boolean
  saving: boolean
  hydrate: (settings: {
    followUpQueueMode?: unknown
    newTaskPrompt?: unknown
    newChatApprovalPolicy?: unknown
    visibleReasoningEfforts?: unknown
    tokenHudVisible?: unknown
  }) => void
  saveFollowUpQueueMode: (mode: FollowUpQueueMode) => Promise<void>
  saveNewTaskPrompt: (mode: NewTaskPromptMode) => Promise<void>
  saveNewChatApprovalPolicy: (policy: NewChatApprovalPolicy | null) => Promise<void>
  saveVisibleReasoningEfforts: (efforts: readonly VisibleReasoningEffort[]) => Promise<void>
  saveTokenHudVisible: (visible: boolean) => Promise<void>
}

export const useComposerPreferencesStore = create<ComposerPreferencesState>((set, get) => ({
  followUpQueueMode: 'steer',
  newTaskPrompt: 'ask',
  newChatApprovalPolicy: null,
  visibleReasoningEfforts: DEFAULT_VISIBLE_REASONING_EFFORTS,
  tokenHudVisible: true,
  saving: false,
  hydrate: (settings) => {
    set({
      followUpQueueMode: settings.followUpQueueMode === 'queue' ? 'queue' : 'steer',
      newTaskPrompt: normalizeNewTaskPromptMode(settings.newTaskPrompt),
      newChatApprovalPolicy: settings.newChatApprovalPolicy === 'prompt' || settings.newChatApprovalPolicy === 'autoApprove'
        ? settings.newChatApprovalPolicy
        : null,
      visibleReasoningEfforts: normalizeVisibleReasoningEfforts(settings.visibleReasoningEfforts)
        ?? DEFAULT_VISIBLE_REASONING_EFFORTS,
      tokenHudVisible: settings.tokenHudVisible !== false
    })
  },
  saveFollowUpQueueMode: async (mode) => {
    if (get().saving) return
    set({ saving: true })
    try {
      await window.api.settings.set({ followUpQueueMode: mode })
      set({ followUpQueueMode: mode })
    } finally {
      set({ saving: false })
    }
  },
  saveNewTaskPrompt: async (mode) => {
    await window.api.settings.set({ newTaskPrompt: mode })
    set({ newTaskPrompt: mode })
  },
  saveNewChatApprovalPolicy: async (policy) => {
    const previous = get().newChatApprovalPolicy
    set({ newChatApprovalPolicy: policy })
    try {
      await window.api.settings.set({ newChatApprovalPolicy: policy ?? undefined })
    } catch (error) {
      set({ newChatApprovalPolicy: previous })
      throw error
    }
  },
  saveVisibleReasoningEfforts: async (efforts) => {
    const previous = get().visibleReasoningEfforts
    set({ visibleReasoningEfforts: efforts })
    try {
      await window.api.settings.set({ visibleReasoningEfforts: [...efforts] })
    } catch (error) {
      set({ visibleReasoningEfforts: previous })
      throw error
    }
  },
  saveTokenHudVisible: async (visible) => {
    const previous = get().tokenHudVisible
    set({ tokenHudVisible: visible })
    try {
      await window.api.settings.set({ tokenHudVisible: visible })
    } catch (error) {
      set({ tokenHudVisible: previous })
      throw error
    }
  }
}))
