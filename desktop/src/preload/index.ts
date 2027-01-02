import type { TextContextMenuRequest } from '../shared/textContextMenu'
import type { LinkedChatStart, LinkedChatSummary } from '../shared/linkedChats'
import {
  LINKED_CHATS_CHANGED_CHANNEL,
  OWNED_CHANNEL_CHANGED_CHANNEL,
  OWNED_THREADS_CHANGED_CHANNEL,
  PROJECT_CONNECTED_CHANNEL,
  type BackgroundCheckInRequest,
  type BackgroundCheckInResult,
  type ConnectedProjectEvent,
  type OwnedChannelSnapshot,
  type OwnedThreadMemoryFile,
  type OwnedThreadMessage,
  type OwnedThreadRecord,
  type OwnedThreadRequest,
  type RunningThreadsSnapshot
} from '../shared/ownedThreads'
import { viewerPanelState } from './viewerPanelState'
import { serverRequestEvents } from './serverRequestEvents'
import { viewerBrowserLifecycle } from './viewerBrowserLifecycle'
import type { ForgeBranchPullResult, ForgePullSummary, ForgeRefResult, ForgeRefTarget, ForgeRepo } from '../shared/forgeReferences'
import { PULL_WATCHES_CHANGED_CHANNEL, type AutoFixView, type AutoFixViews, type PullRequestAutoFixSettings } from '../shared/pullRequestAutoFix'
import { REMOVED_THREAD_PULLS_CHANGED_CHANNEL, THREAD_PULL_CHECKOUTS_CHANGED_CHANNEL, type RemovedThreadPulls } from '../shared/threadPulls'
import type { LinkPreviewResult } from '../shared/linkPreviews'
import type { BrowserHostApi, BrowserHostEvent } from '../shared/viewer/browserHost'
import type { ReadSpreadsheetParams, ReadSpreadsheetResult } from '../shared/viewer/spreadsheet'
import type { ReadPresentationParams, ReadPresentationResult } from '../shared/viewer/presentation'
import type { PastedTextContext } from '../shared/composerContext'
import type { ChatsFolderInfo } from '../shared/chatFolders'
import type { BrowserContextLabels, BrowserDeviceState, BrowserDownloadRecord, BrowserFeedbackEvent, BrowserFindState, BrowserPageReference, BrowserPageSize, BrowserSelectRequest, BrowserVisitedPage, BrowserVisitLog } from '../shared/viewer/browserFeedback'
import { contextBridge, ipcRenderer, shell, webFrame, webUtils } from 'electron'
import { desktopPet } from './desktopPet'
import { desktopToolConfirmPreload } from './desktopToolConfirm'
import { creatorModePreload } from './creatorMode'
import { themes } from './themes'
import type { ClientRequestMethods } from '@dotcraft/sdk/contracts'
import { resolveThemeMode, type ThemeMode } from '../shared/theme'
import type { ComposerEffectsMode, ComposerTypingEffect } from '../shared/appearance'
import { readInitialWorkspaceStatusFromArgv } from '../shared/initialWorkspaceStatus'
import { INITIAL_CDP_DEBUGGING_ARG } from '../shared/initialCdpDebugging'
import type { ProcessReading } from '../shared/performanceReadout'
import { RENDER_FAILURE_CHANNEL, type RenderFailure } from '../shared/renderFailure'
import {
  RESTORE_LAST_SESSION_ARG,
  type LastSessionTarget,
  type StartScreenMode
} from '../shared/startupSessionRestore'
import { localeToHtmlLang, normalizeLocale, type AppLocale } from '../shared/locales'
import { deriveThemeProperties } from '../shared/themeDerive'
import {
  EMPTY_THEME_SEEDS,
  type ThemeSeedOverrides,
  type ThemeVariant
} from '../shared/themeSeed'
import type {
  RemoteStack,
  RemoteStackStatus,
  RemoteStackAction,
  OperationResult,
  DiscoveredStack
} from '../shared/dockerDeployments'
import type {
  RemoteFolderListing,
  RemoteProject,
  SshHostDiscovery,
  SshMachine,
  SshMachineAddEntry,
  SshMachineEditPatch,
  SshMachineStatus,
  SshMachinesPayload,
  SshMachineValidation
} from '../shared/sshMachines'
import { AppServerDeliveryConsumer } from './appServerDelivery'
import type { AppServerConnectionSource, AppServerDelivery, AppServerResponseOptions } from '../shared/appServerBoundary'
import type { AttachmentReadParams } from '../shared/attachments'
export type {
  AppServerErrorData,
  AppServerErrorFields,
  AppServerRequestError
} from '../shared/appServerError'
import type {
  CreatedSatelliteInvite,
  SatelliteEvent,
  SatelliteInvite,
  SatelliteJoinLink,
  SatelliteListResult,
  SatelliteThreadRoute,
  SharePcStatus
} from '../shared/satellites'
import type {
  MobileEvent,
  MobilePairing,
  MobileResult,
  MobileStatus,
  MobileStatusResult
} from '../shared/mobile'
import type { CodexRemoteApi, CodexRemoteEvent } from '../shared/codexRemote'
import type { LocalImportApi } from '../shared/localImport'
import type {
  AddFolderFailureCode,
  PairedComputer,
  PairedComputerEvent,
  PairedComputerProject,
  PairedComputerResult,
  PairingFailureCode
} from '../shared/pairedComputers'
import {
  SCREEN_VIEW_ACK_CHANNEL,
  SCREEN_VIEW_CLOSE_CHANNEL,
  SCREEN_VIEW_FRAME_CHANNEL,
  SCREEN_VIEW_OPEN_CHANNEL,
  SCREEN_VIEW_STATE_CHANNEL,
  SCREEN_VIEW_TUNE_CHANNEL,
  type ScreenViewAckRequest,
  type ScreenViewCloseRequest,
  type ScreenViewDockPosition,
  type ScreenViewFramePayload,
  type ScreenViewOpenRequest,
  type ScreenViewStatePayload,
  type ScreenViewTuneRequest
} from '../shared/screenView'
import {
  TITLE_BAR_OVERLAY_HEIGHT,
  TITLE_BAR_OVERLAY_RIGHT_RESERVE
} from '../shared/titleBarOverlay'
import type { ApplicationMenuSnapshot } from '../shared/applicationMenu'
import type { PetSettings } from '../shared/pet'
import type { SidebarThreadSortMode } from '../shared/sidebarThreadOrder'
import type { SidebarSection } from '../shared/sidebarSections'
import type { ProjectAppearance } from '../shared/projectAppearance'
import type { NewTabShortcuts } from '../shared/newTabShortcuts'
import { BROWSER_USE_OPEN_CHANNEL } from '../shared/viewer/types'
import type {
  BrowserUseApprovalResponseAction,
  BrowserUseApprovalRequestPayload,
  BrowserUseClosePayload,
  BrowserUseOpenPayload,
  BrowserEventPayload,
  BrowsingDataType,
  TerminalDataEventPayload,
  TerminalExitEventPayload,
  ClassifyResult,
  ReadTextResult,
  WriteTextParams,
  ListDirParams,
  ReadPdfParams,
  ReadTextParams,
  WatchTextParams,
  WriteTextResult,
  TextFileChangedPayload,
  ViewerProjectScope
} from '../shared/viewer/types'
export type {
  BrowserUseApprovalRequestPayload,
  BrowserUseApprovalResponseAction,
  BrowserUseApprovalResponsePayload,
  BrowserUseClosePayload,
  BrowserUseOpenPayload
} from '../shared/viewer/types'
import type {
  MarketInstallResult,
  MarketDotCraftInstallPreparation,
  MarketSkillDetail,
  SkillMarketBindDotCraftInstallRequest,
  SkillMarketCleanupDotCraftInstallRequest,
  SkillMarketDetailRequest,
  SkillMarketInstallRequest,
  SkillMarketPrepareDotCraftInstallRequest,
  SkillMarketSearchRequest,
  SkillMarketSearchResult
} from '../shared/skillMarket'
import type { AppUpdateState } from '../shared/appUpdate'
import { voice } from './voice'
import type { ConnectionSettingsDraft } from '../shared/remoteConnection'
import {
  THREAD_TASKS_CHANGED_CHANNEL,
  type NewTaskPromptMode,
  type ThreadOfferAnswer,
  type ThreadTaskActionResult,
  type ThreadTaskStartOptions,
  type ThreadTaskStartResult,
  type ThreadTasksSnapshot
} from '../shared/threadTasks'
import type {
  BinarySource,
  BrowserUseApprovalMode,
  ConnectionMode,
  FollowUpQueueMode,
  LinkPreferences,
  TaskCompletionNotificationMode
} from '../shared/desktopSettings'
export type {
  BinarySource,
  BrowserUseApprovalMode,
  ConnectionMode,
  TaskCompletionNotificationMode
} from '../shared/desktopSettings'
import type {
  ConnectionStatusPayload,
  ResolvedBinaryPayload,
  RetryConnectionRequest
} from '../shared/connectionStatus'
import type { VisibleReasoningEffort } from '../shared/reasoningVisibility'
export type {
  ConnectionErrorType,
  ConnectionStatus,
  ConnectionStatusPayload,
  ResolvedBinaryPayload,
  RetryConnectionRequest
} from '../shared/connectionStatus'
import type {
  WorkspaceSetupModelListRequest,
  WorkspaceSetupModelListResult,
  WorkspaceSetupRequest,
  WorkspaceSetupSignInResult,
  WorkspaceStatusPayload
} from '../shared/workspaceSetup'
import type { ModelServiceConnectRequest, ModelServiceResult } from '../shared/modelService'
export type * from '../shared/workspaceSetup'
import type { OpenNewWindowOptions, WorkspaceProjectsPayload, WorkspaceSwitchOptions } from '../shared/workspaceProjects'
import type { OpenInTargetRequest, OpenTargetInfo, OpenTargetPreferences } from '../shared/openTargets'
export type { OpenInTargetRequest, OpenTargetInfo, OpenTargetPreferences } from '../shared/openTargets'
import type {
  AddProjectActionRequest,
  AddProjectActionResult,
  ProjectActionRun,
  ProjectActionRunRequest,
  ProjectEnvironmentList,
  ProjectEnvironmentsResult,
  ProjectSetupRun,
  ProjectSetupRunRequest,
  ReadEnvironmentResult,
  WorktreeEnvironmentsResult,
  WriteEnvironmentRequest,
  WriteEnvironmentResult
} from '../shared/projectActions'
export type * from '../shared/projectActions'
import type { DevServerList, DevServerScope, DevServerSnapshot, DevServerStartResult } from '../shared/devServers'
export type * from '../shared/devServers'
import type { DesktopApp } from '../shared/desktopApps'
import type { BrowserFamily, BrowserMentionSettings, BrowserNativeHostRequest, BrowserOpenRequest, BrowserSetupRequest, BrowserSetupResult } from '../shared/chromeSetup'
export type * from '../shared/chromeSetup'
import type { GitHeadInspection } from '../shared/gitHead'
import type { GitApplyPatchOptions, GitApplyPatchResult } from '../shared/gitApply'
import type { VisualizationCaptureRect, VisualizationCaptureResult } from '../shared/visualization'
import type { OratorioApi, OratorioRequest, OratorioResponse, OratorioServiceContext, OratorioServiceEvent } from '../shared/oratorio'
import { TokenMulticastDispatcher } from './notificationDispatcher'
import {
  isKnownServerNotification,
  type KnownNotificationPayload,
  type RawNotificationPayload
} from '../shared/appServerBoundary'
import type { UserInputAutoResolutionState } from '../shared/userInputAutoResolution'
import type { FeatureGuidesSettings } from '../shared/featureGuides'

export type UnsubscribeFn = () => void

function readInitialTheme(): ThemeMode {
  const arg = process.argv.find((value) => value.startsWith('--dotcraft-initial-theme='))
  const raw = arg?.slice('--dotcraft-initial-theme='.length)
  return resolveThemeMode(raw)
}

