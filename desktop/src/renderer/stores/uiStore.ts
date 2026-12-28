import { create } from 'zustand'
import type { ComposerFileAttachment, ImageAttachment, InputPart, ThreadMode } from '../types/conversation'
import type { ComposerDraftSegment } from '../types/composerDraft'
import type { ThreadConfigurationWire } from '../types/thread'
import type { InferenceSpeedWire, ReasoningEffortWire, ReasoningOutputWire } from './modelCatalogStore'
import { normalizeSettingsTab, type SettingsTab } from '../types/settings'
import type { DiffMarkerMode } from '../../shared/appearance'
import { useThreadStore } from './threadStore'
import { useDetailPanelStore } from './detailPanelStore'
import { useWorkspaceResourcesStore } from './providerConnectionScope'
import { useWorkspaceProjectsStore } from './workspaceProjectsStore'
import type { ThreadTitleRequest } from '../utils/threadTitleGeneration'
import type { TurnModelSettings } from '../utils/turnModelSettings'
import { markUserMessageSent } from '../utils/userMessageEntrance'
import {
  projectThreadNavigationActions,
  type ProjectThreadNavigationActions,
  type ProjectThreadNavigationState
} from './projectThreadNavigation'
import {
  AGENT_BUILDER_CHAT_DEFAULT_WIDTH,
  AGENT_BUILDER_CHAT_DEFAULT_WIDTH_RATIO,
  AGENT_BUILDER_CHAT_MIN_WIDTH
} from '../utils/agentBuilderLayout'

export type { PendingProjectThreadOpen, PendingProjectThreadOpenInput } from './projectThreadNavigation'

const SIDEBAR_DEFAULT_WIDTH = 240
const SIDEBAR_MIN_WIDTH = 200

const DETAIL_DEFAULT_WIDTH = 600
const DETAIL_MIN_WIDTH = 300
const DETAIL_DEFAULT_MAIN_SURFACE_WIDTH = 1676
const DETAIL_DEFAULT_WIDTH_RATIO = DETAIL_DEFAULT_WIDTH / DETAIL_DEFAULT_MAIN_SURFACE_WIDTH

const EXPLORER_DEFAULT_WIDTH = 260
const EXPLORER_MIN_WIDTH = 180
const EXPLORER_MAX_WIDTH = 480

const PENDING_WELCOME_TIMEOUT_MS = 30_000

export type ChangesDiffMode = 'inline' | 'split'

export interface ResponseChangesScope {
  threadId: string
  turnIds: readonly string[]
}

export type BuiltInMainView = 'conversation' | 'agents' | 'skills' | 'automations' | 'spaces'
export type DesktopPluginMainView = `desktop-plugin:${string}:${string}`
export type ActiveMainView = BuiltInMainView | DesktopPluginMainView
export type SelectedChannelKey = `channel:${string}` | `external:${string}` | null

export type PluginCatalogSurface = 'plugins' | 'skills' | 'channels'

export type BrowserSettingsPage = 'history' | 'downloads'

export interface ComposerImageAttachmentRequest {
  /** The draft that receives the image. Without one, the foreground composer takes it. */
  threadId?: string
  dataUrl: string
  fileName: string
  mimeType: string
}

export interface WelcomeDraft {
  text: string
  segments?: ComposerDraftSegment[]
  selectionStart?: number
  selectionEnd?: number
  images: ImageAttachment[]
  files?: ComposerFileAttachment[]
  mode: ThreadMode
  creator?: boolean
  providerId?: string
  model: string
  reasoning?: {
    enabled: boolean
    effort: ReasoningEffortWire
    output: ReasoningOutputWire
  }
  speed?: InferenceSpeedWire
  updatedAt: number
}

interface PendingWelcomeTurnInput {
  threadId: string
  clientUserMessageId?: string
  text: string
  inputParts: InputPart[]
  images?: ImageAttachment[]
  files?: ComposerFileAttachment[]
  sentAsGoal?: boolean
  modelSettings?: TurnModelSettings
  title?: ThreadTitleRequest
}

export type PendingWelcomeTurn = PendingWelcomeTurnInput & { clientUserMessageId: string }

export interface PendingThreadCreation {
  requestId: string
  createdAt: number
  workspacePath: string
  text: string
  inputParts: InputPart[]
  sentAsGoal?: boolean
  creator?: boolean
  threadName: string
  configuration: ThreadConfigurationWire
  threadId?: string
}

