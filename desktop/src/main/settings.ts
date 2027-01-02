import { app } from 'electron'
import { join, normalize } from 'path'
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'fs'
import { normalizeLocale, type AppLocale } from '../shared/locales'
import { normalizeBrowserMentions, type BrowserMentionSettings } from '../shared/chromeSetup'
import { normalizeSshMachines, type SshMachine } from '../shared/sshMachines'
import type { CreatedSatelliteInvite, SatelliteThreadRoute } from '../shared/satellites'
export type { CreatedSatelliteInvite, SatelliteThreadRoute } from '../shared/satellites'
import {
  normalizeWorkspaceProjectKey,
  sameWorkspaceProjectKey
} from '../shared/workspaceProjectKey'
import {
  DEFAULT_INTERFACE_ZOOM,
  normalizeAccentHex,
  normalizeCodeFontSize,
  normalizeComposerTyping,
  normalizeInterfaceZoom,
  normalizePointerCursors,
  normalizeWelcomeBackdrop,
  type ComposerEffectsMode,
  type ComposerTypingEffect,
  type DiffMarkerMode,
  type ReduceMotionMode
} from '../shared/appearance'
import { normalizeThemeSeeds, type ThemeSeedOverrides, type ThemeVariant } from '../shared/themeSeed'
import { normalizePetSetting, type PetSettings } from '../shared/pet'
import { normalizeOpenTargetPreferences, type OpenTargetPreferences } from '../shared/openTargets'
import type { ProjectActionPreferences } from '../shared/projectActions'
import { normalizeProjectActionPreferences } from './projectActions/preferences'
import { normalizeChatsFolderSetting, rememberChatsFolder } from './chatFolders'
import {
  normalizeManualThreadOrder,
  normalizeProjectKeyList,
  normalizeSidebarThreadSortMode,
  normalizeThreadOrderByProject,
  type SidebarThreadOrderSettings
} from '../shared/sidebarThreadOrder'
import { normalizeSidebarDestinationPins, type SidebarDestinationPins } from '../shared/sidebarDestinations'
import { forgetProjectInSidebarSections, normalizeSidebarSections, type SidebarSection } from '../shared/sidebarSections'
import { normalizeProjectAppearances, type ProjectAppearance } from '../shared/projectAppearance'
import { normalizeNewTabShortcuts, type NewTabShortcuts } from '../shared/newTabShortcuts'
import { normalizeVisibleReasoningEfforts, type VisibleReasoningEffort } from '../shared/reasoningVisibility'
import type { NewTaskPromptMode } from '../shared/threadTasks'
import type {
  BinarySource,
  BrowserUseApprovalMode,
  ConnectionMode,
  FollowUpQueueMode,
  LinkPreferences,
  TaskCompletionNotificationMode
} from '../shared/desktopSettings'
import { normalizeLinkPreferences } from '../shared/desktopSettings'
import { normalizePullRequestAutoFixSettings, type PullRequestAutoFixSettings } from '../shared/pullRequestAutoFix'
import { normalizeComposerTextDrafts } from '../shared/composerTextDrafts'
import { normalizeFeatureGuides, type FeatureGuidesSettings } from '../shared/featureGuides'
import {
  normalizeLastSessionTarget,
  normalizeStartScreenMode,
  type LastSessionTarget,
  type StartScreenMode
} from '../shared/startupSessionRestore'
export type {
  BinarySource,
  BrowserUseApprovalMode,
  ConnectionMode,
  TaskCompletionNotificationMode
} from '../shared/desktopSettings'

export interface LocalProjectDetails {
  name?: string
  primaryFolder?: string
  secondaryFolders?: string[]
}

export type UiTheme = 'system' | 'dark' | 'light'
export type LastForegroundEntry = 'workspace' | 'chats' | 'welcome'

export interface WebSocketConnectionSettings {
  host?: string
  port?: number
}

export interface RemoteConnectionSettings {
  url?: string
  token?: string
}

export interface ActiveRemoteStackSettings {
  hostId: string
  stackId: string
}

export interface ActiveRemoteProjectSettings {
  machineId: string
  projectId: string
}

export interface ActiveRemoteDeviceSettings {
  computerId: string
  projectId: string
}

export interface BrowserUseSettings {
  approvalMode?: BrowserUseApprovalMode
  blockedDomains?: string[]
  allowedDomains?: string[]
}

export interface ComputerUseAllowedApp {
  id: string
  displayName: string
}

export interface ComputerUseSettings {
  alwaysAllowedApps?: ComputerUseAllowedApp[]
}

export interface NotificationSettings {
  taskCompletionMode?: TaskCompletionNotificationMode
  approvalRequests?: boolean
  questions?: boolean
  sound?: boolean
}

export interface ProfileSettings {
  githubUsername?: string
}

export interface VoiceSettings {
  deviceId?: string
  chatGptTranscription?: boolean
  transcriptionProvider?: string
  alwaysShowLiveTranscription?: boolean
}

