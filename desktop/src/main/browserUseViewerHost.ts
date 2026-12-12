import type { BrowserWindow } from 'electron'
import type { ViewportSize } from './browserUseViewport'

export interface BrowserUseViewerHost {
  setCaptureSurface(win: BrowserWindow, tabId: string, size: { width: number; height: number } | null): void
  createAutomationTab(win: BrowserWindow, params: {
    tabId: string
    threadId?: string
    workspacePath: string
    projectKey?: string
    initialUrl?: string
    sessionUrl?: string
    allowFileScheme?: boolean
    temporary?: boolean
    sessionName?: string
  }): unknown
  getTabWebContents(win: BrowserWindow, tabId: string): Electron.WebContents | null
  ensureTabWebContents(win: BrowserWindow, tabId: string): Promise<Electron.WebContents>
  listAutomationTargetTabs(win: BrowserWindow, threadId: string, projectKey?: string): Array<{ tabId: string; currentUrl: string; title: string; loading: boolean }>
  loadAutomationUrl(win: BrowserWindow, params: { tabId: string; url: string }): Promise<void>
  destroyTab(win: BrowserWindow, tabId: string): void
  snapshotState(win: BrowserWindow, tabId: string): {
    tabId: string
    browserStorageId?: string
    projectKey?: string
    currentUrl: string
    title: string
    loading: boolean
  } | null
  setAutomationState(win: BrowserWindow, params: {
    tabId: string
    threadId?: string
    active: boolean
    release?: boolean
    sessionName?: string
    action?: string
    label?: string
  }): void
  clearCursorLabel(win: BrowserWindow, params: { tabId: string; label: string }): void
  setViewport(win: BrowserWindow, params: { tabId: string; viewport: ViewportSize | undefined }): void
  getLayoutSize(win: BrowserWindow, tabId: string): ViewportSize
  isVisible(win: BrowserWindow, tabId: string): boolean
  requestVisibility?(win: BrowserWindow, params: { tabId: string; visible: boolean }): void
  moveMouse(win: BrowserWindow, params: { tabId: string; x: number; y: number; waitForArrival?: boolean }): Promise<void>
}