export interface EnvironmentSettingsTarget {
  projectPath: string
  environmentId?: string
  create?: boolean
  returnsToCaller: boolean
}

export interface UIState extends ProjectThreadNavigationState {
  activeMainView: ActiveMainView
  settingsOpen: boolean
  pluginCatalogSurface: PluginCatalogSurface
  browserSettingsPage: BrowserSettingsPage | null
  memoryJournalOpen: boolean
  activeSettingsTab: SettingsTab
  environmentSettingsTarget: EnvironmentSettingsTarget | null
  selectedChannelKey: SelectedChannelKey
  sidebarPreferredCollapsed: boolean
  sidebarCollapsed: boolean
  sidebarWidth: number
  agentBuilderChatWidthRatio: number
  agentBuilderChatWidth: number
  responsiveLayout: 'full' | 'no-detail' | 'collapsed'
  quickOpenVisible: boolean
  explorerVisible: boolean
  slideSidebarVisible: boolean
  explorerWidth: number
  explorerRevealPath: string | null
  selectedChangeKey: string | null
  responseChangesScope: ResponseChangesScope | null
  changesDiffModeByThread: Record<string, ChangesDiffMode>
  changesWordWrap: boolean
  composerPrefill: string | null
  composerImageAttachmentRequest: {
    id: number
    image: ComposerImageAttachmentRequest
  } | null
  pendingWelcomeTurn: (PendingWelcomeTurn & { createdAt: number }) | null
  pendingThreadCreation: PendingThreadCreation | null
  welcomeDraft: WelcomeDraft | null

  welcomeDraftsByWorkspace: Record<string, WelcomeDraft>
  welcomeDraftWorkspacePath: string | null
  welcomeDraftStageSeq: number
  planApprovalDismissed: Record<string, boolean>
  showThinkingContent: boolean
  projectsSectionCollapsed: boolean
  pinnedSectionCollapsed: boolean
  chatsSectionCollapsed: boolean
  diffMarkers: DiffMarkerMode
}

interface UIStore extends UIState, ProjectThreadNavigationActions {
  /** Navigating the main view also closes Settings. */
  setActiveMainView(view: ActiveMainView): void
  openSettings(tab?: SettingsTab): void
  openMemoryJournal(): void
  setPluginCatalogSurface(surface: PluginCatalogSurface): void
  goToNewChat(options?: { workspacePath?: string; clearDraft?: boolean }): void
  setActiveSettingsTab(tab: SettingsTab): void
  openEnvironmentSettings(request: Omit<EnvironmentSettingsTarget, 'returnsToCaller'>): void
  clearEnvironmentSettingsTarget(): void
  setSelectedChannelKey(key: SelectedChannelKey): void
  requestCloseSettings(): void
  setDiffMarkers(mode: DiffMarkerMode): void
  toggleSidebar(): void
  setSidebarCollapsed(collapsed: boolean): void
  setSidebarWidth(width: number): void
  setResponsiveLayout(layout: 'full' | 'no-detail' | 'collapsed'): void
  setAgentBuilderChatWidth(width: number, splitWidth?: number | null): void
  setQuickOpenVisible(visible: boolean): void
  toggleExplorer(): void
  toggleSlideSidebar(): void
  setExplorerVisible(visible: boolean): void
  setExplorerWidth(width: number): void
  revealInExplorer(absoluteDir: string): void
  consumeExplorerReveal(): void
  selectChangeKey(key: string | null, scope?: ResponseChangesScope | null): void
  getChangesDiffMode(threadId: string | null): ChangesDiffMode
  setChangesDiffMode(threadId: string | null, mode: ChangesDiffMode): void
  toggleChangesWordWrap(): void
  showChangesForKey(key: string | null, scope?: ResponseChangesScope): void
  /** Set text to be picked up by InputComposer on its next mount. */
  setComposerPrefill(text: string): void
  consumeComposerPrefill(): string | null
  requestComposerImageAttachment(image: ComposerImageAttachmentRequest): void
  consumeComposerImageAttachmentRequest(): ComposerImageAttachmentRequest | null
  setPendingWelcomeTurn(payload: PendingWelcomeTurnInput | null): void
  setPendingThreadCreation(payload: PendingThreadCreation | null): void
  resolvePendingThreadCreation(requestId: string, threadId: string): void
  consumePendingWelcomeTurnIfMatch(threadId: string): Omit<PendingWelcomeTurn, 'threadId'> | null
  cancelPendingWelcomeTurnForThread(threadId: string): void
  setWelcomeDraft(draft: Omit<WelcomeDraft, 'updatedAt'> | null, workspacePath?: string): void
  clearWelcomeDraft(workspacePath?: string): void
  stageWelcomeDraft(
    draft: Omit<WelcomeDraft, 'updatedAt' | 'mode' | 'model'> & { mode?: ThreadMode; model?: string },
    workspacePath?: string
  ): void
  setWelcomeDraftWorkspace(workspacePath: string): void
  getWelcomeDraftForWorkspace(workspacePath: string): WelcomeDraft | null
  dismissPlanApproval(turnId: string): void
  setShowThinkingContent(visible: boolean): void
  setProjectsSectionCollapsed(collapsed: boolean): void
  setPinnedSectionCollapsed(collapsed: boolean): void
  setChatsSectionCollapsed(collapsed: boolean): void
  resetPlanApprovalDismissed(): void
}