export interface AppSettings extends SidebarThreadOrderSettings {
  composerTextDrafts?: Record<string, string>
  sidebarDestinationPins?: SidebarDestinationPins
  remoteDesktopPluginGrants?: string[]
  followUpQueueMode?: FollowUpQueueMode
  newTaskPrompt?: NewTaskPromptMode
  newChatApprovalPolicy?: 'prompt' | 'autoApprove'
  visibleReasoningEfforts?: VisibleReasoningEffort[]
  tokenHudVisible?: boolean
  lastWorkspacePath?: string
  lastForegroundEntry?: LastForegroundEntry
  startScreen?: StartScreenMode
  lastSessionTarget?: LastSessionTarget | null
  binarySource?: BinarySource
  appServerBinaryPath?: string
  connectionMode?: ConnectionMode
  /** Legacy local AppServer port settings retained only for reading older settings files. */
  webSocket?: WebSocketConnectionSettings
  remote?: RemoteConnectionSettings
  activeRemoteStack?: ActiveRemoteStackSettings
  activeRemoteProject?: ActiveRemoteProjectSettings
  activeRemoteDevice?: ActiveRemoteDeviceSettings
  theme?: UiTheme
  accent?: string
  themeSeeds?: Record<ThemeVariant, ThemeSeedOverrides>
  codeFontSize?: number
  diffMarkers?: DiffMarkerMode
  reduceMotion?: ReduceMotionMode
  composerEffects?: ComposerEffectsMode
  composerTyping?: ComposerTypingEffect
  pointerCursors?: boolean
  interfaceZoom?: number
  translucentSidebar?: boolean
  welcomeBackdrop?: boolean
  locale?: AppLocale
  showThinkingContent?: boolean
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
  chatsFolderHistory?: string[]
  /** macOS-only preference controlling whether DotCraft appears in the menu bar. */
  showInMenuBar?: boolean
  autoInstallUpdates?: boolean
  cdpDebugging?: boolean
  creatorThreadIds?: string[]
  localProjectDetails?: Record<string, LocalProjectDetails>
  openTargetPreferences?: OpenTargetPreferences
  projectActionPreferences?: Record<string, ProjectActionPreferences>
  browserUse?: BrowserUseSettings
  linkPreferences?: LinkPreferences
  computerUse?: ComputerUseSettings
  browserMentions?: BrowserMentionSettings
  browserPluginUninstalled?: boolean
  notifications?: NotificationSettings
  pullRequestAutoFix?: PullRequestAutoFixSettings
  profile?: ProfileSettings
  voice?: VoiceSettings
  /** Desktop-local pinned thread ids, keyed by normalized workspace path. */
  pinnedThreadIdsByWorkspace?: Record<string, string[]>
  /** Desktop-local pinned project identities (normalized local paths or remote ids). */
  pinnedProjectIds?: string[]
  hiddenExternalProjectIds?: string[]
  projectAppearances?: Record<string, ProjectAppearance>
  sidebarSections?: SidebarSection[]
  newTabShortcuts?: NewTabShortcuts
  remoteHosts?: SshMachine[]
  /** Last explicit satellite route per thread, keyed `<workspace>::<threadId>`. */
  satelliteRouteByThread?: Record<string, SatelliteThreadRoute>
  /** Bookmarked turn navigation entry ids (`<turnId>:<userItemId>`), keyed `<workspace>::<threadId>`. */
  turnBookmarksByThread?: Record<string, string[]>
  createdSatelliteInviteIds?: CreatedSatelliteInvite[]
  screenViewDockWidth?: number
  screenViewDockPosition?: { x: number; y: number }
  pet?: PetSettings
}

function normalizeBinarySource(settings: AppSettings): BinarySource {
  const source = settings.binarySource
  if (source === 'bundled' || source === 'path' || source === 'custom') {
    return source
  }
  return 'bundled'
}

function normalizeBrowserUseApprovalMode(value: unknown): BrowserUseApprovalMode {
  return value === 'askUnknown' || value === 'neverAsk' ? value : 'alwaysAsk'
}

function normalizeDomainList(value: unknown): string[] {
  if (!Array.isArray(value)) return []
  const seen = new Set<string>()
  const domains: string[] = []
  for (const item of value) {
    if (typeof item !== 'string') continue
    const trimmed = item.trim()
    if (!trimmed || /[\u0000-\u001f]/.test(trimmed)) continue
    let domain = trimmed.toLowerCase().replace(/\.+$/, '')
    try {
      const candidate = /^[a-zA-Z][a-zA-Z\d+\-.]*:/.test(trimmed)
        ? trimmed
        : `https://${trimmed}`
      domain = new URL(candidate).hostname.trim().toLowerCase().replace(/\.+$/, '')
    } catch {
      // Keep the trimmed domain-like value below so older simple entries survive.
    }
    if (!domain || /[\u0000-\u001f]/.test(domain)) continue
    if (seen.has(domain)) continue
    seen.add(domain)
    domains.push(domain)
  }
  return domains
}

function normalizeBrowserUseSettings(settings: AppSettings): BrowserUseSettings {
  const raw = settings.browserUse
  const source: BrowserUseSettings = raw != null && typeof raw === 'object' && !Array.isArray(raw) ? raw : {}
  return {
    approvalMode: normalizeBrowserUseApprovalMode(source.approvalMode),
    blockedDomains: normalizeDomainList(source.blockedDomains),
    allowedDomains: normalizeDomainList(source.allowedDomains)
  }
}

