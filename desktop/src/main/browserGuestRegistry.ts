import { session, webContents, type BrowserWindow, type WebContents } from 'electron'
import { randomUUID } from 'node:crypto'
import { BROWSER_GUEST_BOOTSTRAP_PREFIX } from '../shared/viewer/browserHost'
import type { BrowserHostDescriptor, BrowserHostEvent } from '../shared/viewer/browserHost'
import { applyEmbeddedBrowserSecurity } from './browserSecurity'
import { BrowserAutomationCursors } from './browserAutomationCursor'
import { isAutomationInput } from './browserAutomationInput'
import { browserFocusIsolation } from './browserFocusIsolation'

interface GuestEntry {
  descriptor: BrowserHostDescriptor
  ready: Promise<WebContents>
  resolve: (page: WebContents) => void
  reject: (error: Error) => void
  timer: ReturnType<typeof setTimeout>
  page?: WebContents
  viewInstanceId?: number
}

interface AttachedWebContents extends WebContents {
  // Electron assigns this id before emitting did-attach-webview.
  viewInstanceId?: number
}

export class BrowserGuestRegistry {
  private windows = new Map<number, Map<string, GuestEntry>>()
  private captureThrottling = new Map<number, boolean>()
  readonly cursors = new BrowserAutomationCursors({
    get: (win, tabId) => this.windows.get(win.id)?.get(tabId)?.descriptor,
    update: (win, tabId, changes) => this.update(win, tabId, changes)
  })

  attachWindow(win: BrowserWindow): void {
    win.webContents.on('will-attach-webview', (event, preferences, params) => {
      applyEmbeddedBrowserSecurity(preferences)
      if (!params.src?.startsWith(BROWSER_GUEST_BOOTSTRAP_PREFIX)) return
      const token = params.src.slice(BROWSER_GUEST_BOOTSTRAP_PREFIX.length)
      const entry = [...this.windows.get(win.id)?.values() ?? []].find(item => item.descriptor.bootstrapToken === token)
      const instanceId = Number(params.instanceId)
      if (!entry || entry.page || entry.viewInstanceId !== undefined || !Number.isInteger(instanceId) || params.partition !== entry.descriptor.partition) {
        event.preventDefault()
        return
      }
      entry.viewInstanceId = instanceId
      // Native history restoration requires a guest that has never loaded a page.
      params.src = ''
    })
    win.webContents.on('did-attach-webview', (_event, page) => {
      const instanceId = (page as AttachedWebContents).viewInstanceId
      if (instanceId === undefined) return
      const entry = [...this.windows.get(win.id)?.values() ?? []].find(item => item.viewInstanceId === instanceId)
      if (!entry) return
      this.bind(win, entry.descriptor.tabId, page.id)
    })
    win.once('closed', () => this.clear(win))
  }

  request(win: BrowserWindow, tabId: string, partition: string, automation = false): Promise<WebContents> {
    let entries = this.windows.get(win.id)
    if (!entries) this.windows.set(win.id, entries = new Map())
    const previous = entries.get(tabId)
    if (previous) return previous.ready
    let resolve!: GuestEntry['resolve']
    let reject!: GuestEntry['reject']
    const ready = new Promise<WebContents>((accept, fail) => { resolve = accept; reject = fail })
    const descriptor: BrowserHostDescriptor = {
      tabId, bootstrapToken: randomUUID(), partition, visible: false, automation,
      bounds: { x: 0, y: 0, width: 1280, height: 720 }
    }
    const timer = setTimeout(() => this.remove(win, tabId, 'Browser guest did not become ready.'), 30_000)
    entries.set(tabId, { descriptor, ready, resolve, reject, timer })
    this.emit(win, { type: 'update', host: descriptor })
    return ready
  }