function readAppliedTheme(): 'dark' | 'light' {
  const arg = process.argv.find((value) => value.startsWith('--dotcraft-applied-theme='))
  return arg?.slice('--dotcraft-applied-theme='.length) === 'dark' ? 'dark' : 'light'
}

function readInitialNativePrefersDark(): boolean | undefined {
  const arg = process.argv.find((value) => value.startsWith('--dotcraft-native-dark='))
  if (!arg) return undefined
  return arg.slice('--dotcraft-native-dark='.length) === 'true'
}

function readInitialLocale(): AppLocale {
  const arg = process.argv.find((value) => value.startsWith('--dotcraft-initial-locale='))
  const raw = arg?.slice('--dotcraft-initial-locale='.length)
  return normalizeLocale(raw)
}

interface InitialAppearance {
  accent: string | null
  themeSeeds: Record<ThemeVariant, ThemeSeedOverrides>
}

function readInitialAppearance(): InitialAppearance {
  const arg = process.argv.find((value) => value.startsWith('--dotcraft-appearance='))
  if (!arg) return { accent: null, themeSeeds: EMPTY_THEME_SEEDS }
  try {
    return JSON.parse(decodeURIComponent(arg.slice('--dotcraft-appearance='.length)))
  } catch {
    return { accent: null, themeSeeds: EMPTY_THEME_SEEDS }
  }
}

const initialTheme = readInitialTheme()
const initialAppliedTheme = readAppliedTheme()
const initialNativePrefersDark = readInitialNativePrefersDark()
const initialLocale = readInitialLocale()
const initialAppearance = readInitialAppearance()
const initialCdpDebuggingEnabled = process.argv.includes(INITIAL_CDP_DEBUGGING_ARG)
const initialRestoreLastSession = process.argv.includes(RESTORE_LAST_SESSION_ARG)
const initialWorkspaceStatus = readInitialWorkspaceStatusFromArgv(process.argv) as WorkspaceStatusPayload

function applyInitialDocumentState(): void {
  const root = document.documentElement
  if (!root) return
  root.setAttribute('data-theme', initialAppliedTheme)
  const seed = {
    accent: initialAppearance.accent ?? undefined,
    ...initialAppearance.themeSeeds[initialAppliedTheme]
  }
  for (const [name, value] of Object.entries(deriveThemeProperties(seed, initialAppliedTheme))) {
    if (value != null) root.style.setProperty(name, value)
  }
  root.lang = localeToHtmlLang(initialLocale)
}

if (typeof document !== 'undefined') {
  applyInitialDocumentState()
  if (!document.documentElement) {
    document.addEventListener('DOMContentLoaded', applyInitialDocumentState, { once: true })
  }
}

export interface OpenThreadPayload {
  threadId: string
  projectKey: string
  workspacePath: string
}

export interface OpenNewChatPayload {
  prompt?: string
}

export interface ComposerPreferencesChangedPayload {
  followUpQueueMode?: FollowUpQueueMode
  newTaskPrompt?: NewTaskPromptMode
  newChatApprovalPolicy?: 'prompt' | 'autoApprove'
  visibleReasoningEfforts?: VisibleReasoningEffort[]
  tokenHudVisible?: boolean
}

export interface PinnedThreadIdsChangedPayload {
  workspacePath: string
  threadIds: string[]
}

export interface WindowVisibilityState {
  minimized: boolean
  visible: boolean
  focused: boolean
}

const notificationDispatcher = new TokenMulticastDispatcher<KnownNotificationPayload>((error) => {
  console.error('appserver:notification subscriber failed:', error)
})
const rawNotificationDispatcher = new TokenMulticastDispatcher<RawNotificationPayload>((error) => {
  console.error('appserver:raw-notification subscriber failed:', error)
})
const appServerDelivery = new AppServerDeliveryConsumer(
  request => ipcRenderer.send('appserver:request', request),
  payload => {
    if (isKnownServerNotification(payload)) notificationDispatcher.dispatch(payload)
    rawNotificationDispatcher.dispatch(payload)
  }
)
ipcRenderer.on('appserver:delivery', (_event: Electron.IpcRendererEvent, delivery: AppServerDelivery) => {
  appServerDelivery.accept(delivery)
})

let userInputAutoResolutionToken = 0
let activeUserInputAutoResolutionCallback:
  ((states: UserInputAutoResolutionState[]) => void) | null = null
ipcRenderer.on(
  'appserver:user-input-auto-resolution-changed',
  (_event: Electron.IpcRendererEvent, states: UserInputAutoResolutionState[]) => {
    activeUserInputAutoResolutionCallback?.(states)
  }
)

let connectionStatusToken = 0
let activeConnectionStatusCallback: ((status: ConnectionStatusPayload) => void) | null = null
ipcRenderer.on(
  'appserver:connection-status',
  (_event: Electron.IpcRendererEvent, status: ConnectionStatusPayload) => {
    activeConnectionStatusCallback?.(status)
  }
)

let workspaceStatusToken = 0
let activeWorkspaceStatusCallback: ((status: WorkspaceStatusPayload) => void) | null = null
ipcRenderer.on(
  'workspace:status-changed',
  (_event: Electron.IpcRendererEvent, status: WorkspaceStatusPayload) => {
    activeWorkspaceStatusCallback?.(status)
  }
)

let workspaceProjectsToken = 0
let activeWorkspaceProjectsCallback: ((payload: WorkspaceProjectsPayload) => void) | null = null
ipcRenderer.on(
  'workspace:projects-changed',
  (_event: Electron.IpcRendererEvent, payload: WorkspaceProjectsPayload) => {
    activeWorkspaceProjectsCallback?.(payload)
  }
)

let openChromeSettingsToken = 0
let activeOpenChromeSettingsCallback: (() => void) | null = null
ipcRenderer.on('app:open-chrome-settings', () => {
  activeOpenChromeSettingsCallback?.()
})

let appUpdateStateToken = 0
let activeAppUpdateStateCallback: ((state: AppUpdateState) => void) | null = null
ipcRenderer.on('app:update-state-changed', (_event: Electron.IpcRendererEvent, state: AppUpdateState) => {
  activeAppUpdateStateCallback?.(state)
})

let openUpdateDialogToken = 0
let activeOpenUpdateDialogCallback: (() => void) | null = null
ipcRenderer.on('app:open-update-dialog', () => {
  activeOpenUpdateDialogCallback?.()
})

let openWhatsNewToken = 0
let activeOpenWhatsNewCallback: (() => void) | null = null
ipcRenderer.on('app:open-whats-new', () => {
  activeOpenWhatsNewCallback?.()
})

let openThreadToken = 0
let activeOpenThreadCallback: ((payload: OpenThreadPayload) => void) | null = null
let pendingOpenThread: OpenThreadPayload | null = null
ipcRenderer.on('app:open-thread', (_event: Electron.IpcRendererEvent, payload: OpenThreadPayload) => {
  if (activeOpenThreadCallback) activeOpenThreadCallback(payload)
  else pendingOpenThread = payload
})

let openNewChatToken = 0
let activeOpenNewChatCallback: ((payload: OpenNewChatPayload) => void) | null = null
let pendingOpenNewChat: OpenNewChatPayload | null = null
ipcRenderer.on('app:open-new-chat', (_event: Electron.IpcRendererEvent, payload: OpenNewChatPayload) => {
  if (activeOpenNewChatCallback) activeOpenNewChatCallback(payload)
  else pendingOpenNewChat = payload
})

let openPluginUrlToken = 0
let activeOpenPluginUrlCallback: ((url: string) => void) | null = null
let pendingOpenPluginUrl: string | null = null
ipcRenderer.on('app:open-plugin-url', (_event: Electron.IpcRendererEvent, url: string) => {
  if (activeOpenPluginUrlCallback) activeOpenPluginUrlCallback(url)
  else pendingOpenPluginUrl = url
})

let pinnedThreadIdsChangedToken = 0
let activePinnedThreadIdsChangedCallback: ((payload: PinnedThreadIdsChangedPayload) => void) | null = null
ipcRenderer.on(
  'settings:pinned-thread-ids-changed',
  (_event: Electron.IpcRendererEvent, payload: PinnedThreadIdsChangedPayload) => {
    activePinnedThreadIdsChangedCallback?.(payload)
  }
)

const composerPreferencesChangedDispatcher = new TokenMulticastDispatcher<ComposerPreferencesChangedPayload>()
ipcRenderer.on(
  'settings:composer-preferences-changed',
  (_event: Electron.IpcRendererEvent, payload: ComposerPreferencesChangedPayload) => {
    composerPreferencesChangedDispatcher.dispatch(payload)
  }
)

const maximizedChangeDispatcher = new TokenMulticastDispatcher<boolean>()
ipcRenderer.on('window:maximized-change', (_event: Electron.IpcRendererEvent, maximized: boolean) => {
  maximizedChangeDispatcher.dispatch(maximized)
})

const nativeThemeUpdatedDispatcher = new TokenMulticastDispatcher<boolean>()
ipcRenderer.on('window:native-theme-updated', (_event: Electron.IpcRendererEvent, prefersDark: boolean) => {
  nativeThemeUpdatedDispatcher.dispatch(prefersDark)
})

const visibilityChangedDispatcher = new TokenMulticastDispatcher<WindowVisibilityState>()
ipcRenderer.on('window:visibility-changed', (_event: Electron.IpcRendererEvent, state: WindowVisibilityState) => {
  visibilityChangedDispatcher.dispatch(state)
})

let oratorioSubscriptionCount = 0
let satellitesSubscriptionCount = 0
let mobileSubscriptionCount = 0
let codexRemoteSubscriptionCount = 0

const localImports: LocalImportApi = {
  detect: () => ipcRenderer.invoke('local-import:detect'),
  getState: () => ipcRenderer.invoke('local-import:state'),
  run: (params) => ipcRenderer.invoke('local-import:run', params),
  setSettings: (params) => ipcRenderer.invoke('local-import:settings', params)
}