export function normalizeComputerUseSettings(settings: AppSettings): ComputerUseSettings {
  const raw = settings.computerUse
  const source = raw != null && typeof raw === 'object' && !Array.isArray(raw) ? raw : {}
  const seen = new Set<string>()
  const alwaysAllowedApps: ComputerUseAllowedApp[] = []
  for (const entry of Array.isArray(source.alwaysAllowedApps) ? source.alwaysAllowedApps : []) {
    if (!entry || typeof entry !== 'object') continue
    const id = typeof entry.id === 'string' ? entry.id.trim() : ''
    if (!id || seen.has(id.toLowerCase())) continue
    seen.add(id.toLowerCase())
    const displayName = typeof entry.displayName === 'string' && entry.displayName.trim() ? entry.displayName.trim() : id
    alwaysAllowedApps.push({ id, displayName })
  }
  return { alwaysAllowedApps }
}

function normalizeTaskCompletionNotificationMode(value: unknown): TaskCompletionNotificationMode {
  return value === 'always' || value === 'never' ? value : 'whenUnfocused'
}

export function resolveTaskCompletionNotificationMode(settings?: AppSettings): TaskCompletionNotificationMode {
  return normalizeTaskCompletionNotificationMode(settings?.notifications?.taskCompletionMode)
}

export function notificationsSilent(settings: AppSettings): boolean {
  return settings.notifications?.sound === false
}

function normalizeNotificationSettings(settings: AppSettings): NotificationSettings {
  const raw = settings.notifications
  const source: NotificationSettings = raw != null && typeof raw === 'object' && !Array.isArray(raw) ? raw : {}
  return {
    taskCompletionMode: normalizeTaskCompletionNotificationMode(source.taskCompletionMode),
    approvalRequests: source.approvalRequests !== false,
    questions: source.questions !== false,
    sound: source.sound !== false
  }
}

/** GitHub logins are 1–39 chars of alphanumerics or single hyphens (not leading/trailing). */
const GITHUB_USERNAME_PATTERN = /^[a-zA-Z\d](?:[a-zA-Z\d]|-(?=[a-zA-Z\d])){0,38}$/

export function normalizeProfileSettings(settings: AppSettings): ProfileSettings | undefined {
  const raw = settings.profile
  if (raw == null || typeof raw !== 'object' || Array.isArray(raw)) {
    return undefined
  }
  const username = typeof raw.githubUsername === 'string' ? raw.githubUsername.trim() : ''
  if (!username || !GITHUB_USERNAME_PATTERN.test(username)) {
    return undefined
  }
  return { githubUsername: username }
}

export function normalizeVoiceSettings(settings: AppSettings): VoiceSettings | undefined {
  const raw = settings.voice
  if (raw == null || typeof raw !== 'object' || Array.isArray(raw)) return undefined
  const voice: VoiceSettings = {}
  const deviceId = typeof raw.deviceId === 'string' ? raw.deviceId.trim() : ''
  if (deviceId && !/[\u0000-\u001f]/.test(deviceId)) voice.deviceId = deviceId
  if (raw.chatGptTranscription === false) voice.chatGptTranscription = false
  if (typeof raw.transcriptionProvider === 'string' && raw.transcriptionProvider) voice.transcriptionProvider = raw.transcriptionProvider
  if (raw.alwaysShowLiveTranscription === true) voice.alwaysShowLiveTranscription = true
  return Object.keys(voice).length > 0 ? voice : undefined
}

function normalizeUiTheme(settings: AppSettings): UiTheme | undefined {
  const theme = settings.theme
  return theme === 'system' || theme === 'dark' || theme === 'light' ? theme : undefined
}

function normalizeAccentSetting(settings: AppSettings): string | undefined {
  return normalizeAccentHex(settings.accent) ?? undefined
}

function normalizeThemeSeedsSetting(settings: AppSettings): Record<ThemeVariant, ThemeSeedOverrides> | undefined {
  const seeds = normalizeThemeSeeds(settings.themeSeeds)
  const customized = Object.keys(seeds.dark).length > 0 || Object.keys(seeds.light).length > 0
  return customized ? seeds : undefined
}

function normalizeCodeFontSizeSetting(settings: AppSettings): number | undefined {
  return normalizeCodeFontSize(settings.codeFontSize) ?? undefined
}

function normalizeDiffMarkersSetting(settings: AppSettings): DiffMarkerMode | undefined {
  return settings.diffMarkers === 'sign' ? 'sign' : undefined
}

function normalizeReduceMotionSetting(settings: AppSettings): ReduceMotionMode | undefined {
  return settings.reduceMotion === 'on' || settings.reduceMotion === 'off' ? settings.reduceMotion : undefined
}

function normalizeComposerEffectsSetting(settings: AppSettings): ComposerEffectsMode | undefined {
  return settings.composerEffects === 'plain' ? 'plain' : undefined
}

function normalizeComposerTypingSetting(settings: AppSettings): ComposerTypingEffect | undefined {
  const effect = normalizeComposerTyping(settings.composerTyping)
  return effect === 'rhythm' ? undefined : effect
}

function normalizePointerCursorsSetting(settings: AppSettings): boolean | undefined {
  return normalizePointerCursors(settings.pointerCursors) || undefined
}

