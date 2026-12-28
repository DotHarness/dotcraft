import { BrowserWindow, dialog, type WebContents } from 'electron'
import type { WindowIpcMain } from './windowIpc'
import type { ViewerBrowserManager } from './viewerBrowser'
import { BrowserPageControls } from './browserPageControls'
import { capturePageReference } from './browserPageSelection'
import type { BrowserContextLabels, BrowserFeedbackEvent, BrowserPageSize, BrowserSelectRequest } from '../shared/viewer/browserFeedback'

export const BROWSER_FEEDBACK_CHANNELS = [
  'viewer:browser:feedback-enable', 'viewer:browser:downloads', 'viewer:browser:download-cancel',
  'viewer:browser:download-remove', 'viewer:browser:download-location', 'viewer:browser:download-location-change',
  'viewer:browser:download-open', 'viewer:browser:find', 'viewer:browser:find-close',
  'viewer:browser:zoom', 'viewer:browser:select', 'viewer:browser:selection-cancel', 'viewer:browser:inspect',
  'viewer:browser:screenshot', 'viewer:browser:print', 'viewer:browser:device',
  'viewer:browser:history', 'viewer:browser:history-suggest', 'viewer:browser:history-remove'
] as const

export function registerBrowserFeedbackIpc(manager: ViewerBrowserManager, ipc: WindowIpcMain): void {
  const controls = new WeakMap<WebContents, BrowserPageControls>()
  const contextLabels = new WeakMap<WebContents, BrowserContextLabels>()
  function windowOf(sender: WebContents): BrowserWindow {
    const win = BrowserWindow.fromWebContents(sender)
    if (!win || win.isDestroyed()) throw new Error('Browser window not available.')
    return win
  }
  function target(sender: WebContents, tabId: string) {
    return manager.feedbackTarget(windowOf(sender), tabId)
  }
  function emit(sender: WebContents, event: BrowserFeedbackEvent): void {
    if (!sender.isDestroyed()) sender.send('viewer:browser:feedback', event)
  }
  function control(sender: WebContents, tabId: string): BrowserPageControls {
    const { page } = target(sender, tabId)
    let value = controls.get(page)
    if (!value) {
      value = new BrowserPageControls(page, tabId, (event) => emit(sender, event))
      controls.set(page, value)
    }
    return value
  }
  ipc.handle('viewer:browser:feedback-enable', (event, params: { tabId: string; labels: BrowserContextLabels }) => {
    const origin = target(event.sender, params.tabId)
    const value = control(event.sender, params.tabId)
    const previousLabels = contextLabels.get(origin.page)
    if (previousLabels) Object.assign(previousLabels, params.labels)
    else {
      value.enableContextMenu(params.labels, (url) => event.sender.send('viewer:browser:event', {
        type: 'request-new-tab', tabId: params.tabId, threadId: origin.threadId, url
      }), () => {
        void capturePageReference(origin.page, { tabId: origin.tabId, threadId: origin.threadId }, 'text')
          .then(reference => { if (reference) emit(event.sender, { type: 'selection', reference }) })
          .catch(error => emit(event.sender, { type: 'error', tabId: params.tabId, message: String(error instanceof Error ? error.message : error) }))
      })
      contextLabels.set(origin.page, params.labels)
    }
    return {
      find: value.snapshot(),
      zoomPercent: Math.round(origin.page.getZoomFactor() * 100),
      device: manager.deviceState(windowOf(event.sender), params.tabId)
    }
  })
  ipc.handle('viewer:browser:inspect', (event, params: { tabId: string }) => target(event.sender, params.tabId).page.openDevTools({ mode: 'detach' }))
  ipc.handle('viewer:browser:downloads', () => manager.userDownloads().snapshot())
  ipc.handle('viewer:browser:download-remove', (_event, params: { id?: string }) => manager.userDownloads().remove(params.id))
  ipc.handle('viewer:browser:download-location', () => manager.userDownloads().location())
  ipc.handle('viewer:browser:download-location-change', async event => {
    const win = windowOf(event.sender)
    const downloads = manager.userDownloads()
    const result = await dialog.showOpenDialog(win, { defaultPath: downloads.location(), properties: ['openDirectory', 'createDirectory'] })
    if (!result.canceled && result.filePaths[0]) downloads.setLocation(result.filePaths[0])
    return downloads.location()
  })
  ipc.handle('viewer:browser:device', (event, params: { tabId: string; size: BrowserPageSize | null }) =>
    manager.setDeviceSize(windowOf(event.sender), params))
  ipc.handle('viewer:browser:history', () => manager.history().list())
  ipc.handle('viewer:browser:history-suggest', (_event, params: { query: string; limit: number }) =>
    manager.history().suggest(params.query, params.limit))
  ipc.handle('viewer:browser:history-remove', (_event, params?: { id: string } | { url: string }) => manager.history().remove(params))
  ipc.handle('viewer:browser:download-cancel', (_event, params: { id: string }) => manager.userDownloads().cancel(params.id))
  ipc.handle('viewer:browser:download-open', (_event, params: { id: string }) => manager.userDownloads().open(params.id))
  ipc.handle('viewer:browser:find', (event, params: { tabId: string; query: string; direction?: 'next' | 'previous' }) =>
    control(event.sender, params.tabId).find(params.query, params.direction))
  ipc.handle('viewer:browser:find-close', (event, params: { tabId: string; restoreFocus?: boolean }) => {
    control(event.sender, params.tabId).close()
    if (params.restoreFocus !== false) target(event.sender, params.tabId).page.focus()
  })
  ipc.handle('viewer:browser:zoom', (event, params: { tabId: string; action: 'in' | 'out' | 'reset' }) =>
    control(event.sender, params.tabId).zoom(params.action))
  ipc.handle('viewer:browser:screenshot', (event, params: { tabId: string }) => control(event.sender, params.tabId).copyScreenshot())
  ipc.handle('viewer:browser:print', (event, params: { tabId: string }) => control(event.sender, params.tabId).print())
  ipc.handle('viewer:browser:select', async (event, params: BrowserSelectRequest) => {
    const origin = target(event.sender, params.tabId)
    const reference = await capturePageReference(origin.page, { tabId: origin.tabId, threadId: origin.threadId }, params.kind, params.accent)
    if (reference) emit(event.sender, { type: 'selection', reference })
    return reference
  })
  ipc.handle('viewer:browser:selection-cancel', (event, params: { tabId: string }) =>
    target(event.sender, params.tabId).page.executeJavaScript('window.__dotcraftCancelSelection?.()'))
}
