import type { AppServerConnectionSource } from '../appServerBoundary'
import type { FileAnnotationLocation, FileAnnotationTargetKind } from '../composerContext'

export type ViewerKind = 'newTab' | 'files' | 'file' | 'image' | 'browser' | 'terminal' | 'workflow' | 'automation' | 'sideChat'
export type * from './browserFeedback'

export type ViewerContentClass = 'text' | 'image' | 'pdf' | 'spreadsheet' | 'presentation' | 'video' | 'audio' | 'unsupported'

/** A target a viewer scrolls to and selects once; `revision` distinguishes repeated requests. */
export interface FileRevealRequest {
  targetKind: FileAnnotationTargetKind
  location: FileAnnotationLocation
  revision: number
}

export interface FileNavigationHint {
  line?: number
  endLine?: number
  column?: number
  fragment?: string
  query?: string
  source?: boolean
}

interface ViewerTabBase {
  id: string
  kind: ViewerKind
  label: string
  errorMessage?: string
}

export interface NewTabViewerTab extends ViewerTabBase {
  kind: 'newTab'
  draft?: string
}

export interface FilesViewerTab extends ViewerTabBase {
  kind: 'files'
}

export interface FileViewerTab extends ViewerTabBase {
  kind: 'file'
  /** Normalized absolute path (realpath-resolved by main). */
  absolutePath: string
  relativePath: string
  contentClass: ViewerContentClass
  sizeBytes?: number
  restore?: 'none' | 'required'
  navigationHint?: FileNavigationHint
  /** Increments for explicit opens, even when the target position is unchanged. */
  navigationRevision?: number
  pendingReveal?: FileRevealRequest
  wordWrap?: boolean
}

export interface ViewerImage {
  key: string
  src: string
  title?: string
  address?: string
  localPath?: string
  scope?: { source?: AppServerConnectionSource; workspacePath?: string }
}

export interface ImageViewerTab extends ViewerTabBase {
  kind: 'image'
  image: ViewerImage
}

export type BrowserRestoreIntent = 'none' | 'required'

export interface BrowserLoadError {
  url: string
  message: string
}

export interface BrowserViewerTab extends ViewerTabBase {
  kind: 'browser'
  target: string
  currentUrl: string
  title?: string
  faviconDataUrl?: string
  loading: boolean
  canGoBack: boolean
  canGoForward: boolean
  crashed?: boolean
  loadError?: BrowserLoadError
  blockedMessage?: string
  downloadMessage?: string
  automationActive?: boolean
  automationSessionName?: string
  lastAutomationAction?: string
  browserStorageId?: string
  restore?: BrowserRestoreIntent
  projectKey?: string
  suspended?: boolean
  audible?: boolean
  audioMuted?: boolean
}

export interface TerminalExitState {
  code: number | null
  signal: number | null
}

export interface TerminalViewerTab extends ViewerTabBase {
  kind: 'terminal'
  cwd: string
  title?: string
  /** A command waiting to restart this tab's shell; `nonce` distinguishes repeated runs. */
  pendingRun?: { command: string; env?: Record<string, string>; nonce: number }
  shell?: string
  pid?: number
  exited?: TerminalExitState
  hasStarted: boolean
}

export interface WorkflowViewerTab extends ViewerTabBase {
  kind: 'workflow'
  threadId: string
  runId: string
}

export interface AutomationViewerTab extends ViewerTabBase {
  kind: 'automation'
  threadId: string
  automationId: string
}

export interface SideChatViewerTab extends ViewerTabBase {
  kind: 'sideChat'
  threadId: string
  sideChatKey: string
}

export type ViewerTab =
  | NewTabViewerTab
  | FilesViewerTab
  | FileViewerTab
  | ImageViewerTab
  | BrowserViewerTab
  | TerminalViewerTab
  | WorkflowViewerTab
  | AutomationViewerTab
  | SideChatViewerTab

export interface PerThreadViewerState {
  tabs: ViewerTab[]
  activeTabId: string | null
}

export interface ClassifyResult {
  contentClass: ViewerContentClass
  mime: string
  sizeBytes: number
  mtimeMs: number
}

export interface ReadTextResult {
  text: string
  truncated: boolean
  encoding: string
  sizeBytes: number
  mtimeMs: number
  hasUtf8Bom: boolean
  lineEnding: 'lf' | 'crlf' | 'cr'
  readOnlyReason?: 'large-file'
}

export interface ListFilesParams {
  workspacePath: string
  query: string
  limit: number
}

export interface ClassifyParams {
  absolutePath: string
}

export interface SaveCopyAsParams {
  absolutePath: string
}

export type ViewerFileOwner = { kind: 'local' } | { kind: 'remote'; connectionKey: string }

export interface ReadTextParams {
  absolutePath: string
  limitBytes?: number
  owner?: ViewerFileOwner
}

export interface ReadPdfParams {
  absolutePath: string
}