  bind(win: BrowserWindow, tabId: string, id: number): void {
    const entry = this.windows.get(win.id)?.get(tabId)
    const page = webContents.fromId(id)
    if (!entry || !page || page.isDestroyed() || page.hostWebContents !== win.webContents ||
        page.session !== session.fromPartition(entry.descriptor.partition)) {
      throw new Error('Browser guest does not belong to this tab host.')
    }
    if (entry.page) {
      if (entry.page !== page) throw new Error('Browser tab already has a guest.')
      return
    }
    entry.page = page
    this.syncActivity(entry)
    clearTimeout(entry.timer)
    page.on('before-mouse-event', (_event, mouse) => {
      if (mouse.type === 'mouseDown') {
        this.emit(win, { type: 'pointer-down', tabId, source: isAutomationInput(page) ? 'automation' : 'user' })
      }
    })
    page.once('destroyed', () => {
      if (this.windows.get(win.id)?.get(tabId) === entry) this.remove(win, tabId, 'Browser page closed.')
    })
    entry.resolve(page)
  }

  layoutSize(win: BrowserWindow, tabId: string): { width: number; height: number } | undefined {
    const descriptor = this.windows.get(win.id)?.get(tabId)?.descriptor
    if (!descriptor) return undefined
    const { width, height } = descriptor.viewport ?? descriptor.bounds
    return { width, height }
  }

  isVisible(win: BrowserWindow, tabId: string): boolean {
    return !win.isDestroyed() && win.isVisible() && !win.isMinimized() &&
      this.windows.get(win.id)?.get(tabId)?.descriptor.visible === true
  }

  list(win: BrowserWindow): BrowserHostDescriptor[] {
    return [...this.windows.get(win.id)?.values() ?? []].map(entry => entry.descriptor)
  }

  update(win: BrowserWindow, tabId: string, changes: Partial<BrowserHostDescriptor>): void {
    const entry = this.windows.get(win.id)?.get(tabId)
    if (!entry) return
    entry.descriptor = { ...entry.descriptor, ...changes }
    this.syncActivity(entry)
    this.syncCaptureThrottling(win)
    this.emit(win, { type: 'update', host: entry.descriptor })
  }

  hasCaptureSurface(win: BrowserWindow, tabId: string): boolean {
    return this.windows.get(win.id)?.get(tabId)?.descriptor.captureSurfaceSize !== undefined
  }

  setCaptureSurface(win: BrowserWindow, tabId: string, size: { width: number; height: number } | null): void {
    this.update(win, tabId, { captureSurfaceSize: size ?? undefined })
  }

  private syncActivity(entry: GuestEntry): void {
    const { visible, automation, captureSurfaceSize } = entry.descriptor
    if (entry.page && !entry.page.isDestroyed()) {
      entry.page.setBackgroundThrottling(!(visible || automation || captureSurfaceSize))
      if (!automation) browserFocusIsolation.release(entry.page)
    }
  }

  private syncCaptureThrottling(win: BrowserWindow): void {
    const capturing = [...this.windows.get(win.id)?.values() ?? []].some(entry => entry.descriptor.captureSurfaceSize)
    if (win.isDestroyed() || win.webContents.isDestroyed()) {
      this.captureThrottling.delete(win.id)
    } else if (capturing && !this.captureThrottling.has(win.id)) {
      this.captureThrottling.set(win.id, win.webContents.getBackgroundThrottling())
      win.webContents.setBackgroundThrottling(false)
    } else if (!capturing && this.captureThrottling.has(win.id)) {
      win.webContents.setBackgroundThrottling(this.captureThrottling.get(win.id)!)
      this.captureThrottling.delete(win.id)
    }
  }

  remove(win: BrowserWindow, tabId: string, message = 'Browser page closed.'): void {
    const entries = this.windows.get(win.id)
    const entry = entries?.get(tabId)
    if (!entry) return
    entries!.delete(tabId)
    this.cursors.forget(win, tabId)
    this.syncCaptureThrottling(win)
    clearTimeout(entry.timer)
    entry.reject(new Error(message))
    this.emit(win, { type: 'remove', tabId })
    if (entry.page) {
      browserFocusIsolation.release(entry.page)
      if (!entry.page.isDestroyed()) entry.page.close({ waitForBeforeUnload: false })
    }
  }

  clear(win: BrowserWindow): void {
    for (const tabId of this.windows.get(win.id)?.keys() ?? []) this.remove(win, tabId)
    this.windows.delete(win.id)
  }

  private emit(win: BrowserWindow, event: BrowserHostEvent): void {
    if (!win.isDestroyed() && !win.webContents.isDestroyed()) win.webContents.send('viewer:browser:host-event', event)
  }
}