function normalizeInterfaceZoomSetting(settings: AppSettings): number | undefined {
  const zoom = normalizeInterfaceZoom(settings.interfaceZoom)
  return zoom === DEFAULT_INTERFACE_ZOOM ? undefined : zoom
}

function normalizeTranslucentSidebarSetting(settings: AppSettings): boolean | undefined {
  return settings.translucentSidebar === false ? false : undefined
}

function normalizeWelcomeBackdropSetting(settings: AppSettings): boolean | undefined {
  return normalizeWelcomeBackdrop(settings.welcomeBackdrop) || undefined
}

function normalizeNewTaskPromptSetting(settings: AppSettings): NewTaskPromptMode | undefined {
  return settings.newTaskPrompt === 'newThread' || settings.newTaskPrompt === 'here' ? settings.newTaskPrompt : undefined
}

function normalizeNewChatApprovalPolicy(settings: AppSettings): AppSettings['newChatApprovalPolicy'] {
  return settings.newChatApprovalPolicy === 'prompt' || settings.newChatApprovalPolicy === 'autoApprove'
    ? settings.newChatApprovalPolicy
    : undefined
}

function normalizeShowThinkingContent(settings: AppSettings): boolean | undefined {
  return typeof settings.showThinkingContent === 'boolean'
    ? settings.showThinkingContent
    : undefined
}

function normalizeProjectsSectionCollapsed(settings: AppSettings): boolean | undefined {
  return settings.projectsSectionCollapsed === true ? true : undefined
}

function normalizeChatsSectionCollapsed(settings: AppSettings): boolean | undefined {
  return settings.chatsSectionCollapsed === true ? true : undefined
}

function normalizeSummaryHidden(settings: AppSettings): boolean | undefined {
  return settings.summaryHidden === true ? true : undefined
}

function normalizeEnvironmentSetupTipDismissed(settings: AppSettings): boolean | undefined {
  return settings.environmentSetupTipDismissed === true ? true : undefined
}

function normalizeTimestamp(value: unknown): number | undefined {
  return typeof value === 'number' && Number.isFinite(value) && value > 0 ? Math.floor(value) : undefined
}

function normalizeSidebarThreadOrderSettings(settings: AppSettings): void {
  settings.recentsThreadSort = normalizeSidebarThreadSortMode(settings.recentsThreadSort, 'updated')
  settings.projectsThreadSort = normalizeSidebarThreadSortMode(settings.projectsThreadSort, 'updated')
  settings.pinnedThreadSort = normalizeSidebarThreadSortMode(settings.pinnedThreadSort, 'manual')
  settings.recentsShowProjects = settings.recentsShowProjects === true ? true : undefined
  settings.recentsThreadOrder = normalizeManualThreadOrder(settings.recentsThreadOrder)
  settings.pinnedThreadOrder = normalizeManualThreadOrder(settings.pinnedThreadOrder)
  settings.threadOrderByProject = normalizeThreadOrderByProject(settings.threadOrderByProject)
  settings.projectSort = normalizeSidebarThreadSortMode(settings.projectSort, 'manual')
  settings.projectOrder = normalizeProjectKeyList(settings.projectOrder)
  settings.collapsedProjectIds = normalizeProjectKeyList(settings.collapsedProjectIds)
  settings.foldedThreadIds = normalizeManualThreadOrder(settings.foldedThreadIds)
}

export function normalizeShowInMenuBar(settings: AppSettings): boolean | undefined {
  return typeof settings.showInMenuBar === 'boolean'
    ? settings.showInMenuBar
    : undefined
}

export function normalizeRemoteHostsSetting(settings: AppSettings): SshMachine[] | undefined {
  const hosts = normalizeSshMachines(settings.remoteHosts)
  return hosts.length > 0 ? hosts : undefined
}

const SATELLITE_ROUTE_MAX_AGE_MS = 30 * 24 * 60 * 60 * 1000
const SATELLITE_ROUTE_MAX_ENTRIES = 200
const CREATED_SATELLITE_INVITE_MAX_ENTRIES = 20

function satelliteRouteEntry(value: unknown): SatelliteThreadRoute | null {
  if (value == null || typeof value !== 'object' || Array.isArray(value)) return null
  const raw = value as Partial<SatelliteThreadRoute>
  const hostId = typeof raw.hostId === 'string' ? raw.hostId.trim() : ''
  const workspaceId = typeof raw.workspaceId === 'string' ? raw.workspaceId.trim() : ''
  const at = typeof raw.at === 'string' ? raw.at.trim() : ''
  if (!hostId || !workspaceId || !Number.isFinite(Date.parse(at))) return null
  return { hostId, workspaceId, at }
}

export function normalizeSatelliteRouteByThread(
  settings: AppSettings,
  now: number = Date.now()
): Record<string, SatelliteThreadRoute> | undefined {
  const raw = settings.satelliteRouteByThread
  if (raw == null || typeof raw !== 'object' || Array.isArray(raw)) return undefined

  const entries: Array<[string, SatelliteThreadRoute]> = []
  for (const [key, value] of Object.entries(raw)) {
    const trimmedKey = key.trim()
    if (!trimmedKey || !trimmedKey.includes('::')) continue
    const route = satelliteRouteEntry(value)
    if (!route || now - Date.parse(route.at) > SATELLITE_ROUTE_MAX_AGE_MS) continue
    entries.push([trimmedKey, route])
  }
  if (entries.length === 0) return undefined

  entries.sort((a, b) => Date.parse(b[1].at) - Date.parse(a[1].at))
  return Object.fromEntries(entries.slice(0, SATELLITE_ROUTE_MAX_ENTRIES))
}