export interface WatchTextParams {
  absolutePath: string
  owner?: ViewerFileOwner
}

export interface WriteTextParams {
  absolutePath: string
  owner?: ViewerFileOwner
  text: string
  expectedMtimeMs: number
  hasUtf8Bom: boolean
  lineEnding: 'lf' | 'crlf' | 'cr'
}

export type WriteTextResult =
  | { outcome: 'saved'; mtimeMs: number; sizeBytes: number }
  | { outcome: 'conflict'; current: ReadTextResult }

export interface TextFileChangedPayload {
  absolutePath: string
  mtimeMs: number
  sizeBytes: number
}

export interface DirEntryWire {
  name: string
  /** Workspace-relative POSIX path (forward slashes). */
  relativePath: string
  absolutePath: string
  isDir: boolean
}

export interface ListDirParams {
  /** Absolute directory to list. Defaults to the workspace root when omitted. */
  dirPath?: string
  rootPath?: string
}

export interface ListDirResult {
  dirPath: string
  /** Immediate children, directories first then files, each alpha-sorted. */
  entries: DirEntryWire[]
}

export interface BrowserCreateParams {
  tabId: string
  threadId?: string
  workspacePath: string
  initialUrl?: string
}

export interface BrowserNavigateParams {
  tabId: string
  url: string
}

export interface BrowserBoundsParams {
  tabId: string
  x: number
  y: number
  width: number
  height: number
}

export interface TerminalCreateParams {
  tabId: string
  threadId: string
  workspacePath: string
  cols: number
  rows: number
}

export interface TerminalWriteParams {
  tabId: string
  data: string
}

export interface TerminalResizeParams {
  tabId: string
  cols: number
  rows: number
}

export interface TerminalAttachParams {
  tabId: string
}

export interface TerminalDisposeParams {
  tabId: string
}

export interface TerminalAttachResult {
  tabId: string
  pid: number
  shell: string
  cwd: string
  buffer: string
  exited?: TerminalExitState
}

export interface TerminalCreateResult {
  tabId: string
  pid: number
  shell: string
  cwd: string
}

export type BrowsingDataType = 'siteData' | 'cache' | 'history' | 'downloads'

export type BrowserEventType =
  | 'did-start-loading'
  | 'did-stop-loading'
  | 'did-navigate'
  | 'did-fail-load'
  | 'page-title-updated'
  | 'page-favicon-updated'
  | 'blocked-navigation'
  | 'download-blocked'
  | 'request-new-tab'
  | 'request-show'
  | 'request-hide'
  | 'crashed'
  | 'update-history-flags'
  | 'external-handoff'
  | 'automation-started'
  | 'automation-updated'
  | 'automation-stopped'
  | 'suspended'
  | 'restored'
  | 'audio-changed'

export interface BrowserEventPayload {
  tabId: string
  threadId?: string
  projectKey?: string
  browserStorageId?: string
  suspended?: boolean
  type: BrowserEventType
  url?: string
  title?: string
  faviconDataUrl?: string
  canGoBack?: boolean
  canGoForward?: boolean
  message?: string
  errorCode?: number
  errorDescription?: string
  validatedURL?: string
  finalURL?: string
  isMainFrame?: boolean
  automationActive?: boolean
  sessionName?: string
  action?: string
  audible?: boolean
  audioMuted?: boolean
}

export const BROWSER_USE_OPEN_CHANNEL = 'viewer:browser:open'

export interface BrowserUseOpenPayload {
  threadId: string
  tabId: string
  projectKey?: string
  browserStorageId?: string
  initialUrl: string
  title?: string
  focusMode: 'first-open' | 'none'
  reuseByUrl?: boolean
}

export interface BrowserRestoreResult {
  tabId: string
  browserStorageId: string
  status: 'already-live' | 'snapshot-ready' | 'missing' | 'owned-by-another-window'
  suspended?: boolean
  currentUrl?: string
  title?: string
  faviconDataUrl?: string
  canGoBack?: boolean
  canGoForward?: boolean
}

export interface BrowserUseClosePayload {
  threadId: string
  tabId: string
}

export type BrowserUseApprovalResponseAction = 'allowOnce' | 'allowDomain' | 'blockDomain' | 'deny'

export interface BrowserUseApprovalRequestPayload {
  requestId: string
  threadId: string
  tabId: string
  url: string
  domain: string
  sessionName?: string
}

export interface BrowserUseApprovalResponsePayload {
  requestId: string
  action: BrowserUseApprovalResponseAction
}

export type TerminalEventType = 'data' | 'exit'

export interface TerminalDataEventPayload {
  tabId: string
  type: 'data'
  data: string
}

export interface TerminalExitEventPayload {
  tabId: string
  type: 'exit'
  code: number | null
  signal: number | null
}

export type TerminalEventPayload = TerminalDataEventPayload | TerminalExitEventPayload

export interface ViewerProjectScope {
  workspacePath: string
  projectKey: string
}