interface InternalState {
  _pendingWelcomeTimer: ReturnType<typeof setTimeout> | null
}

let settingsCloseGuard: (() => boolean) | null = null

/** Lets the mounted Settings page veto closing, such as to confirm discarding edits. */
export function setSettingsCloseGuard(guard: () => boolean): () => void {
  settingsCloseGuard = guard
  return () => {
    if (settingsCloseGuard === guard) settingsCloseGuard = null
  }
}

export function resolveResponsivePanels(
  layout: UIState['responsiveLayout'],
  sidebarPreferredCollapsed: boolean
): Pick<UIState, 'sidebarCollapsed'> {
  return { sidebarCollapsed: layout === 'collapsed' || sidebarPreferredCollapsed }
}

function normalizeWorkspaceDraftKey(path: string | null | undefined): string {
  return (path ?? '').trim().replace(/\\/g, '/').replace(/\/+$/u, '').toLowerCase()
}

function resolveActiveWelcomeDraftWorkspace(fallback: string | null): string {
  const scopeProjectKey = useWorkspaceResourcesStore.getState().scope?.projectKey
  if (scopeProjectKey) return scopeProjectKey
  const { foregroundProjectId, foregroundWorkspacePath } = useWorkspaceProjectsStore.getState()
  if (foregroundProjectId) return foregroundProjectId
  if (foregroundWorkspacePath) return foregroundWorkspacePath
  return fallback ?? ''
}

function cloneWelcomeDraft(draft: WelcomeDraft): WelcomeDraft {
  return {
    ...draft,
    images: [...draft.images],
    files: draft.files ? [...draft.files] : [],
    segments: draft.segments ? [...draft.segments] : undefined
  }
}