export function normalizeTurnBookmarksByThread(settings: AppSettings): Record<string, string[]> | undefined {
  const raw = settings.turnBookmarksByThread
  if (raw == null || typeof raw !== 'object' || Array.isArray(raw)) return undefined

  const normalized: Record<string, string[]> = {}
  for (const [key, entryIds] of Object.entries(raw)) {
    const trimmedKey = key.trim()
    if (!trimmedKey.includes('::') || !Array.isArray(entryIds)) continue
    const ids = [...new Set(entryIds.flatMap((id) => (typeof id === 'string' && id.trim() ? [id.trim()] : [])))]
    if (ids.length > 0) normalized[trimmedKey] = ids
  }
  return Object.keys(normalized).length > 0 ? normalized : undefined
}

export function normalizeCreatedSatelliteInviteIds(
  settings: AppSettings,
  now: number = Date.now()
): CreatedSatelliteInvite[] | undefined {
  const raw = settings.createdSatelliteInviteIds
  if (!Array.isArray(raw)) return undefined

  const seen = new Set<string>()
  const normalized: CreatedSatelliteInvite[] = []
  for (const value of raw) {
    if (value == null || typeof value !== 'object' || Array.isArray(value)) continue
    const entry = value as Partial<CreatedSatelliteInvite>
    const inviteId = typeof entry.inviteId === 'string' ? entry.inviteId.trim() : ''
    const expiresAt = typeof entry.expiresAt === 'string' ? entry.expiresAt.trim() : ''
    const expiry = Date.parse(expiresAt)
    if (!inviteId || seen.has(inviteId) || !Number.isFinite(expiry) || expiry <= now) continue
    seen.add(inviteId)
    normalized.push({ inviteId, expiresAt })
  }
  return normalized.length > 0
    ? normalized.slice(-CREATED_SATELLITE_INVITE_MAX_ENTRIES)
    : undefined
}

function normalizeActiveRemoteStack(settings: AppSettings): ActiveRemoteStackSettings | undefined {
  const raw = settings.activeRemoteStack
  if (raw == null || typeof raw !== 'object' || Array.isArray(raw)) {
    return undefined
  }
  const hostId = typeof raw.hostId === 'string' ? raw.hostId.trim() : ''
  const stackId = typeof raw.stackId === 'string' ? raw.stackId.trim() : ''
  return hostId && stackId ? { hostId, stackId } : undefined
}

function normalizeActiveRemoteProject(settings: AppSettings): ActiveRemoteProjectSettings | undefined {
  const raw = settings.activeRemoteProject
  if (raw == null || typeof raw !== 'object' || Array.isArray(raw)) {
    return undefined
  }
  const machineId = typeof raw.machineId === 'string' ? raw.machineId.trim() : ''
  const projectId = typeof raw.projectId === 'string' ? raw.projectId.trim() : ''
  return machineId && projectId ? { machineId, projectId } : undefined
}

function normalizeActiveRemoteDevice(settings: AppSettings): ActiveRemoteDeviceSettings | undefined {
  const raw = settings.activeRemoteDevice
  if (raw == null || typeof raw !== 'object' || Array.isArray(raw)) {
    return undefined
  }
  const computerId = typeof raw.computerId === 'string' ? raw.computerId.trim() : ''
  const projectId = typeof raw.projectId === 'string' ? raw.projectId.trim() : ''
  return computerId && projectId ? { computerId, projectId } : undefined
}

function normalizePinnedSectionCollapsed(settings: AppSettings): boolean | undefined {
  return settings.pinnedSectionCollapsed === true ? true : undefined
}

function normalizeLastForegroundEntry(settings: AppSettings): LastForegroundEntry | undefined {
  const value = settings.lastForegroundEntry
  return value === 'workspace' || value === 'chats' || value === 'welcome'
    ? value
    : undefined
}

export function normalizePinnedThreadIdsByWorkspace(settings: AppSettings): Record<string, string[]> | undefined {
  const raw = settings.pinnedThreadIdsByWorkspace
  if (raw == null || typeof raw !== 'object' || Array.isArray(raw)) {
    return undefined
  }

  const normalized: Record<string, string[]> = {}
  for (const [workspacePath, threadIds] of Object.entries(raw)) {
    const trimmedWorkspacePath = workspacePath.trim()
    if (!trimmedWorkspacePath || !Array.isArray(threadIds)) continue
    const normalizedWorkspacePath = normalizeWorkspaceProjectKey(trimmedWorkspacePath)
    if (!normalizedWorkspacePath) continue

    const seen = new Set(normalized[normalizedWorkspacePath] ?? [])
    const ids: string[] = normalized[normalizedWorkspacePath] ? [...normalized[normalizedWorkspacePath]] : []
    for (const value of threadIds) {
      if (typeof value !== 'string') continue
      const id = value.trim()
      if (!id || /[\u0000-\u001f]/.test(id) || seen.has(id)) continue
      seen.add(id)
      ids.push(id)
    }

    if (ids.length > 0) {
      normalized[normalizedWorkspacePath] = ids
    }
  }

  return Object.keys(normalized).length > 0 ? normalized : undefined
}