const api = {
  desktopPet,
  themes,
  platform: process.platform as 'darwin' | 'win32' | 'linux',

  initialTheme,

  initialNativePrefersDark,

  initialAppearance,

  initialLocale,

  initialCdpDebuggingEnabled,

  initialRestoreLastSession,

  initialWorkspaceStatus,

  titleBarOverlayHeight: TITLE_BAR_OVERLAY_HEIGHT,

  titleBarOverlayRightReserve: TITLE_BAR_OVERLAY_RIGHT_RESERVE,

  menu: {
    getApplicationMenu(): Promise<ApplicationMenuSnapshot> {
      return ipcRenderer.invoke('menu:get-application-menu')
    },
    invokeItem(commandId: number): Promise<void> {
      return ipcRenderer.invoke('menu:invoke-item', commandId)
    }
  },

  imports: localImports,

  performance: {
    readProcesses(): Promise<ProcessReading> {
      return ipcRenderer.invoke('performance:read-processes')
    }
  },

  visualization: {
    copyImage(rect: VisualizationCaptureRect): Promise<VisualizationCaptureResult> {
      return ipcRenderer.invoke('visualization:copy-image', rect)
    }
  },

  oratorio: {
    getContext(): Promise<OratorioServiceContext> {
      return ipcRenderer.invoke('oratorio:get-context')
    },
    request<T = unknown>(request: OratorioRequest): Promise<OratorioResponse<T>> {
      return ipcRenderer.invoke('oratorio:request', request)
    },
    retry(): Promise<OratorioServiceContext> {
      return ipcRenderer.invoke('oratorio:retry')
    },
    focusRun(runId: string | null): Promise<void> {
      return ipcRenderer.invoke('oratorio:focus-run', runId)
    },
    onEvent(callback: (event: OratorioServiceEvent) => void): () => void {
      const wrapped = (_event: Electron.IpcRendererEvent, payload: OratorioServiceEvent): void => callback(payload)
      oratorioSubscriptionCount += 1
      if (oratorioSubscriptionCount === 1) ipcRenderer.send('oratorio:subscribe')
      ipcRenderer.on('oratorio:event', wrapped)
      return () => {
        ipcRenderer.removeListener('oratorio:event', wrapped)
        oratorioSubscriptionCount = Math.max(0, oratorioSubscriptionCount - 1)
        if (oratorioSubscriptionCount === 0) ipcRenderer.send('oratorio:unsubscribe')
      }
    }
  } satisfies OratorioApi,

  appServer: {
    /** Rejects with an `AppServerRejection` carrying the JSON-RPC `code` and `data`. */
    sendRequest<M extends keyof ClientRequestMethods>(
      method: M,
      params: ClientRequestMethods[M]['params'],
      timeoutMs?: number | null,
      options?: AppServerResponseOptions<ClientRequestMethods[M]['result']>
    ): Promise<ClientRequestMethods[M]['result']> {
      return appServerDelivery.request(method, params, timeoutMs, options)
    },

    getUsageConnection(): Promise<import('../shared/usageStatistics').UsageStatisticsConnection> {
      return ipcRenderer.invoke('appserver:get-usage-connection')
    },

    getConnectionKey(): Promise<string | null> {
      return ipcRenderer.invoke('appserver:get-connection-key')
    },

    sendConnectionRequest<M extends keyof ClientRequestMethods>(
      key: string,
      method: M,
      params: ClientRequestMethods[M]['params'],
      timeoutMs?: number | null,
      options?: AppServerResponseOptions<ClientRequestMethods[M]['result']>
    ): Promise<ClientRequestMethods[M]['result']> {
      return appServerDelivery.request(method, params, timeoutMs, options, key)
    },

    sendRequestRaw(method: string, params?: unknown, timeoutMs?: number | null, options?: AppServerResponseOptions): Promise<unknown> {
      return appServerDelivery.request(method, params, timeoutMs, options)
    },

    listModels(providerId?: string | null, refresh = false): Promise<unknown> {
      return refresh ? ipcRenderer.invoke('appserver:model-list', providerId, true) : ipcRenderer.invoke('appserver:model-list', providerId)
    },

    getConnectionStatus(): Promise<ConnectionStatusPayload> {
      return ipcRenderer.invoke('appserver:get-connection-status')
    },

    hasDesktopThreadTools(threadId: string): Promise<boolean> {
      return ipcRenderer.invoke('appserver:has-desktop-thread-tools', threadId)
    },

    getResolvedBinary(request?: {
      binarySource?: BinarySource
      binaryPath?: string
    }): Promise<ResolvedBinaryPayload> {
      return ipcRenderer.invoke('appserver:resolved-binary', request)
    },

    pickBinary(): Promise<string | null> {
      return ipcRenderer.invoke('appserver:pick-binary')
    },

    restartManaged(): Promise<void> {
      return ipcRenderer.invoke('appserver:restart-managed')
    },

    retryConnection(request?: RetryConnectionRequest): Promise<void> {
      return ipcRenderer.invoke('appserver:retry-connection', request)
    },

    applyConnectionSettings(draft: ConnectionSettingsDraft): Promise<void> {
      return ipcRenderer.invoke('appserver:apply-connection-settings', draft)
    },

    onNotification(callback: (payload: KnownNotificationPayload) => void): UnsubscribeFn {
      return notificationDispatcher.subscribe(callback)
    },

    onNotificationRaw(callback: (payload: RawNotificationPayload) => void): UnsubscribeFn {
      return rawNotificationDispatcher.subscribe(callback)
    },

    onConnectionStatus(callback: (status: ConnectionStatusPayload) => void): UnsubscribeFn {
      const token = ++connectionStatusToken
      activeConnectionStatusCallback = callback
      return () => {
        if (connectionStatusToken === token) activeConnectionStatusCallback = null
      }
    },

    ...serverRequestEvents,

    sendServerResponse(bridgeId: string, result: unknown): Promise<void> {
      return ipcRenderer.invoke('appserver:server-response', bridgeId, result)
    },

    cancelServerRequest(bridgeId: string): Promise<void> {
      return ipcRenderer.invoke('appserver:cancel-server-request', bridgeId)
    },

    getUserInputAutoResolutionSnapshot(): Promise<UserInputAutoResolutionState[]> {
      return ipcRenderer.invoke('appserver:user-input-auto-resolution-snapshot')
    },

    onUserInputAutoResolutionChanged(
      callback: (states: UserInputAutoResolutionState[]) => void
    ): UnsubscribeFn {
      const token = ++userInputAutoResolutionToken
      activeUserInputAutoResolutionCallback = callback
      return () => {
        if (userInputAutoResolutionToken === token) activeUserInputAutoResolutionCallback = null
      }
    },

    setUserInputConversationPresented(threadId: string | null): Promise<void> {
      return ipcRenderer.invoke('appserver:user-input-conversation-presented', threadId)
    },

    recordUserInputConversationActivity(threadId: string): Promise<void> {
      return ipcRenderer.invoke('appserver:user-input-conversation-activity', threadId)
    },

    snoozeUserInputAutoResolution(threadId: string, requestId: string): Promise<void> {
      return ipcRenderer.invoke(
        'appserver:user-input-auto-resolution-snooze',
        threadId,
        requestId
      )
    }
  },

  skillMarket: {
    search(request: SkillMarketSearchRequest): Promise<SkillMarketSearchResult> {
      return ipcRenderer.invoke('skill-market:search', request)
    },
    detail(request: SkillMarketDetailRequest): Promise<MarketSkillDetail> {
      return ipcRenderer.invoke('skill-market:detail', request)
    },
    install(request: SkillMarketInstallRequest): Promise<MarketInstallResult> {
      return ipcRenderer.invoke('skill-market:install', request)
    },
    prepareDotCraftInstall(
      request: SkillMarketPrepareDotCraftInstallRequest
    ): Promise<MarketDotCraftInstallPreparation> {
      return ipcRenderer.invoke('skill-market:prepare-dotcraft-install', request)
    },
    bindDotCraftInstall(request: SkillMarketBindDotCraftInstallRequest): Promise<void> {
      return ipcRenderer.invoke('skill-market:bind-dotcraft-install', request)
    },
    cleanupDotCraftInstall(request: SkillMarketCleanupDotCraftInstallRequest): Promise<void> {
      return ipcRenderer.invoke('skill-market:cleanup-dotcraft-install', request)
    }
  },

  window: {
    setTitle(title: string): void {
      ipcRenderer.invoke('window:set-title', title)
    },

    /** No-op on macOS, which has no title bar overlay. */
    setTitleBarOverlayTheme(theme: 'dark' | 'light'): Promise<void> {
      return ipcRenderer.invoke('window:set-title-bar-overlay-theme', theme)
    },

    /**
     * Applied immediately via webFrame (1 = 100%); persisting the preference is a
     * separate call, and the main process re-applies it on load.
     */
    setZoomFactor(factor: number): void {
      webFrame.setZoomFactor(factor)
    },

    minimize(): Promise<void> {
      return ipcRenderer.invoke('window:minimize')
    },

    toggleMaximize(): Promise<boolean> {
      return ipcRenderer.invoke('window:toggle-maximize')
    },

    close(): Promise<void> {
      return ipcRenderer.invoke('window:close')
    },

    isMaximized(): Promise<boolean> {
      return ipcRenderer.invoke('window:is-maximized')
    },

    getVisibilityState(): Promise<WindowVisibilityState> {
      return ipcRenderer.invoke('window:get-visibility-state')
    },

    reportRenderFailure(failure: RenderFailure): void {
      ipcRenderer.send(RENDER_FAILURE_CHANNEL, failure)
    },

    rendererReadyForShow(): void {
      ipcRenderer.send('window:renderer-ready-for-show')
    },

    onMaximizedChange(callback: (maximized: boolean) => void): () => void {
      return maximizedChangeDispatcher.subscribe(callback)
    },

    onNativeThemeUpdated(callback: (prefersDark: boolean) => void): () => void {
      return nativeThemeUpdatedDispatcher.subscribe(callback)
    },

    onVisibilityChanged(callback: (state: WindowVisibilityState) => void): () => void {
      return visibilityChangedDispatcher.subscribe(callback)
    },

    getWorkspacePath(): Promise<string> {
      return ipcRenderer.invoke('window:get-workspace-path')
    },

    onOpenChromeSettings(callback: () => void): () => void {
      const token = ++openChromeSettingsToken
      activeOpenChromeSettingsCallback = callback
      return () => {
        if (openChromeSettingsToken === token) {
          activeOpenChromeSettingsCallback = null
        }
      }
    },

    onOpenThread(callback: (payload: OpenThreadPayload) => void): () => void {
      const token = ++openThreadToken
      activeOpenThreadCallback = callback
      const pending = pendingOpenThread
      pendingOpenThread = null
      if (pending) callback(pending)
      return () => {
        if (openThreadToken === token) {
          activeOpenThreadCallback = null
        }
      }
    },

    onOpenNewChat(callback: (payload: OpenNewChatPayload) => void): () => void {
      const token = ++openNewChatToken
      activeOpenNewChatCallback = callback
      const pending = pendingOpenNewChat
      pendingOpenNewChat = null
      if (pending) callback(pending)
      return () => {
        if (openNewChatToken === token) {
          activeOpenNewChatCallback = null
        }
      }
    },

    onOpenPluginUrl(callback: (url: string) => void): () => void {
      const token = ++openPluginUrlToken
      activeOpenPluginUrlCallback = callback
      const pending = pendingOpenPluginUrl
      pendingOpenPluginUrl = null
      if (pending) callback(pending)
      return () => {
        if (openPluginUrlToken === token) {
          activeOpenPluginUrlCallback = null
        }
      }
    },

    onOpenWhatsNew(callback: () => void): () => void {
      const token = ++openWhatsNewToken
      activeOpenWhatsNewCallback = callback
      return () => {
        if (openWhatsNewToken === token) {
          activeOpenWhatsNewCallback = null
        }
      }
    }
  },

  shell: {
    showTextMenu(request: TextContextMenuRequest): Promise<void> {
      return ipcRenderer.invoke('shell:show-text-menu', request)
    },

    openPath(path: string): Promise<string> {
      return shell.openPath(path)
    },

    /** The URL scheme is validated in the main process, not here. */
    openExternal(url: string): Promise<void> {
      return ipcRenderer.invoke('shell:open-external', url)
    },

    openDesktopLink(url: string): Promise<void> {
      return ipcRenderer.invoke('shell:open-desktop-link', url)
    },

    getProtocolHandlerName(protocol: string): Promise<string> {
      return ipcRenderer.invoke('shell:get-protocol-handler-name', protocol)
    },

    listOpenTargets(): Promise<OpenTargetInfo[]> {
      return ipcRenderer.invoke('open-targets:list')
    },

    openInTarget(request: OpenInTargetRequest): Promise<void> {
      return ipcRenderer.invoke('open-targets:open', request)
    },

    revealLocalPath(path: string): Promise<void> {
      return ipcRenderer.invoke('shell:reveal-local-path', path)
    },

    showItemInFolder(path: string): Promise<void> {
      return ipcRenderer.invoke('shell:show-item-in-folder', path)
    },

    saveFileAs(request: { data: Uint8Array; suggestedName: string }): Promise<{ saved: boolean }> {
      return ipcRenderer.invoke('shell:save-file-as', request)
    }
  },

  profile: {
    getGithubIdentity(
      username: string
    ): Promise<{ login: string; name: string | null; avatarDataUrl: string | null } | null> {
      return ipcRenderer.invoke('profile:get-github-identity', username)
    }
  },

  chrome: {
    checkSetup(params?: BrowserSetupRequest): Promise<BrowserSetupResult> {
      return ipcRenderer.invoke('chrome:check-setup', params)
    },

    defaultBrowser(): Promise<BrowserFamily | null> {
      return ipcRenderer.invoke('chrome:default-browser')
    },

    installNativeHost(params: BrowserNativeHostRequest): Promise<unknown> {
      return ipcRenderer.invoke('chrome:install-native-host', params)
    },

    openBrowser(params: BrowserOpenRequest): Promise<unknown> {
      return ipcRenderer.invoke('chrome:open', params)
    }
  },

  computerUse: {
    getAppIcon(appId: string): Promise<string | null> {
      return ipcRenderer.invoke('computerUse:app-icon', appId)
    },

    listApps(): Promise<DesktopApp[]> {
      return ipcRenderer.invoke('computerUse:list-apps')
    }
  },

  file: {
    writeFile(absPath: string, content: string): Promise<void> {
      return ipcRenderer.invoke('file:write', absPath, content)
    },

    /** Returns an empty string when the file does not exist. */
    readFile(absPath: string): Promise<string> {
      return ipcRenderer.invoke('file:read', absPath)
    },

    exists(absPath: string): Promise<boolean> {
      return ipcRenderer.invoke('file:exists', absPath)
    }
  },

  git: {
    commit(workspacePath: string, files: string[], message: string): Promise<string> {
      return ipcRenderer.invoke('git:commit', workspacePath, files, message)
    },
    applyPatch(workspacePath: string, patchText: string, options: GitApplyPatchOptions): Promise<GitApplyPatchResult> {
      return ipcRenderer.invoke('git:applyPatch', workspacePath, patchText, options)
    },
    /** Falls back to the detached short SHA, or null when unavailable. */
    getBranch(workspacePath: string): Promise<string | null> {
      return ipcRenderer.invoke('git:branch', workspacePath)
    },
    inspectHead(workspacePath: string): Promise<GitHeadInspection> {
      return ipcRenderer.invoke('git:inspectHead', workspacePath)
    },
    listBranches(workspacePath: string): Promise<{
      current: string | null
      detachedHead: string | null
      branches: Array<{ name: string; current: boolean }>
    }> {
      return ipcRenderer.invoke('git:listBranches', workspacePath)
    },
    checkoutBranch(workspacePath: string, branchName: string): Promise<void> {
      return ipcRenderer.invoke('git:checkoutBranch', workspacePath, branchName)
    },
    createAndCheckoutBranch(workspacePath: string, branchName: string): Promise<void> {
      return ipcRenderer.invoke('git:createAndCheckoutBranch', workspacePath, branchName)
    }
  },

  forge: {
    getThreadPulls(threadId: string, connectionKey: string): Promise<ForgePullSummary[]> {
      return ipcRenderer.invoke('forge:getThreadPulls', threadId, connectionKey)
    },
    getRemovedThreadPulls(): Promise<RemovedThreadPulls> {
      return ipcRenderer.invoke('forge:removed-thread-pulls')
    },
    setThreadPullRemoved(params: { threadId: string; pull: ForgeRefTarget; removed: boolean }): Promise<void> {
      return ipcRenderer.invoke('forge:set-thread-pull-removed', params)
    },
    onThreadPullCheckoutsChanged(listener: (threadId: string) => void): UnsubscribeFn {
      const wrapped = (_event: Electron.IpcRendererEvent, threadId: string): void => listener(threadId)
      ipcRenderer.on(THREAD_PULL_CHECKOUTS_CHANGED_CHANNEL, wrapped)
      return () => ipcRenderer.removeListener(THREAD_PULL_CHECKOUTS_CHANGED_CHANNEL, wrapped)
    },
    onRemovedThreadPullsChanged(listener: (removed: RemovedThreadPulls) => void): UnsubscribeFn {
      const wrapped = (_event: Electron.IpcRendererEvent, removed: RemovedThreadPulls): void => listener(removed)
      ipcRenderer.on(REMOVED_THREAD_PULLS_CHANGED_CHANNEL, wrapped)
      return () => ipcRenderer.removeListener(REMOVED_THREAD_PULLS_CHANGED_CHANNEL, wrapped)
    },
    getReferenceSummary(target: ForgeRefTarget): Promise<ForgeRefResult> {
      return ipcRenderer.invoke('forge:getReferenceSummary', target)
    },
    getBranchPullRequest(workspacePath: string, branch: string): Promise<ForgeBranchPullResult> {
      return ipcRenderer.invoke('forge:getBranchPullRequest', workspacePath, branch)
    },
    getOriginBranchPullRequest(originUrl: string, branch: string): Promise<ForgeBranchPullResult> {
      return ipcRenderer.invoke('forge:getOriginBranchPullRequest', originUrl, branch)
    },
    getWorkspaceRepo(workspacePath: string): Promise<ForgeRepo | null> {
      return ipcRenderer.invoke('forge:getWorkspaceRepo', workspacePath)
    },
    getAuthorAvatar(host: string, url: string): Promise<string | null> {
      return ipcRenderer.invoke('forge:getAuthorAvatar', host, url)
    }
  },

  linkPreview: {
    get(url: string): Promise<LinkPreviewResult> {
      return ipcRenderer.invoke('linkPreview:get', url)
    }
  },

  desktopPlugins: {
    context(catalog?: import('../shared/desktopPluginSource').DesktopPluginCatalog): Promise<import('../shared/desktopPluginSource').DesktopPluginSource> {
      return ipcRenderer.invoke('desktop-plugin:context', catalog)
    },
    setTrusted(params: { sourceKey: string; trusted: boolean }): Promise<import('../shared/desktopPluginSource').DesktopPluginSource> {
      return ipcRenderer.invoke('desktop-plugin:set-trusted', params)
    },
    registerModule(params: {
      pluginId: string
      version: string
      revision: string
      rootPath: string
      sourceKey?: string
    }): Promise<{ entryUrl: string; styleUrls: string[] }> {
      return ipcRenderer.invoke('desktop-plugin:register-module', params)
    },
    removeModule(params: { pluginId: string; revision: string; sourceKey?: string }): Promise<{ ok: boolean }> {
      return ipcRenderer.invoke('desktop-plugin:remove-module', params)
    },
    fetch(request: import('@dotcraft/plugin').DesktopPluginHttpRequest): Promise<import('@dotcraft/plugin').DesktopPluginHttpResponse> {
      return ipcRenderer.invoke('desktop-plugin:fetch', request)
    }
  },

  modelService: {
    get(): Promise<ModelServiceResult> {
      return ipcRenderer.invoke('model-service:get')
    },
    connect(request: ModelServiceConnectRequest): Promise<ModelServiceResult> {
      return ipcRenderer.invoke('model-service:connect', request)
    },
    disconnect(id: string): Promise<ModelServiceResult> {
      return ipcRenderer.invoke('model-service:disconnect', id)
    }
  },

  workspace: {
    /** `title` must already be localized; the picker does not translate it. */
    pickFolder(options?: { title?: string }): Promise<string | null> {
      return ipcRenderer.invoke('workspace:pick-folder', options)
    },

    getChatsFolder(): Promise<ChatsFolderInfo> {
      return ipcRenderer.invoke('workspace:get-chats-folder')
    },

    createChatFolder(params: { firstMessage: string }): Promise<{ path: string }> {
      return ipcRenderer.invoke('workspace:create-chat-folder', params)
    },

    /** Creates the folder under the user's Documents directory and git-inits it. */
    createLocalProject(params: { name: string }): Promise<{ path: string; gitInitialized: boolean }> {
      return ipcRenderer.invoke('workspace:create-local-project', params)
    },

    saveLocalProject(params: {
      projectPath?: string
      primaryFolder: string
      secondaryFolders: string[]
      name?: string
    }): Promise<{ path: string }> {
      return ipcRenderer.invoke('workspace:save-local-project', params)
    },

    ...desktopToolConfirmPreload,
    ...creatorModePreload,

    getPathForFile(file: File): string {
      return webUtils.getPathForFile(file)
    },

    switch(newPath: string, connectionKey?: string, options?: WorkspaceSwitchOptions): Promise<void | false> {
      return ipcRenderer.invoke('workspace:switch', newPath, connectionKey, options)
    },

    clearSelection(): Promise<void> {
      return ipcRenderer.invoke('workspace:clear-selection')
    },

    getProjects(): Promise<WorkspaceProjectsPayload> {
      return ipcRenderer.invoke('workspace:get-projects')
    },

    removeProject(path: string): Promise<void> {
      return ipcRenderer.invoke('workspace:remove-project', path)
    },

    disconnectRemote(projectId?: string): Promise<void> {
      return ipcRenderer.invoke('workspace:disconnect-remote', projectId)
    },

    registerExternalProject(registration: {
      pluginId: string
      id: string
      name: string
      endpoint: string
      token?: string
      displayPath?: string
      identityWorkspacePath?: string
    }): Promise<{ projectId: string }> {
      return ipcRenderer.invoke('workspace:register-external-project', registration)
    },

    unregisterExternalProject(pluginId: string, id: string): Promise<void> {
      return ipcRenderer.invoke('workspace:unregister-external-project', { pluginId, id })
    },

    openExternalProject(projectId: string): Promise<void> {
      return ipcRenderer.invoke('workspace:open-external-project', projectId)
    },

    restart(path: string): Promise<void> {
      return ipcRenderer.invoke('workspace:restart', path)
    },

    stop(path: string): Promise<void> {
      return ipcRenderer.invoke('workspace:stop', path)
    },

    startProject(path: string): Promise<void> {
      return ipcRenderer.invoke('workspace:start-project', path)
    },

    archiveThread(workspacePath: string, threadId: string, connectionKey?: string): Promise<void> {
      return ipcRenderer.invoke('workspace:archive-thread', { workspacePath, threadId, connectionKey })
    },

    onProjectsChange(callback: (payload: WorkspaceProjectsPayload) => void): UnsubscribeFn {
      const token = ++workspaceProjectsToken
      activeWorkspaceProjectsCallback = callback
      return () => {
        if (workspaceProjectsToken === token) activeWorkspaceProjectsCallback = null
      }
    },

    getStatus(): Promise<WorkspaceStatusPayload> {
      return ipcRenderer.invoke('workspace:get-status')
    },

    onStatusChange(callback: (status: WorkspaceStatusPayload) => void): UnsubscribeFn {
      const token = ++workspaceStatusToken
      activeWorkspaceStatusCallback = callback
      return () => {
        if (workspaceStatusToken === token) activeWorkspaceStatusCallback = null
      }
    },

    listSetupModels(request: WorkspaceSetupModelListRequest): Promise<WorkspaceSetupModelListResult> {
      return ipcRenderer.invoke('workspace:list-setup-models', request)
    },
    loginSetupProvider(request: WorkspaceSetupModelListRequest): Promise<WorkspaceSetupSignInResult> {
      return ipcRenderer.invoke('workspace:login-setup-provider', request)
    },

    runSetup(request: WorkspaceSetupRequest): Promise<void> {
      return ipcRenderer.invoke('workspace:run-setup', request)
    },

    openNewWindow(options?: OpenNewWindowOptions): Promise<void> {
      return ipcRenderer.invoke('workspace:open-new-window', options)
    },

    /** Locked reports another running DotCraft process, but is a hint rather than a gate. */
    checkLock(wsPath: string): Promise<{ locked: boolean; pid?: number }> {
      return ipcRenderer.invoke('workspace:check-lock', wsPath)
    },

    createPastedText(params: { text: string; workspacePath?: string }): Promise<PastedTextContext> {
      return ipcRenderer.invoke('workspace:create-pasted-text', params)
    },
    readPastedText(params: { path: string }): Promise<{ text: string }> {
      return ipcRenderer.invoke('workspace:read-pasted-text', params)
    },
    restorePastedText(params: { path: string }): Promise<{ text: string }> {
      return ipcRenderer.invoke('workspace:restore-pasted-text', params)
    },
    attachments: {
      statLocalFile(params: { path: string }): Promise<{ sizeBytes: number }> {
        return ipcRenderer.invoke('workspace:attachments:stat-local', params)
      },
      readLocalFile(params: { path: string }): Promise<{ dataBase64: string }> {
        return ipcRenderer.invoke('workspace:attachments:read-local', params)
      }
    },
    saveImageToTemp(params: { dataUrl: string; fileName?: string; source?: AppServerConnectionSource }): Promise<{ path: string }> {
      return ipcRenderer.invoke('workspace:save-image-to-temp', params)
    },

    readImageAsDataUrl(params: AttachmentReadParams): Promise<{ dataUrl: string }> {
      return ipcRenderer.invoke('workspace:read-image-as-data-url', params)
    },

    searchFiles(params: {
      query: string
      workspacePath: string
      limit?: number
    }): Promise<{
      files: Array<{
        name: string
        relativePath: string
        dir: string
        kind?: 'file' | 'dir'
        positions?: number[]
      }>
      indexStatus?: 'empty' | 'building' | 'ready'
      indexedCount?: number
      stale?: boolean
    }> {
      return ipcRenderer.invoke('workspace:search-files', params)
    },

    viewer: {
      panelState: viewerPanelState,
      listFiles(params: {
        workspacePath: string
        query: string
        limit: number
      }): Promise<{
        files: Array<{ name: string; relativePath: string; dir: string }>
        indexStatus?: 'empty' | 'building' | 'ready'
        indexedCount?: number
        stale?: boolean
      }> {
        return ipcRenderer.invoke('workspace:viewer:list-files', params)
      },

      listDir(params: ListDirParams): Promise<{
        dirPath: string
        entries: Array<{
          name: string
          relativePath: string
          absolutePath: string
          isDir: boolean
        }>
      }> {
        return ipcRenderer.invoke('workspace:viewer:list-dir', params)
      },

      classify(params: {
        absolutePath: string
      }): Promise<ClassifyResult> {
        return ipcRenderer.invoke('workspace:viewer:classify', params)
      },

      /** Reads a text file with an optional size limit (default 20 MiB). */
      readText(params: ReadTextParams): Promise<ReadTextResult> {
        return ipcRenderer.invoke('workspace:viewer:read-text', params)
      },

      readSpreadsheet(params: ReadSpreadsheetParams): Promise<ReadSpreadsheetResult> {
        return ipcRenderer.invoke('workspace:viewer:read-spreadsheet', params)
      },

      readPresentation(params: ReadPresentationParams): Promise<ReadPresentationResult> {
        return ipcRenderer.invoke('workspace:viewer:read-presentation', params)
      },

      readPdf(params: ReadPdfParams): Promise<Uint8Array<ArrayBuffer>> {
        return ipcRenderer.invoke('workspace:viewer:read-pdf', params)
      },

      writeText(params: WriteTextParams): Promise<WriteTextResult> {
        return ipcRenderer.invoke('workspace:viewer:write-text', params)
      },

      async watchText(
        params: WatchTextParams,
        callback: (payload: TextFileChangedPayload) => void
      ): Promise<() => void> {
        const { subscriptionId } = await ipcRenderer.invoke('workspace:viewer:watch-text', params)
        const listener = (
          _event: Electron.IpcRendererEvent,
          payload: TextFileChangedPayload & { subscriptionId: string }
        ): void => {
          if (payload.subscriptionId === subscriptionId) callback(payload)
        }
        ipcRenderer.on('workspace:viewer:text-changed', listener)
        return () => {
          ipcRenderer.removeListener('workspace:viewer:text-changed', listener)
          void ipcRenderer.invoke('workspace:viewer:unwatch-text', { subscriptionId })
        }
      },

      authorizeFile(params: { absolutePath: string; workspacePath: string; preview?: boolean }): Promise<{ absolutePath: string }> {
        return ipcRenderer.invoke('workspace:viewer:authorize-file', params)
      },

      toViewerUrl(params: { absolutePath: string; scope?: ViewerProjectScope }): Promise<{ url: string }> {
        return ipcRenderer.invoke('workspace:viewer:to-viewer-url', params)
      },

      saveCopyAs(params: { absolutePath: string }): Promise<{ saved: boolean }> {
        return ipcRenderer.invoke('workspace:viewer:save-copy-as', params)
      },

        browser: {
        host: {
          list: () => ipcRenderer.invoke('viewer:browser:host-list'),
          cursorArrived: (params) => ipcRenderer.invoke('viewer:browser:host-cursor-arrived', params),
          onEvent(callback) {
            const listener = (_event: Electron.IpcRendererEvent, payload: BrowserHostEvent) => callback(payload)
            ipcRenderer.on('viewer:browser:host-event', listener)
            return () => ipcRenderer.removeListener('viewer:browser:host-event', listener)
          }
        } satisfies BrowserHostApi,
        enableFeedback(params: { tabId: string; labels: BrowserContextLabels }): Promise<{ find: BrowserFindState; zoomPercent: number; device: BrowserDeviceState }> {
          return ipcRenderer.invoke('viewer:browser:feedback-enable', params)
        },
        inspect(params: { tabId: string }): Promise<void> { return ipcRenderer.invoke('viewer:browser:inspect', params) },
        copyScreenshot(params: { tabId: string }): Promise<void> { return ipcRenderer.invoke('viewer:browser:screenshot', params) },
        print(params: { tabId: string }): Promise<void> { return ipcRenderer.invoke('viewer:browser:print', params) },
        setDeviceSize(params: { tabId: string; size: BrowserPageSize | null }): Promise<void> { return ipcRenderer.invoke('viewer:browser:device', params) },
        history(): Promise<BrowserVisitLog> { return ipcRenderer.invoke('viewer:browser:history') },
        suggestHistory(params: { query: string; limit: number }): Promise<BrowserVisitedPage[]> { return ipcRenderer.invoke('viewer:browser:history-suggest', params) },
        removeHistory(params?: { id: string } | { url: string }): Promise<void> { return ipcRenderer.invoke('viewer:browser:history-remove', params) },
        downloads(): Promise<BrowserDownloadRecord[]> { return ipcRenderer.invoke('viewer:browser:downloads') },
        removeDownload(params: { id?: string }): Promise<void> { return ipcRenderer.invoke('viewer:browser:download-remove', params) },
        downloadLocation(): Promise<string> { return ipcRenderer.invoke('viewer:browser:download-location') },
        changeDownloadLocation(): Promise<string> { return ipcRenderer.invoke('viewer:browser:download-location-change') },
        cancelDownload(params: { id: string }): Promise<void> { return ipcRenderer.invoke('viewer:browser:download-cancel', params) },
        openDownload(params: { id: string }): Promise<void> { return ipcRenderer.invoke('viewer:browser:download-open', params) },
        find(params: { tabId: string; query: string; direction?: 'next' | 'previous' }): Promise<BrowserFindState> {
          return ipcRenderer.invoke('viewer:browser:find', params)
        },
        closeFind(params: { tabId: string; restoreFocus?: boolean }): Promise<void> { return ipcRenderer.invoke('viewer:browser:find-close', params) },
        zoom(params: { tabId: string; action: 'in' | 'out' | 'reset' }): Promise<number> { return ipcRenderer.invoke('viewer:browser:zoom', params) },
        select(params: BrowserSelectRequest): Promise<BrowserPageReference | null> {
          return ipcRenderer.invoke('viewer:browser:select', params)
        },
        cancelSelection(params: { tabId: string }): Promise<void> { return ipcRenderer.invoke('viewer:browser:selection-cancel', params) },
        onFeedback(listener: (event: BrowserFeedbackEvent) => void): UnsubscribeFn {
          const wrapped = (_event: Electron.IpcRendererEvent, payload: BrowserFeedbackEvent) => listener(payload)
          ipcRenderer.on('viewer:browser:feedback', wrapped)
          return () => ipcRenderer.removeListener('viewer:browser:feedback', wrapped)
        },
        ...viewerBrowserLifecycle,
        destroy(params: { tabId: string }): Promise<void> {
          return ipcRenderer.invoke('viewer:browser:destroy', params)
        },
        rebindThread(params: { fromThreadId: string; toThreadId: string }): Promise<void> {
          return ipcRenderer.invoke('viewer:browser:rebind-thread', params)
        },
        navigate(params: { tabId: string; url: string }): Promise<void> {
          return ipcRenderer.invoke('viewer:browser:navigate', params)
        },
        back(params: { tabId: string }): Promise<void> {
          return ipcRenderer.invoke('viewer:browser:back', params)
        },
        forward(params: { tabId: string }): Promise<void> {
          return ipcRenderer.invoke('viewer:browser:forward', params)
        },
        reload(params: { tabId: string }): Promise<void> {
          return ipcRenderer.invoke('viewer:browser:reload', params)
        },
        setAudioMuted(params: { tabId: string; muted: boolean }): Promise<void> {
          return ipcRenderer.invoke('viewer:browser:set-audio-muted', params)
        },
        stop(params: { tabId: string }): Promise<void> {
          return ipcRenderer.invoke('viewer:browser:stop', params)
        },
        setBounds(params: {
          tabId: string
          x: number
          y: number
          width: number
          height: number
        }): Promise<void> {
          return ipcRenderer.invoke('viewer:browser:set-bounds', params)
        },
        setVisible(params: { tabId: string; visible: boolean }): Promise<void> {
          return ipcRenderer.invoke('viewer:browser:set-visible', params)
        },
        setActive(params: { tabId: string }): Promise<void> {
          return ipcRenderer.invoke('viewer:browser:set-active', params)
        },
        openExternal(params: { tabId: string }): Promise<void> {
          return ipcRenderer.invoke('viewer:browser:open-external', params)
        },
        capture(params: { tabId: string }): Promise<string> {
          return ipcRenderer.invoke('viewer:browser:capture', params)
        },
        snapshot(params: { tabId: string }): Promise<{
          tabId: string
          currentUrl: string
          title: string
          faviconDataUrl?: string
          canGoBack: boolean
          canGoForward: boolean
          loading: boolean
        } | null> {
          return ipcRenderer.invoke('viewer:browser:snapshot', params)
        },
          onEvent(listener: (event: BrowserEventPayload) => void): UnsubscribeFn {
            const wrapped = (_evt: Electron.IpcRendererEvent, payload: BrowserEventPayload) => listener(payload)
            ipcRenderer.on('viewer:browser:event', wrapped)
            return () => ipcRenderer.removeListener('viewer:browser:event', wrapped)
          }
        },
        browserUse: {
          onOpen(listener: (event: BrowserUseOpenPayload) => void): UnsubscribeFn {
            const wrapped = (_evt: Electron.IpcRendererEvent, payload: BrowserUseOpenPayload) => listener(payload)
            ipcRenderer.on(BROWSER_USE_OPEN_CHANNEL, wrapped)
            return () => ipcRenderer.removeListener(BROWSER_USE_OPEN_CHANNEL, wrapped)
          },
          onClose(listener: (event: BrowserUseClosePayload) => void): UnsubscribeFn {
            const wrapped = (_evt: Electron.IpcRendererEvent, payload: BrowserUseClosePayload) => listener(payload)
            ipcRenderer.on('viewer:browser:close', wrapped)
            return () => ipcRenderer.removeListener('viewer:browser:close', wrapped)
          },
          onApprovalRequest(listener: (event: BrowserUseApprovalRequestPayload) => void): UnsubscribeFn {
            const wrapped = (_evt: Electron.IpcRendererEvent, payload: BrowserUseApprovalRequestPayload) => listener(payload)
            ipcRenderer.on('viewer:browser:approval-request', wrapped)
            return () => ipcRenderer.removeListener('viewer:browser:approval-request', wrapped)
          },
          sendApprovalResponse(params: {
            requestId: string
            action: BrowserUseApprovalResponseAction
          }): Promise<void> {
            return ipcRenderer.invoke('viewer:browser:approval-response', params)
          },
          clearData(types: BrowsingDataType[]): Promise<void> {
            return ipcRenderer.invoke('viewer:browser:clear-data', types)
          }
        },
          terminal: {
        create(params: {
          tabId: string
          threadId: string
          title?: string
          cwd: string
          cols: number
          rows: number
        }): Promise<{ tabId: string; pid: number; shell: string; cwd: string }> {
          return ipcRenderer.invoke('viewer:terminal:create', params)
        },
        restart(params: {
          tabId: string
          threadId: string
          title?: string
          cwd: string
          cols: number
          rows: number
          command: string
          env?: Record<string, string>
        }): Promise<{ tabId: string; pid: number; shell: string; cwd: string }> {
          return ipcRenderer.invoke('viewer:terminal:restart', params)
        },
        rebindThread(params: { fromThreadId: string; toThreadId: string }): Promise<void> {
          return ipcRenderer.invoke('viewer:terminal:rebind-thread', params)
        },
        attach(params: { tabId: string }): Promise<{
          tabId: string
          pid: number
          shell: string
          cwd: string
          buffer: string
          exited?: { code: number | null; signal: number | null }
        }> {
          return ipcRenderer.invoke('viewer:terminal:attach', params)
        },
        write(params: { tabId: string; data: string }): Promise<void> {
          return ipcRenderer.invoke('viewer:terminal:write', params)
        },
        resize(params: { tabId: string; cols: number; rows: number }): Promise<void> {
          return ipcRenderer.invoke('viewer:terminal:resize', params)
        },
        dispose(params: { tabId: string }): Promise<void> {
          return ipcRenderer.invoke('viewer:terminal:dispose', params)
        },
        onData(listener: (event: TerminalDataEventPayload) => void): UnsubscribeFn {
          const wrapped = (
            _evt: Electron.IpcRendererEvent,
            payload: { tabId: string; data: string }
          ) => listener({ ...payload, type: 'data' })
          ipcRenderer.on('viewer:terminal:data', wrapped)
          return () => ipcRenderer.removeListener('viewer:terminal:data', wrapped)
        },
        onExit(listener: (event: TerminalExitEventPayload) => void): UnsubscribeFn {
          const wrapped = (
            _evt: Electron.IpcRendererEvent,
            payload: { tabId: string; code: number | null; signal: number | null }
          ) => listener({ ...payload, type: 'exit' })
          ipcRenderer.on('viewer:terminal:exit', wrapped)
          return () => ipcRenderer.removeListener('viewer:terminal:exit', wrapped)
        }
      }
    }
  },

  voice,

  threadTasks: {
    list(threadId: string): Promise<ThreadTasksSnapshot> {
      return ipcRenderer.invoke('threadTasks:list', threadId)
    },
    linkedProject(threadId: string, targetThreadId: string): Promise<string | null> {
      return ipcRenderer.invoke('threadTasks:linked-project', { threadId, targetThreadId })
    },
    onChanged(listener: (snapshot: ThreadTasksSnapshot) => void): UnsubscribeFn {
      const wrapped = (_event: Electron.IpcRendererEvent, snapshot: ThreadTasksSnapshot): void => listener(snapshot)
      ipcRenderer.on(THREAD_TASKS_CHANGED_CHANNEL, wrapped)
      return () => ipcRenderer.removeListener(THREAD_TASKS_CHANGED_CHANNEL, wrapped)
    },
    answerOffer(params: { threadId: string; taskId: string; answer: ThreadOfferAnswer }): Promise<ThreadTaskActionResult> {
      return ipcRenderer.invoke('threadTasks:answer-offer', params)
    },
    start(params: { threadId: string; taskIds: string[]; options?: ThreadTaskStartOptions }): Promise<ThreadTaskStartResult[]> {
      return ipcRenderer.invoke('threadTasks:start', params)
    },
    dismiss(params: { threadId: string; taskId: string }): Promise<ThreadTaskActionResult> {
      return ipcRenderer.invoke('threadTasks:dismiss', params)
    },
    dismissQuestion(params: { threadId: string; callId: string }): Promise<ThreadTaskActionResult> {
      return ipcRenderer.invoke('threadTasks:dismiss-question', params)
    },
    markKeptHere(params: { threadId: string; taskId: string }): Promise<ThreadTaskActionResult> {
      return ipcRenderer.invoke('threadTasks:mark-kept-here', params)
    },
    linkedChats(threadId: string): Promise<LinkedChatSummary[]> {
      return ipcRenderer.invoke('threadTasks:linked-chats', threadId)
    },
    unfollowLinkedChat(params: { threadId: string; childThreadId: string; projectId: string }): Promise<ThreadTaskActionResult> {
      return ipcRenderer.invoke('threadTasks:unfollow-linked-chat', params)
    },
    linkedChatStarts(): Promise<LinkedChatStart[]> {
      return ipcRenderer.invoke('threadTasks:linked-chat-starts')
    },
    detachLinkedChat(params: { threadId: string; projectId: string }): Promise<ThreadTaskActionResult> {
      return ipcRenderer.invoke('threadTasks:detach-linked-chat', params)
    },
    onLinkedChatsChanged(listener: () => void): UnsubscribeFn {
      const wrapped = (): void => listener()
      ipcRenderer.on(LINKED_CHATS_CHANGED_CHANNEL, wrapped)
      return () => ipcRenderer.removeListener(LINKED_CHATS_CHANGED_CHANNEL, wrapped)
    },
    listOwned(): Promise<OwnedThreadRecord[]> {
      return ipcRenderer.invoke('threadTasks:owned-list')
    },
    ensureOwned(request: OwnedThreadRequest): Promise<OwnedThreadRecord> {
      return ipcRenderer.invoke('threadTasks:owned-ensure', request)
    },
    setOwnedPaused(threadId: string, paused: boolean): Promise<OwnedThreadRecord | null> {
      return ipcRenderer.invoke('threadTasks:owned-set-paused', { threadId, paused })
    },
    setOwnedArchived(threadId: string, archived: boolean): Promise<OwnedThreadRecord | null> {
      return ipcRenderer.invoke('threadTasks:owned-set-archived', { threadId, archived })
    },
    listOwnedMemory(threadId: string): Promise<OwnedThreadMemoryFile[]> {
      return ipcRenderer.invoke('threadTasks:owned-memory-list', threadId)
    },
    deleteOwnedMemoryFile(threadId: string, fileName: string): Promise<void> {
      return ipcRenderer.invoke('threadTasks:owned-memory-delete', { threadId, fileName })
    },
    recordOwnedCheckIn(threadId: string, fingerprint: string): Promise<OwnedThreadRecord | null> {
      return ipcRenderer.invoke('threadTasks:owned-record-check-in', { threadId, fingerprint })
    },
    deleteOwned(threadId: string): Promise<boolean> {
      return ipcRenderer.invoke('threadTasks:owned-delete', threadId)
    },
    listRunningThreads(options?: { conductorThreadId?: string; finishedSinceMs?: number }): Promise<RunningThreadsSnapshot> {
      return ipcRenderer.invoke('threadTasks:running-threads', options ?? {})
    },
    startOwnedCheckIn(request: BackgroundCheckInRequest): Promise<BackgroundCheckInResult> {
      return ipcRenderer.invoke('threadTasks:owned-check-in', request)
    },
    sendOwned(message: OwnedThreadMessage): Promise<void> {
      return ipcRenderer.invoke('threadTasks:owned-send', message)
    },
    onProjectConnected(listener: (project: ConnectedProjectEvent) => void): UnsubscribeFn {
      const wrapped = (_event: Electron.IpcRendererEvent, project: ConnectedProjectEvent): void => listener(project)
      ipcRenderer.on(PROJECT_CONNECTED_CHANNEL, wrapped)
      return () => ipcRenderer.removeListener(PROJECT_CONNECTED_CHANNEL, wrapped)
    },
    onOwnedChanged(listener: (records: OwnedThreadRecord[]) => void): UnsubscribeFn {
      const wrapped = (_event: Electron.IpcRendererEvent, records: OwnedThreadRecord[]): void => listener(records)
      ipcRenderer.on(OWNED_THREADS_CHANGED_CHANNEL, wrapped)
      return () => ipcRenderer.removeListener(OWNED_THREADS_CHANGED_CHANNEL, wrapped)
    },
    listOwnedChannels(): Promise<OwnedChannelSnapshot[]> {
      return ipcRenderer.invoke('threadTasks:owned-channels-list')
    },
    markOwnedChannelRead(threadId: string): Promise<void> {
      return ipcRenderer.invoke('threadTasks:owned-channel-mark-read', threadId)
    },
    setOwnedChannelViewing(threadId: string | null): Promise<void> {
      return ipcRenderer.invoke('threadTasks:owned-channel-viewing', threadId)
    },
    onOwnedChannelChanged(listener: (snapshot: OwnedChannelSnapshot) => void): UnsubscribeFn {
      const wrapped = (_event: Electron.IpcRendererEvent, snapshot: OwnedChannelSnapshot): void => listener(snapshot)
      ipcRenderer.on(OWNED_CHANNEL_CHANGED_CHANNEL, wrapped)
      return () => ipcRenderer.removeListener(OWNED_CHANNEL_CHANGED_CHANNEL, wrapped)
    }
  },

  pullWatches: {
    getViews(): Promise<AutoFixViews> {
      return ipcRenderer.invoke('pullWatches:views')
    },
    inspect(params: { threadId: string; pull: ForgeRefTarget }): Promise<AutoFixView | null> {
      return ipcRenderer.invoke('pullWatches:inspect', params)
    },
    setEnabled(params: { threadId: string; enabled: boolean; pull: ForgeRefTarget; workspacePath?: string }): Promise<void> {
      return ipcRenderer.invoke('pullWatches:set-enabled', params)
    },
    onChanged(listener: (views: AutoFixViews) => void): UnsubscribeFn {
      const wrapped = (_event: Electron.IpcRendererEvent, views: AutoFixViews): void => listener(views)
      ipcRenderer.on(PULL_WATCHES_CHANGED_CHANNEL, wrapped)
      return () => ipcRenderer.removeListener(PULL_WATCHES_CHANGED_CHANNEL, wrapped)
    }
  },

  devServers: {
    list(scope: DevServerScope): Promise<DevServerList> {
      return ipcRenderer.invoke('dev-servers:list', scope)
    },
    watch(folder: string, listener: () => void): UnsubscribeFn {
      const wrapped = (): void => listener()
      ipcRenderer.on('dev-servers:changed', wrapped)
      void ipcRenderer.invoke('dev-servers:subscribe', folder).catch(() => {})
      return () => {
        ipcRenderer.removeListener('dev-servers:changed', wrapped)
        void ipcRenderer.invoke('dev-servers:unsubscribe', folder).catch(() => {})
      }
    },
    start(scope: DevServerScope, name: string): Promise<DevServerStartResult> {
      return ipcRenderer.invoke('dev-servers:start', { scope, name })
    },
    stop(serverId: string): Promise<DevServerSnapshot | undefined> {
      return ipcRenderer.invoke('dev-servers:stop', serverId)
    },
    stopScope(scope: DevServerScope): Promise<number> {
      return ipcRenderer.invoke('dev-servers:stop-scope', scope)
    },
    stopFolder(folder: string): Promise<void> {
      return ipcRenderer.invoke('dev-servers:stop-folder', folder)
    },
    logs(serverId: string): Promise<string[]> {
      return ipcRenderer.invoke('dev-servers:logs', serverId)
    },
    isListening(port: number): Promise<boolean> {
      return ipcRenderer.invoke('dev-servers:is-listening', port)
    },
    rebindThread(params: { fromThreadId: string; toThreadId: string }): Promise<void> {
      return ipcRenderer.invoke('dev-servers:rebind-thread', params)
    }
  },

  projectActions: {
    list(workspacePath: string): Promise<ProjectEnvironmentsResult> {
      return ipcRenderer.invoke('project-actions:list', workspacePath)
    },
    watch(workspacePath: string, listener: () => void): UnsubscribeFn {
      const wrapped = (): void => listener()
      ipcRenderer.on('project-actions:changed', wrapped)
      void ipcRenderer.invoke('project-actions:subscribe', workspacePath).catch(() => {})
      return () => {
        ipcRenderer.removeListener('project-actions:changed', wrapped)
        void ipcRenderer.invoke('project-actions:unsubscribe', workspacePath).catch(() => {})
      }
    },
    select(params: { workspacePath: string; environmentId: string | null }): Promise<void> {
      return ipcRenderer.invoke('project-actions:select', params)
    },
    listWorktreeEnvironments(workspacePath: string): Promise<WorktreeEnvironmentsResult> {
      return ipcRenderer.invoke('project-actions:list-worktree-environments', workspacePath)
    },
    selectWorktreeEnvironment(params: { workspacePath: string; environmentId: string | null }): Promise<void> {
      return ipcRenderer.invoke('project-actions:select-worktree-environment', params)
    },
    prepareRun(request: ProjectActionRunRequest): Promise<ProjectActionRun> {
      return ipcRenderer.invoke('project-actions:prepare-run', request)
    },
    prepareSetup(request: ProjectSetupRunRequest): Promise<ProjectSetupRun | null> {
      return ipcRenderer.invoke('project-actions:prepare-setup', request)
    },
    add(request: AddProjectActionRequest): Promise<AddProjectActionResult> {
      return ipcRenderer.invoke('project-actions:add', request)
    },
    listProjectEnvironments(projectPath: string): Promise<ProjectEnvironmentList> {
      return ipcRenderer.invoke('project-actions:list-project-environments', projectPath)
    },
    readEnvironment(params: { projectPath: string; path: string }): Promise<ReadEnvironmentResult> {
      return ipcRenderer.invoke('project-actions:read-environment', params)
    },
    writeEnvironment(request: WriteEnvironmentRequest): Promise<WriteEnvironmentResult> {
      return ipcRenderer.invoke('project-actions:write-environment', request)
    }
  },

  settings: {
    get(): Promise<{
      composerTextDrafts?: Record<string, string>
      binarySource?: BinarySource
      appServerBinaryPath?: string
      lastWorkspacePath?: string
      startScreen?: StartScreenMode
      lastSessionTarget?: LastSessionTarget | null
      connectionMode?: ConnectionMode
      webSocket?: {
        host?: string
        port?: number
      }
      remote?: {
        url?: string
        token?: string
      }
      activeRemoteStack?: {
        hostId: string
        stackId: string
      }
      activeRemoteProject?: {
        machineId: string
        projectId: string
      }
      theme?: 'system' | 'dark' | 'light'
      accent?: string
      codeFontSize?: number
      diffMarkers?: 'color' | 'sign'
      reduceMotion?: 'system' | 'on' | 'off'
      composerEffects?: ComposerEffectsMode
      composerTyping?: ComposerTypingEffect
      pointerCursors?: boolean
      interfaceZoom?: number
      translucentSidebar?: boolean
      welcomeBackdrop?: boolean
      locale?: AppLocale
      showThinkingContent?: boolean
      followUpQueueMode?: FollowUpQueueMode
      newTaskPrompt?: NewTaskPromptMode
      newChatApprovalPolicy?: 'prompt' | 'autoApprove'
      visibleReasoningEfforts?: VisibleReasoningEffort[]
      tokenHudVisible?: boolean
      projectsSectionCollapsed?: boolean
      pinnedSectionCollapsed?: boolean
      chatsSectionCollapsed?: boolean
      summaryHidden?: boolean
      environmentSetupTipDismissed?: boolean
      feedbackSurveyCooldownUntil?: number
      computerUseNoticeSeen?: boolean
      browserExtensionSuggestionMutedUntil?: number
      browserExtensionBannerDismissed?: boolean
      featureGuides?: FeatureGuidesSettings
      chatsFolder?: string
      recentsThreadSort?: SidebarThreadSortMode
      projectsThreadSort?: SidebarThreadSortMode
      pinnedThreadSort?: SidebarThreadSortMode
      recentsShowProjects?: boolean
      recentsThreadOrder?: string[]
      pinnedThreadOrder?: string[]
      threadOrderByProject?: Record<string, string[]>
      projectSort?: SidebarThreadSortMode
      projectOrder?: string[]
      collapsedProjectIds?: string[]
      sidebarDestinationPins?: Record<string, boolean>
      showInMenuBar?: boolean
      autoInstallUpdates?: boolean
      cdpDebugging?: boolean
      openTargetPreferences?: OpenTargetPreferences
      browserUse?: {
        approvalMode?: BrowserUseApprovalMode
        blockedDomains?: string[]
        allowedDomains?: string[]
      }
      linkPreferences?: LinkPreferences
      computerUse?: {
        alwaysAllowedApps?: Array<{ id: string; displayName: string }>
      }
      browserMentions?: BrowserMentionSettings
      notifications?: {
        taskCompletionMode?: TaskCompletionNotificationMode
        approvalRequests?: boolean
        questions?: boolean
        sound?: boolean
      }
      pullRequestAutoFix?: Partial<PullRequestAutoFixSettings>
      profile?: {
        githubUsername?: string
      }
      voice?: {
        deviceId?: string
        chatGptTranscription?: boolean
        transcriptionProvider?: string
        alwaysShowLiveTranscription?: boolean
      }
      pinnedThreadIdsByWorkspace?: Record<string, string[]>
      pinnedProjectIds?: string[]
      projectAppearances?: Record<string, ProjectAppearance>
      sidebarSections?: SidebarSection[]
      newTabShortcuts?: NewTabShortcuts
      /** Keyed `<workspace>::<threadId>`; pruned by age and count when persisted. */
      satelliteRouteByThread?: Record<string, SatelliteThreadRoute>
      /** Keyed `<workspace>::<threadId>`; an empty list removes the key when persisted. */
      turnBookmarksByThread?: Record<string, string[]>
      createdSatelliteInviteIds?: CreatedSatelliteInvite[]
      screenViewDockWidth?: number
      screenViewDockPosition?: ScreenViewDockPosition
      pet?: PetSettings
    }> {
      return ipcRenderer.invoke('settings:get')
    },

    set(partial: {
      composerTextDrafts?: Record<string, string>
      binarySource?: BinarySource
      appServerBinaryPath?: string
      startScreen?: StartScreenMode
      lastSessionTarget?: LastSessionTarget | null
      connectionMode?: ConnectionMode
      webSocket?: {
        host?: string
        port?: number
      }
      remote?: {
        url?: string
        token?: string
      }
      activeRemoteStack?: {
        hostId: string
        stackId: string
      }
      activeRemoteProject?: {
        machineId: string
        projectId: string
      }
      theme?: 'system' | 'dark' | 'light'
      accent?: string
      codeFontSize?: number
      diffMarkers?: 'color' | 'sign'
      reduceMotion?: 'system' | 'on' | 'off'
      composerEffects?: ComposerEffectsMode
      composerTyping?: ComposerTypingEffect
      pointerCursors?: boolean
      interfaceZoom?: number
      translucentSidebar?: boolean
      welcomeBackdrop?: boolean
      locale?: AppLocale
      showThinkingContent?: boolean
      followUpQueueMode?: FollowUpQueueMode
      newTaskPrompt?: NewTaskPromptMode
      newChatApprovalPolicy?: 'prompt' | 'autoApprove'
      visibleReasoningEfforts?: VisibleReasoningEffort[]
      tokenHudVisible?: boolean
      projectsSectionCollapsed?: boolean
      pinnedSectionCollapsed?: boolean
      chatsSectionCollapsed?: boolean
      summaryHidden?: boolean
      environmentSetupTipDismissed?: boolean
      feedbackSurveyCooldownUntil?: number
      computerUseNoticeSeen?: boolean
      browserExtensionSuggestionMutedUntil?: number
      browserExtensionBannerDismissed?: boolean
      featureGuides?: FeatureGuidesSettings
      chatsFolder?: string
      recentsThreadSort?: SidebarThreadSortMode
      projectsThreadSort?: SidebarThreadSortMode
      pinnedThreadSort?: SidebarThreadSortMode
      recentsShowProjects?: boolean
      recentsThreadOrder?: string[]
      pinnedThreadOrder?: string[]
      /** Merged per project key; an empty list removes the key when persisted. */
      threadOrderByProject?: Record<string, string[]>
      projectSort?: SidebarThreadSortMode
      projectOrder?: string[]
      collapsedProjectIds?: string[]
      sidebarDestinationPins?: Record<string, boolean>
      showInMenuBar?: boolean
      autoInstallUpdates?: boolean
      cdpDebugging?: boolean
      openTargetPreferences?: OpenTargetPreferences
      browserUse?: {
        approvalMode?: BrowserUseApprovalMode
        blockedDomains?: string[]
        allowedDomains?: string[]
      }
      linkPreferences?: LinkPreferences
      computerUse?: {
        alwaysAllowedApps?: Array<{ id: string; displayName: string }>
      }
      browserMentions?: BrowserMentionSettings
      notifications?: {
        taskCompletionMode?: TaskCompletionNotificationMode
        approvalRequests?: boolean
        questions?: boolean
        sound?: boolean
      }
      pullRequestAutoFix?: Partial<PullRequestAutoFixSettings>
      profile?: {
        githubUsername?: string
      }
      voice?: {
        deviceId?: string
        chatGptTranscription?: boolean
        transcriptionProvider?: string
        alwaysShowLiveTranscription?: boolean
      }
      pinnedThreadIdsByWorkspace?: Record<string, string[]>
      pinnedProjectIds?: string[]
      projectAppearances?: Record<string, ProjectAppearance>
      sidebarSections?: SidebarSection[]
      newTabShortcuts?: NewTabShortcuts
      /** Keyed `<workspace>::<threadId>`; pruned by age and count when persisted. */
      satelliteRouteByThread?: Record<string, SatelliteThreadRoute>
      /** Keyed `<workspace>::<threadId>`; an empty list removes the key when persisted. */
      turnBookmarksByThread?: Record<string, string[]>
      createdSatelliteInviteIds?: CreatedSatelliteInvite[]
      screenViewDockWidth?: number
      screenViewDockPosition?: ScreenViewDockPosition
      pet?: PetSettings
    }): Promise<void> {
      return ipcRenderer.invoke('settings:set', partial)
    },

    areSystemNotificationsOff(): Promise<boolean> {
      return ipcRenderer.invoke('settings:system-notifications-off')
    },
    openSystemNotificationSettings(): Promise<void> {
      return ipcRenderer.invoke('settings:open-system-notifications')
    },

    onComposerPreferencesChanged(callback: (payload: ComposerPreferencesChangedPayload) => void): UnsubscribeFn {
      return composerPreferencesChangedDispatcher.subscribe(callback)
    },
    onPinnedThreadIdsChanged(callback: (payload: PinnedThreadIdsChangedPayload) => void): UnsubscribeFn {
      const token = ++pinnedThreadIdsChangedToken
      activePinnedThreadIdsChangedCallback = callback
      return () => {
        if (pinnedThreadIdsChangedToken === token) activePinnedThreadIdsChangedCallback = null
      }
    }
  },

  updates: {
    getState(): Promise<AppUpdateState> {
      return ipcRenderer.invoke('app:update-get-state')
    },
    download(): Promise<AppUpdateState> {
      return ipcRenderer.invoke('app:update-download')
    },
    install(): Promise<void> {
      return ipcRenderer.invoke('app:update-install')
    },
    onStateChanged(callback: (state: AppUpdateState) => void): UnsubscribeFn {
      const token = ++appUpdateStateToken
      activeAppUpdateStateCallback = callback
      return () => {
        if (appUpdateStateToken === token) {
          activeAppUpdateStateCallback = null
        }
      }
    },
    onOpenDialog(callback: () => void): UnsubscribeFn {
      const token = ++openUpdateDialogToken
      activeOpenUpdateDialogCallback = callback
      return () => {
        if (openUpdateDialogToken === token) {
          activeOpenUpdateDialogCallback = null
        }
      }
    }
  },

  sshMachines: {
    list(): Promise<SshMachinesPayload> {
      return ipcRenderer.invoke('sshMachines:list')
    },
    discoverHosts(): Promise<SshHostDiscovery> {
      return ipcRenderer.invoke('sshMachines:discover-hosts')
    },
    add(
      entries: SshMachineAddEntry[]
    ): Promise<{ ok: true; value: SshMachine[] } | { ok: false; errors: SshMachineValidation }> {
      return ipcRenderer.invoke('sshMachines:add', { entries })
    },
    edit(
      id: string,
      patch: SshMachineEditPatch
    ): Promise<{ ok: true; value: SshMachine } | { ok: false; errors: SshMachineValidation }> {
      return ipcRenderer.invoke('sshMachines:edit', { id, patch })
    },
    delete(id: string): Promise<{ ok: boolean }> {
      return ipcRenderer.invoke('sshMachines:delete', { id })
    },
    setAutoConnect(id: string, autoConnect: boolean): Promise<{ ok: boolean }> {
      return ipcRenderer.invoke('sshMachines:set-auto-connect', { id, autoConnect })
    },
    reconnect(id: string): Promise<SshMachineStatus> {
      return ipcRenderer.invoke('sshMachines:reconnect', { id })
    },
    installDotCraft(id: string): Promise<SshMachineStatus> {
      return ipcRenderer.invoke('sshMachines:install', { id })
    },
    updateDotCraft(id: string): Promise<SshMachineStatus> {
      return ipcRenderer.invoke('sshMachines:update-dotcraft', { id })
    },
    recheckModel(id: string): Promise<SshMachineStatus> {
      return ipcRenderer.invoke('sshMachines:recheck-model', { id })
    },
    listFolders(id: string, path?: string): Promise<RemoteFolderListing> {
      return ipcRenderer.invoke('sshMachines:list-folders', { id, path })
    },
    addProject(id: string, path: string): Promise<RemoteProject> {
      return ipcRenderer.invoke('sshMachines:add-project', { id, path })
    },
    removeProject(id: string, projectId: string): Promise<{ ok: boolean }> {
      return ipcRenderer.invoke('sshMachines:remove-project', { id, projectId })
    },
    openProject(id: string, projectId: string): Promise<{ ok: boolean }> {
      return ipcRenderer.invoke('sshMachines:open-project', { id, projectId })
    },
    onChanged(callback: (payload: SshMachinesPayload) => void): UnsubscribeFn {
      const wrapped = (_event: Electron.IpcRendererEvent, payload: SshMachinesPayload): void => callback(payload)
      ipcRenderer.on('sshMachines:changed', wrapped)
      return () => ipcRenderer.removeListener('sshMachines:changed', wrapped)
    },
    docker: {
      discover(id: string): Promise<DiscoveredStack[]> {
        return ipcRenderer.invoke('sshMachines:docker-discover', { id })
      },
      save(id: string, stack: Partial<RemoteStack> & Pick<RemoteStack, 'name' | 'composeDir'>): Promise<RemoteStack> {
        return ipcRenderer.invoke('sshMachines:docker-save', { id, stack })
      },
      remove(id: string, stackId: string): Promise<{ ok: boolean }> {
        return ipcRenderer.invoke('sshMachines:docker-remove', { id, stackId })
      },
      status(id: string, stackId: string): Promise<RemoteStackStatus> {
        return ipcRenderer.invoke('sshMachines:docker-status', { id, stackId })
      },
      logs(
        id: string,
        stackId: string,
        options?: { service?: string; tail?: number }
      ): Promise<{ text: string; service?: string; tail: number }> {
        return ipcRenderer.invoke('sshMachines:docker-logs', { id, stackId, ...options })
      },
      action(id: string, stackId: string, action: RemoteStackAction): Promise<OperationResult> {
        return ipcRenderer.invoke('sshMachines:docker-action', { id, stackId, action })
      },
      open(
        id: string,
        stackId: string
      ): Promise<{ ok: boolean; machineId: string; stackId: string; localPort: number }> {
        return ipcRenderer.invoke('sshMachines:docker-open', { id, stackId })
      },
      openDashboard(id: string, stackId: string): Promise<{ ok: boolean; localPort: number }> {
        return ipcRenderer.invoke('sshMachines:docker-dashboard', { id, stackId })
      },
      disconnect(id: string, stackId: string): Promise<{ ok: boolean }> {
        return ipcRenderer.invoke('sshMachines:docker-disconnect', { id, stackId })
      }
    }
  },

  satellites: {
    list(): Promise<SatelliteListResult> {
      return ipcRenderer.invoke('satellites:list')
    },
    createInvite(): Promise<SatelliteInvite> {
      return ipcRenderer.invoke('satellites:create-invite')
    },
    revoke(peerId: string): Promise<{ ok: boolean }> {
      return ipcRenderer.invoke('satellites:revoke', { peerId })
    },
    activity(peerId?: string): Promise<SatelliteEvent[]> {
      return ipcRenderer.invoke('satellites:activity', { peerId })
    },
    shareStatus(): Promise<SharePcStatus> {
      return ipcRenderer.invoke('satellites:share-status')
    },
    onEvent(callback: (event: SatelliteEvent) => void): () => void {
      const wrapped = (_event: Electron.IpcRendererEvent, payload: SatelliteEvent): void => callback(payload)
      satellitesSubscriptionCount += 1
      if (satellitesSubscriptionCount === 1) ipcRenderer.send('satellites:subscribe')
      ipcRenderer.on('satellites:event', wrapped)
      return () => {
        ipcRenderer.removeListener('satellites:event', wrapped)
        satellitesSubscriptionCount = Math.max(0, satellitesSubscriptionCount - 1)
        if (satellitesSubscriptionCount === 0) ipcRenderer.send('satellites:unsubscribe')
      }
    },
    onJoinLink(callback: (link: SatelliteJoinLink) => void): () => void {
      const wrapped = (_event: Electron.IpcRendererEvent, payload: SatelliteJoinLink): void => callback(payload)
      ipcRenderer.on('satellites:join-link', wrapped)
      return () => ipcRenderer.removeListener('satellites:join-link', wrapped)
    }
  },

  pairedComputers: {
    list(): Promise<PairedComputer[]> {
      return ipcRenderer.invoke('pairedComputers:list')
    },
    pair(link: string): Promise<PairedComputerResult<PairedComputer, PairingFailureCode>> {
      return ipcRenderer.invoke('pairedComputers:pair', { link })
    },
    refresh(): Promise<void> {
      return ipcRenderer.invoke('pairedComputers:refresh')
    },
    cancelPairing(): Promise<void> {
      return ipcRenderer.invoke('pairedComputers:cancel-pairing')
    },
    remove(computerId: string): Promise<PairedComputerResult<null>> {
      return ipcRenderer.invoke('pairedComputers:remove', { computerId })
    },
    addFolder(computerId: string, path: string): Promise<PairedComputerResult<PairedComputerProject, AddFolderFailureCode>> {
      return ipcRenderer.invoke('pairedComputers:add-folder', { computerId, path })
    },
    removeProject(computerId: string, projectId: string): Promise<PairedComputerResult<null>> {
      return ipcRenderer.invoke('pairedComputers:remove-project', { computerId, projectId })
    },
    openProject(computerId: string, projectId: string): Promise<PairedComputerResult<null>> {
      return ipcRenderer.invoke('pairedComputers:open-project', { computerId, projectId })
    },
    onEvent(callback: (event: PairedComputerEvent) => void): () => void {
      const wrapped = (_event: Electron.IpcRendererEvent, payload: PairedComputerEvent): void => callback(payload)
      ipcRenderer.on('pairedComputers:event', wrapped)
      return () => ipcRenderer.removeListener('pairedComputers:event', wrapped)
    }
  },
  mobile: {
    status(): Promise<MobileStatusResult> {
      return ipcRenderer.invoke('mobile:status')
    },
    enable(): Promise<MobileResult<MobileStatus>> {
      return ipcRenderer.invoke('mobile:enable')
    },
    disable(): Promise<MobileResult<MobileStatus>> {
      return ipcRenderer.invoke('mobile:disable')
    },
    createPairing(): Promise<MobileResult<MobilePairing>> {
      return ipcRenderer.invoke('mobile:create-pairing')
    },
    allowPairing(pairingId: string): Promise<MobileResult<void>> {
      return ipcRenderer.invoke('mobile:allow-pairing', { pairingId })
    },
    denyPairing(pairingId: string): Promise<MobileResult<void>> {
      return ipcRenderer.invoke('mobile:deny-pairing', { pairingId })
    },
    revoke(deviceId: string): Promise<MobileResult<void>> {
      return ipcRenderer.invoke('mobile:revoke', { deviceId })
    },
    setRelay(url: string, token: string): Promise<MobileResult<MobileStatus>> {
      return ipcRenderer.invoke('mobile:set-relay', { url, token })
    },
    clearRelay(): Promise<MobileResult<MobileStatus>> {
      return ipcRenderer.invoke('mobile:clear-relay')
    },
    onEvent(callback: (event: MobileEvent) => void): () => void {
      const wrapped = (_event: Electron.IpcRendererEvent, payload: MobileEvent): void => callback(payload)
      mobileSubscriptionCount += 1
      if (mobileSubscriptionCount === 1) ipcRenderer.send('mobile:subscribe')
      ipcRenderer.on('mobile:event', wrapped)
      return () => {
        ipcRenderer.removeListener('mobile:event', wrapped)
        mobileSubscriptionCount = Math.max(0, mobileSubscriptionCount - 1)
        if (mobileSubscriptionCount === 0) ipcRenderer.send('mobile:unsubscribe')
      }
    }
  },

  codexRemote: {
    status() {
      return ipcRenderer.invoke('codexRemote:status')
    },
    enable() {
      return ipcRenderer.invoke('codexRemote:enable')
    },
    disable() {
      return ipcRenderer.invoke('codexRemote:disable')
    },
    createPairing() {
      return ipcRenderer.invoke('codexRemote:create-pairing')
    },
    listClients() {
      return ipcRenderer.invoke('codexRemote:list-clients')
    },
    revokeClient(clientId: string) {
      return ipcRenderer.invoke('codexRemote:revoke-client', clientId)
    },
    onEvent(callback: (event: CodexRemoteEvent) => void): () => void {
      const wrapped = (_event: Electron.IpcRendererEvent, payload: CodexRemoteEvent): void => callback(payload)
      ipcRenderer.on('codexRemote:event', wrapped)
      codexRemoteSubscriptionCount += 1
      if (codexRemoteSubscriptionCount === 1) ipcRenderer.send('codexRemote:subscribe')
      let subscribed = true
      return () => {
        if (!subscribed) return
        subscribed = false
        ipcRenderer.removeListener('codexRemote:event', wrapped)
        codexRemoteSubscriptionCount -= 1
        if (codexRemoteSubscriptionCount === 0) ipcRenderer.send('codexRemote:unsubscribe')
      }
    }
  } satisfies CodexRemoteApi,

  screenView: {
    open(request: ScreenViewOpenRequest): Promise<{ ok: boolean }> {
      return ipcRenderer.invoke(SCREEN_VIEW_OPEN_CHANNEL, request)
    },
    close(request: ScreenViewCloseRequest): Promise<{ ok: boolean }> {
      return ipcRenderer.invoke(SCREEN_VIEW_CLOSE_CHANNEL, request)
    },
    tune(request: ScreenViewTuneRequest): Promise<{ ok: boolean }> {
      return ipcRenderer.invoke(SCREEN_VIEW_TUNE_CHANNEL, request)
    },
    ack(request: ScreenViewAckRequest): void {
      ipcRenderer.send(SCREEN_VIEW_ACK_CHANNEL, request)
    },
    onFrame(callback: (payload: ScreenViewFramePayload) => void): UnsubscribeFn {
      const wrapped = (_event: Electron.IpcRendererEvent, payload: ScreenViewFramePayload): void =>
        callback(payload)
      ipcRenderer.on(SCREEN_VIEW_FRAME_CHANNEL, wrapped)
      return () => ipcRenderer.removeListener(SCREEN_VIEW_FRAME_CHANNEL, wrapped)
    },
    onState(callback: (payload: ScreenViewStatePayload) => void): UnsubscribeFn {
      const wrapped = (_event: Electron.IpcRendererEvent, payload: ScreenViewStatePayload): void =>
        callback(payload)
      ipcRenderer.on(SCREEN_VIEW_STATE_CHANNEL, wrapped)
      return () => ipcRenderer.removeListener(SCREEN_VIEW_STATE_CHANNEL, wrapped)
    }
  }
}

contextBridge.exposeInMainWorld('api', api)

export type Api = typeof api