export const useUIStore = create<UIStore & InternalState>((set, get) => ({
  activeMainView: 'conversation',
  settingsOpen: false,
  pluginCatalogSurface: 'plugins',
  browserSettingsPage: null,
  memoryJournalOpen: false,
  activeSettingsTab: 'general',
  environmentSettingsTarget: null,
  selectedChannelKey: null,
  sidebarPreferredCollapsed: false,
  sidebarCollapsed: false,
  sidebarWidth: SIDEBAR_DEFAULT_WIDTH,
  agentBuilderChatWidthRatio: AGENT_BUILDER_CHAT_DEFAULT_WIDTH_RATIO,
  agentBuilderChatWidth: AGENT_BUILDER_CHAT_DEFAULT_WIDTH,
  responsiveLayout: 'full',
  quickOpenVisible: false,
  explorerVisible: false,
  slideSidebarVisible: true,
  explorerWidth: EXPLORER_DEFAULT_WIDTH,
  explorerRevealPath: null,
  selectedChangeKey: null,
  responseChangesScope: null,
  changesDiffModeByThread: {},
  changesWordWrap: false,
  composerPrefill: null,
  composerImageAttachmentRequest: null,
  pendingWelcomeTurn: null,
  pendingThreadCreation: null,
  pendingProjectThreadOpen: null,
  welcomeDraft: null,
  welcomeDraftsByWorkspace: {},
  welcomeDraftWorkspacePath: null,
  welcomeDraftStageSeq: 0,
  planApprovalDismissed: {},
  showThinkingContent: false,
  projectsSectionCollapsed: false,
  pinnedSectionCollapsed: false,
  chatsSectionCollapsed: false,
  diffMarkers: 'color',

  setActiveMainView(view) {
    set({ activeMainView: view, settingsOpen: false })
  },

  openSettings(tab) {
    set(tab
      ? { settingsOpen: true, activeSettingsTab: normalizeSettingsTab(tab), browserSettingsPage: null, memoryJournalOpen: false }
      : { settingsOpen: true })
  },

  openMemoryJournal() {
    get().openSettings('personalization')
    set({ memoryJournalOpen: true })
  },

  setPluginCatalogSurface(surface) {
    set({ pluginCatalogSurface: surface })
  },

  goToNewChat(options) {
    useThreadStore.getState().setActiveThreadId(null)
    if (options?.clearDraft) {
      get().clearWelcomeDraft(options.workspacePath)
    }
    if (options?.workspacePath) {
      get().setWelcomeDraftWorkspace(options.workspacePath)
    }
    set({ activeMainView: 'conversation', settingsOpen: false, planApprovalDismissed: {} })
  },

  setActiveSettingsTab(tab) {
    set({ activeSettingsTab: normalizeSettingsTab(tab), browserSettingsPage: null, memoryJournalOpen: false })
  },

  openEnvironmentSettings(request) {
    set((state) => ({
      environmentSettingsTarget: { ...request, returnsToCaller: !state.settingsOpen },
      activeSettingsTab: 'worktrees',
      browserSettingsPage: null,
      memoryJournalOpen: false,
      settingsOpen: true
    }))
  },

  clearEnvironmentSettingsTarget() {
    set({ environmentSettingsTarget: null })
  },

  setSelectedChannelKey(key) {
    set({ selectedChannelKey: key })
  },

  requestCloseSettings() {
    if (settingsCloseGuard && !settingsCloseGuard()) return
    set({ settingsOpen: false })
  },

  toggleSidebar() {
    set((state) => {
      const sidebarPreferredCollapsed = !state.sidebarPreferredCollapsed
      return {
        sidebarPreferredCollapsed,
        ...resolveResponsivePanels(
          state.responsiveLayout,
          sidebarPreferredCollapsed
        )
      }
    })
  },

  setSidebarCollapsed(collapsed: boolean) {
    set((state) => ({
      sidebarPreferredCollapsed: collapsed,
      ...resolveResponsivePanels(
        state.responsiveLayout,
        collapsed
      )
    }))
  },

  setSidebarWidth(width: number) {
    const clamped = Math.max(SIDEBAR_MIN_WIDTH, width)
    set({ sidebarWidth: clamped })
  },

  setResponsiveLayout(layout) {
    set((state) => ({
      responsiveLayout: layout,
      ...resolveResponsivePanels(
        layout,
        state.sidebarPreferredCollapsed
      )
    }))
  },

  setAgentBuilderChatWidth(width: number, splitWidth?: number | null) {
    const clamped = Math.max(AGENT_BUILDER_CHAT_MIN_WIDTH, width)
    if (splitWidth != null && splitWidth > 0) {
      set({
        agentBuilderChatWidth: clamped,
        agentBuilderChatWidthRatio: clamped / splitWidth
      })
      return
    }
    set({ agentBuilderChatWidth: clamped })
  },

  setQuickOpenVisible(visible: boolean) {
    set({ quickOpenVisible: visible })
  },

  toggleExplorer() {
    set((state) => ({ explorerVisible: !state.explorerVisible }))
  },

  toggleSlideSidebar() {
    set((state) => ({ slideSidebarVisible: !state.slideSidebarVisible }))
  },

  setExplorerVisible(visible: boolean) {
    set({ explorerVisible: visible })
  },

  setExplorerWidth(width: number) {
    const clamped = Math.min(EXPLORER_MAX_WIDTH, Math.max(EXPLORER_MIN_WIDTH, width))
    set({ explorerWidth: clamped })
  },

  revealInExplorer(absoluteDir: string) {
    set({ explorerVisible: true, explorerRevealPath: absoluteDir })
  },

  consumeExplorerReveal() {
    if (get().explorerRevealPath !== null) {
      set({ explorerRevealPath: null })
    }
  },

  selectChangeKey(key, scope) {
    set((state) => ({ selectedChangeKey: key, responseChangesScope: scope === undefined ? state.responseChangesScope : scope }))
  },

  getChangesDiffMode(threadId) {
    if (!threadId) return 'inline'
    return get().changesDiffModeByThread[threadId] ?? 'inline'
  },

  setChangesDiffMode(threadId, mode) {
    if (!threadId) return
    set((state) => ({
      changesDiffModeByThread: {
        ...state.changesDiffModeByThread,
        [threadId]: mode
      }
    }))
  },

  toggleChangesWordWrap() {
    set((state) => ({ changesWordWrap: !state.changesWordWrap }))
  },

  showChangesForKey(key, scope) {
    get().selectChangeKey(key, scope ?? null)
    useDetailPanelStore.getState().setActiveDetailTab('changes')
  },

  setComposerPrefill(text) {
    set({ composerPrefill: text })
  },

  consumeComposerPrefill() {
    const text = get().composerPrefill
    set({ composerPrefill: null })
    return text
  },

  requestComposerImageAttachment(image) {
    set({ composerImageAttachmentRequest: { id: Date.now(), image } })
  },

  consumeComposerImageAttachmentRequest() {
    const request = get().composerImageAttachmentRequest
    set({ composerImageAttachmentRequest: null })
    return request?.image ?? null
  },

  setPendingThreadCreation(payload) {
    if (payload) markUserMessageSent(payload.requestId)
    set({ pendingThreadCreation: payload })
  },

  resolvePendingThreadCreation(requestId, threadId) {
    set((state) => state.pendingThreadCreation?.requestId === requestId
      ? { pendingThreadCreation: { ...state.pendingThreadCreation, threadId } }
      : {})
  },

  setPendingWelcomeTurn(payload) {
    const existing = get()._pendingWelcomeTimer
    if (existing != null) {
      clearTimeout(existing)
    }

    if (payload == null) {
      set({ pendingWelcomeTurn: null, _pendingWelcomeTimer: null })
      return
    }

    const clientUserMessageId = payload.clientUserMessageId ?? crypto.randomUUID()
    if (!payload.clientUserMessageId) markUserMessageSent(clientUserMessageId)
    const timer = setTimeout(() => {
      const current = get().pendingWelcomeTurn
      if (current != null) {
        console.warn('pendingWelcomeTurn timed out, clearing')
        set({ pendingWelcomeTurn: null, _pendingWelcomeTimer: null })
      }
    }, PENDING_WELCOME_TIMEOUT_MS)

    set({
      pendingWelcomeTurn: {
        ...payload,
        clientUserMessageId,
        createdAt: Date.now()
      },
      _pendingWelcomeTimer: timer
    })
  },

  consumePendingWelcomeTurnIfMatch(threadId) {
    const p = get().pendingWelcomeTurn
    if (p && p.threadId === threadId) {
      const timer = get()._pendingWelcomeTimer
      if (timer != null) {
        clearTimeout(timer)
      }
      set({ pendingWelcomeTurn: null, _pendingWelcomeTimer: null })
      const { text, inputParts, images, files, sentAsGoal, title } = p
      return {
        clientUserMessageId: p.clientUserMessageId,
        text,
        inputParts,
        ...(images !== undefined ? { images } : {}),
        ...(files !== undefined ? { files } : {}),
        ...(sentAsGoal !== undefined ? { sentAsGoal } : {}),
        ...(title !== undefined ? { title } : {})
      }
    }
    return null
  },

  cancelPendingWelcomeTurnForThread(threadId) {
    const p = get().pendingWelcomeTurn
    if (p?.threadId === threadId) {
      const timer = get()._pendingWelcomeTimer
      if (timer != null) {
        clearTimeout(timer)
      }
      set({ pendingWelcomeTurn: null, _pendingWelcomeTimer: null })
    }
  },

  ...projectThreadNavigationActions(set, get),

  setWelcomeDraft(draft, workspacePath) {
    const current = get()
    const rawPath = workspacePath ?? current.welcomeDraftWorkspacePath ?? ''
    const key = normalizeWorkspaceDraftKey(rawPath)
    if (draft == null) {
      set((state) => {
        const drafts = { ...state.welcomeDraftsByWorkspace }
        delete drafts[key]
        const mirrorsCurrent = normalizeWorkspaceDraftKey(state.welcomeDraftWorkspacePath) === key
        return {
          welcomeDraftsByWorkspace: drafts,
          ...(mirrorsCurrent ? { welcomeDraft: null } : {})
        }
      })
      return
    }
    const nextDraft: WelcomeDraft = {
      ...draft,
      images: [...draft.images],
      files: draft.files ? [...draft.files] : [],
      segments: draft.segments ? [...draft.segments] : undefined,
      selectionStart: draft.selectionStart,
      selectionEnd: draft.selectionEnd,
      updatedAt: Date.now()
    }
    set((state) => {
      const shouldMirror = state.welcomeDraftWorkspacePath == null
        || normalizeWorkspaceDraftKey(state.welcomeDraftWorkspacePath) === key
      return {
        welcomeDraftsByWorkspace: {
          ...state.welcomeDraftsByWorkspace,
          [key]: nextDraft
        },
        ...(shouldMirror ? { welcomeDraft: nextDraft, welcomeDraftWorkspacePath: rawPath } : {})
      }
    })
  },

  clearWelcomeDraft(workspacePath) {
    get().setWelcomeDraft(null, workspacePath)
  },

  stageWelcomeDraft(draft, workspacePath) {
    const targetWorkspacePath = workspacePath ?? resolveActiveWelcomeDraftWorkspace(get().welcomeDraftWorkspacePath)
    const existing = get().getWelcomeDraftForWorkspace(targetWorkspacePath)
    get().setWelcomeDraft({
      ...draft,
      mode: draft.mode ?? existing?.mode ?? 'agent',
      model: draft.model || existing?.model || 'Default'
    }, targetWorkspacePath)
    set((state) => ({ welcomeDraftStageSeq: state.welcomeDraftStageSeq + 1 }))
    get().goToNewChat(targetWorkspacePath ? { workspacePath: targetWorkspacePath } : undefined)
  },

  setWelcomeDraftWorkspace(workspacePath) {
    const key = normalizeWorkspaceDraftKey(workspacePath)
    const draft = get().welcomeDraftsByWorkspace[key] ?? null
    set({
      welcomeDraftWorkspacePath: workspacePath,
      welcomeDraft: draft ? cloneWelcomeDraft(draft) : null
    })
  },

  getWelcomeDraftForWorkspace(workspacePath) {
    const key = normalizeWorkspaceDraftKey(workspacePath)
    const draft = get().welcomeDraftsByWorkspace[key] ?? null
    return draft ? cloneWelcomeDraft(draft) : null
  },

  dismissPlanApproval(turnId) {
    if (!turnId) return
    set((state) => ({
      planApprovalDismissed: {
        ...state.planApprovalDismissed,
        [turnId]: true
      }
    }))
  },

  setShowThinkingContent(visible) {
    set({ showThinkingContent: visible })
  },

  setProjectsSectionCollapsed(collapsed) {
    set({ projectsSectionCollapsed: collapsed })
    void window.api?.settings
      ?.set({ projectsSectionCollapsed: collapsed })
      .catch((err: unknown) => console.error('settings:set projectsSectionCollapsed failed:', err))
  },

  setPinnedSectionCollapsed(collapsed) {
    set({ pinnedSectionCollapsed: collapsed })
    void window.api?.settings
      ?.set({ pinnedSectionCollapsed: collapsed })
      .catch((err: unknown) => console.error('settings:set pinnedSectionCollapsed failed:', err))
  },

  setChatsSectionCollapsed(collapsed) {
    set({ chatsSectionCollapsed: collapsed })
    void window.api?.settings
      ?.set({ chatsSectionCollapsed: collapsed })
      .catch((err: unknown) => console.error('settings:set chatsSectionCollapsed failed:', err))
  },

  setDiffMarkers(mode) {
    set({ diffMarkers: mode })
  },

  resetPlanApprovalDismissed() {
    set({ planApprovalDismissed: {} })
  },

  _pendingWelcomeTimer: null
}))

export {
  SIDEBAR_DEFAULT_WIDTH,
  SIDEBAR_MIN_WIDTH,
  DETAIL_DEFAULT_WIDTH,
  DETAIL_MIN_WIDTH,
  DETAIL_DEFAULT_MAIN_SURFACE_WIDTH,
  DETAIL_DEFAULT_WIDTH_RATIO,
  AGENT_BUILDER_CHAT_DEFAULT_WIDTH,
  AGENT_BUILDER_CHAT_MIN_WIDTH,
  AGENT_BUILDER_CHAT_DEFAULT_WIDTH_RATIO,
  EXPLORER_DEFAULT_WIDTH,
  EXPLORER_MIN_WIDTH,
  EXPLORER_MAX_WIDTH
}