export function normalizePinnedProjectIds(settings: AppSettings): string[] | undefined {
  const raw = settings.pinnedProjectIds
  if (!Array.isArray(raw)) return undefined

  const seen = new Set<string>()
  const normalized: string[] = []
  for (const value of raw) {
    if (typeof value !== 'string') continue
    const id = normalizeWorkspaceProjectKey(value)
    if (!id || seen.has(id)) continue
    seen.add(id)
    normalized.push(id)
  }
  return normalized.length > 0 ? normalized : undefined
}

function sanitizeSecondaryFolders(folders: unknown, primaryPath: string): string[] {
  if (!Array.isArray(folders)) return []
  const primaryKey = normalizeWorkspaceProjectKey(primaryPath)
  const seen = new Set<string>()
  const result: string[] = []
  for (const value of folders) {
    if (typeof value !== 'string') continue
    const trimmed = value.trim()
    if (!trimmed) continue
    const key = normalizeWorkspaceProjectKey(trimmed)
    if (!key || key === primaryKey || seen.has(key)) continue
    seen.add(key)
    result.push(trimmed)
  }
  return result
}

function toLocalProjectDetails(workspacePath: string, value: LocalProjectDetails): LocalProjectDetails | null {
  const name = typeof value.name === 'string' ? value.name.trim() : ''
  const primaryFolder = typeof value.primaryFolder === 'string' && value.primaryFolder.trim()
    ? normalize(value.primaryFolder.trim())
    : undefined
  const folders = sanitizeSecondaryFolders(value.secondaryFolders, primaryFolder ?? workspacePath)
  if (!name && !primaryFolder && folders.length === 0) return null
  return {
    ...(name ? { name } : {}),
    ...(primaryFolder ? { primaryFolder } : {}),
    ...(folders.length > 0 ? { secondaryFolders: folders } : {})
  }
}

function normalizeLocalProjectDetails(settings: AppSettings): Record<string, LocalProjectDetails> | undefined {
  const raw = settings.localProjectDetails
  if (!raw || typeof raw !== 'object') return undefined
  const result: Record<string, LocalProjectDetails> = {}
  for (const [path, value] of Object.entries(raw)) {
    const key = normalizeWorkspaceProjectKey(path)
    const details = key && value ? toLocalProjectDetails(key, value) : null
    if (details) result[key] = details
  }
  return Object.keys(result).length > 0 ? result : undefined
}

function getSettingsPath(): string {
  return join(app.getPath('userData'), 'settings.json')
}

export function loadSettings(): AppSettings {
  const filePath = getSettingsPath()
  const systemLocale = normalizeLocale(app.getLocale())
  try {
    if (existsSync(filePath)) {
      const raw = JSON.parse(readFileSync(filePath, 'utf8')) as AppSettings
      raw.composerTextDrafts = normalizeComposerTextDrafts(raw.composerTextDrafts)
      raw.lastForegroundEntry = normalizeLastForegroundEntry(raw)
      raw.startScreen = raw.startScreen === undefined ? undefined : normalizeStartScreenMode(raw.startScreen)
      raw.lastSessionTarget = normalizeLastSessionTarget(raw.lastSessionTarget)
      raw.binarySource = normalizeBinarySource(raw)
      raw.connectionMode = normalizeConnectionMode(raw)
      raw.openTargetPreferences = normalizeOpenTargetPreferences(raw.openTargetPreferences)
      raw.projectActionPreferences = normalizeProjectActionPreferences(raw.projectActionPreferences)
      raw.browserUse = normalizeBrowserUseSettings(raw)
      raw.linkPreferences = normalizeLinkPreferences(raw.linkPreferences)
      raw.computerUse = normalizeComputerUseSettings(raw)
      raw.browserMentions = normalizeBrowserMentions(raw.browserMentions)
      raw.notifications = normalizeNotificationSettings(raw)
      raw.pullRequestAutoFix = normalizePullRequestAutoFixSettings(raw.pullRequestAutoFix)
      raw.showThinkingContent = normalizeShowThinkingContent(raw)
      raw.newTaskPrompt = normalizeNewTaskPromptSetting(raw)
      raw.newChatApprovalPolicy = normalizeNewChatApprovalPolicy(raw)
      raw.visibleReasoningEfforts = normalizeVisibleReasoningEfforts(raw.visibleReasoningEfforts)
      raw.projectsSectionCollapsed = normalizeProjectsSectionCollapsed(raw)
      raw.pinnedSectionCollapsed = normalizePinnedSectionCollapsed(raw)
      raw.chatsSectionCollapsed = normalizeChatsSectionCollapsed(raw)
      raw.summaryHidden = normalizeSummaryHidden(raw)
      raw.environmentSetupTipDismissed = normalizeEnvironmentSetupTipDismissed(raw)
      raw.feedbackSurveyCooldownUntil = normalizeTimestamp(raw.feedbackSurveyCooldownUntil)
      raw.computerUseNoticeSeen = raw.computerUseNoticeSeen === true ? true : undefined
      raw.browserExtensionSuggestionMutedUntil = normalizeTimestamp(raw.browserExtensionSuggestionMutedUntil)
      raw.browserExtensionBannerDismissed = raw.browserExtensionBannerDismissed === true ? true : undefined
      raw.featureGuides = raw.featureGuides === undefined ? undefined : normalizeFeatureGuides(raw.featureGuides)
      raw.chatsFolder = normalizeChatsFolderSetting(raw.chatsFolder)
      raw.chatsFolderHistory = rememberChatsFolder(raw.chatsFolderHistory, raw.chatsFolder)
      normalizeSidebarThreadOrderSettings(raw)
      raw.sidebarDestinationPins = normalizeSidebarDestinationPins(raw.sidebarDestinationPins)
      raw.showInMenuBar = normalizeShowInMenuBar(raw)
      raw.theme = normalizeUiTheme(raw)
      raw.accent = normalizeAccentSetting(raw)
      raw.themeSeeds = normalizeThemeSeedsSetting(raw)
      raw.codeFontSize = normalizeCodeFontSizeSetting(raw)
      raw.diffMarkers = normalizeDiffMarkersSetting(raw)
      raw.reduceMotion = normalizeReduceMotionSetting(raw)
      raw.composerEffects = normalizeComposerEffectsSetting(raw)
      raw.composerTyping = normalizeComposerTypingSetting(raw)
      raw.pointerCursors = normalizePointerCursorsSetting(raw)
      raw.interfaceZoom = normalizeInterfaceZoomSetting(raw)
      raw.translucentSidebar = normalizeTranslucentSidebarSetting(raw)
      raw.welcomeBackdrop = normalizeWelcomeBackdropSetting(raw)
      raw.profile = normalizeProfileSettings(raw)
      raw.voice = normalizeVoiceSettings(raw)
      raw.pinnedThreadIdsByWorkspace = normalizePinnedThreadIdsByWorkspace(raw)
      raw.pinnedProjectIds = normalizePinnedProjectIds(raw)
      if (!Array.isArray(raw.hiddenExternalProjectIds)) delete raw.hiddenExternalProjectIds
      raw.projectAppearances = normalizeProjectAppearances(raw.projectAppearances)
      raw.sidebarSections = normalizeSidebarSections(raw.sidebarSections)
      raw.newTabShortcuts = normalizeNewTabShortcuts(raw.newTabShortcuts)
      raw.localProjectDetails = normalizeLocalProjectDetails(raw)
      raw.remoteHosts = normalizeRemoteHostsSetting(raw)
      raw.satelliteRouteByThread = normalizeSatelliteRouteByThread(raw)
      raw.turnBookmarksByThread = normalizeTurnBookmarksByThread(raw)
      raw.createdSatelliteInviteIds = normalizeCreatedSatelliteInviteIds(raw)
      raw.activeRemoteStack = normalizeActiveRemoteStack(raw)
      raw.activeRemoteProject = normalizeActiveRemoteProject(raw)
      raw.activeRemoteDevice = normalizeActiveRemoteDevice(raw)
      raw.pet = normalizePetSetting(raw.pet)
      if (raw.locale !== undefined) {
        raw.locale = normalizeLocale(raw.locale)
      } else {
        raw.locale = systemLocale
      }
      return raw
    }
  } catch {
  }
  return { locale: systemLocale }
}

function normalizeConnectionMode(settings: AppSettings): ConnectionMode | undefined {
  return settings.connectionMode === 'remote' ? 'remote' : 'local'
}

export function saveSettings(settings: AppSettings): void {
  const filePath = getSettingsPath()
  try {
    const dir = join(filePath, '..')
    if (!existsSync(dir)) mkdirSync(dir, { recursive: true })
    settings.binarySource = normalizeBinarySource(settings)
    settings.lastForegroundEntry = normalizeLastForegroundEntry(settings)
    settings.startScreen = settings.startScreen === undefined ? undefined : normalizeStartScreenMode(settings.startScreen)
    settings.lastSessionTarget = normalizeLastSessionTarget(settings.lastSessionTarget)
    settings.connectionMode = normalizeConnectionMode(settings)
    settings.openTargetPreferences = normalizeOpenTargetPreferences(settings.openTargetPreferences)
    settings.projectActionPreferences = normalizeProjectActionPreferences(settings.projectActionPreferences)
    settings.browserUse = normalizeBrowserUseSettings(settings)
    settings.linkPreferences = normalizeLinkPreferences(settings.linkPreferences)
    settings.computerUse = normalizeComputerUseSettings(settings)
    settings.browserMentions = normalizeBrowserMentions(settings.browserMentions)
    settings.notifications = normalizeNotificationSettings(settings)
    settings.pullRequestAutoFix = normalizePullRequestAutoFixSettings(settings.pullRequestAutoFix)
    settings.showThinkingContent = normalizeShowThinkingContent(settings)
    settings.newTaskPrompt = normalizeNewTaskPromptSetting(settings)
    settings.newChatApprovalPolicy = normalizeNewChatApprovalPolicy(settings)
    settings.visibleReasoningEfforts = normalizeVisibleReasoningEfforts(settings.visibleReasoningEfforts)
    settings.projectsSectionCollapsed = normalizeProjectsSectionCollapsed(settings)
    settings.pinnedSectionCollapsed = normalizePinnedSectionCollapsed(settings)
    settings.chatsSectionCollapsed = normalizeChatsSectionCollapsed(settings)
    settings.summaryHidden = normalizeSummaryHidden(settings)
    settings.environmentSetupTipDismissed = normalizeEnvironmentSetupTipDismissed(settings)
    settings.feedbackSurveyCooldownUntil = normalizeTimestamp(settings.feedbackSurveyCooldownUntil)
    settings.browserExtensionSuggestionMutedUntil = normalizeTimestamp(settings.browserExtensionSuggestionMutedUntil)
    settings.featureGuides = settings.featureGuides === undefined ? undefined : normalizeFeatureGuides(settings.featureGuides)
    settings.chatsFolder = normalizeChatsFolderSetting(settings.chatsFolder)
    settings.chatsFolderHistory = rememberChatsFolder(settings.chatsFolderHistory, settings.chatsFolder)
    normalizeSidebarThreadOrderSettings(settings)
    settings.sidebarDestinationPins = normalizeSidebarDestinationPins(settings.sidebarDestinationPins)
    settings.showInMenuBar = normalizeShowInMenuBar(settings)
    settings.theme = normalizeUiTheme(settings)
    settings.accent = normalizeAccentSetting(settings)
    settings.themeSeeds = normalizeThemeSeedsSetting(settings)
    settings.codeFontSize = normalizeCodeFontSizeSetting(settings)
    settings.diffMarkers = normalizeDiffMarkersSetting(settings)
    settings.reduceMotion = normalizeReduceMotionSetting(settings)
    settings.composerEffects = normalizeComposerEffectsSetting(settings)
    settings.composerTyping = normalizeComposerTypingSetting(settings)
    settings.pointerCursors = normalizePointerCursorsSetting(settings)
    settings.interfaceZoom = normalizeInterfaceZoomSetting(settings)
    settings.translucentSidebar = normalizeTranslucentSidebarSetting(settings)
    settings.welcomeBackdrop = normalizeWelcomeBackdropSetting(settings)
    settings.profile = normalizeProfileSettings(settings)
    settings.voice = normalizeVoiceSettings(settings)
    settings.pinnedThreadIdsByWorkspace = normalizePinnedThreadIdsByWorkspace(settings)
    settings.pinnedProjectIds = normalizePinnedProjectIds(settings)
    settings.projectAppearances = normalizeProjectAppearances(settings.projectAppearances)
    settings.sidebarSections = normalizeSidebarSections(settings.sidebarSections)
    settings.newTabShortcuts = normalizeNewTabShortcuts(settings.newTabShortcuts)
    settings.localProjectDetails = normalizeLocalProjectDetails(settings)
    settings.remoteHosts = normalizeRemoteHostsSetting(settings)
    settings.satelliteRouteByThread = normalizeSatelliteRouteByThread(settings)
    settings.turnBookmarksByThread = normalizeTurnBookmarksByThread(settings)
    settings.createdSatelliteInviteIds = normalizeCreatedSatelliteInviteIds(settings)
    settings.pet = normalizePetSetting(settings.pet)
    settings.activeRemoteStack = normalizeActiveRemoteStack(settings)
    settings.activeRemoteProject = normalizeActiveRemoteProject(settings)
    settings.activeRemoteDevice = normalizeActiveRemoteDevice(settings)
    writeFileSync(filePath, JSON.stringify(settings, null, 2), 'utf8')
  } catch {
  }
}

export function getLocalProjectDetails(settings: AppSettings, path: string): LocalProjectDetails | undefined {
  return settings.localProjectDetails?.[normalizeWorkspaceProjectKey(path)]
}

export function saveLocalProjectDetails(
  settings: AppSettings,
  params: {
    projectPath?: string
    primaryFolder: string
    secondaryFolders: string[]
    name?: string
  }
): string {
  const primaryFolder = normalize(params.primaryFolder.trim())
  const workspacePath = normalize(params.projectPath?.trim() || primaryFolder)
  const projectKey = normalizeWorkspaceProjectKey(workspacePath)
  const name = params.name?.trim()
  const secondaryFolders = sanitizeSecondaryFolders(params.secondaryFolders, primaryFolder).map(normalize)
  settings.localProjectDetails = {
    ...settings.localProjectDetails,
    [projectKey]: {
      primaryFolder,
      ...(name ? { name } : {}),
      ...(secondaryFolders.length > 0 ? { secondaryFolders } : {})
    }
  }
  return workspacePath
}

export function forgetLocalProject(settings: AppSettings, path: string): void {
  const allDetails = { ...settings.localProjectDetails }
  delete allDetails[normalizeWorkspaceProjectKey(path)]
  settings.localProjectDetails = Object.keys(allDetails).length > 0 ? allDetails : undefined
  settings.pinnedProjectIds = settings.pinnedProjectIds?.filter((projectId) => !sameWorkspaceProjectKey(projectId, path))
  if (settings.projectAppearances) {
    const appearances = { ...settings.projectAppearances }
    delete appearances[normalizeWorkspaceProjectKey(path)]
    settings.projectAppearances = Object.keys(appearances).length > 0 ? appearances : undefined
  }
  settings.sidebarSections = forgetProjectInSidebarSections(settings.sidebarSections, path)
}
