import { BrowserWindow, globalShortcut, screen, type Display } from 'electron'
import { join } from 'node:path'

import {
  COMPUTER_USE_OVERLAY_FADE_MS,
  type ComputerUseOverlayAppearance,
  type ComputerUseOverlayCursor
} from '../../shared/computerUseOverlay'
import type { ScreenPoint } from './computerApi'

const CURSOR_ARRIVAL_TIMEOUT_MS = 1500
const DEV_OVERLAY_URL = 'http://localhost:5173/computer-use.html'

function toLocal(point: ScreenPoint, { bounds }: Display): ScreenPoint {
  return { x: point.x - bounds.x, y: point.y - bounds.y }
}

export class ComputerUseOverlays {
  private readonly windows = new Map<number, BrowserWindow>()
  private appearance: ComputerUseOverlayAppearance | null = null
  private onEscape: (() => void) | null = null
  private escapeRegistered = false
  private suspended = 0
  private cursor: { displayId: number; view: ComputerUseOverlayCursor } | null = null
  private label: string | undefined
  private nextSequence = 1
  private arrival: { moveSequence: number; finish: () => void } | null = null
  private hideTimer: ReturnType<typeof setTimeout> | undefined
  private watchingDisplays = false

  show(appearance: ComputerUseOverlayAppearance, onEscape: () => void): void {
    clearTimeout(this.hideTimer)
    this.appearance = appearance
    this.onEscape = onEscape
    this.layout()
    if (!this.watchingDisplays) {
      this.watchingDisplays = true
      screen.on('display-added', this.layout)
      screen.on('display-removed', this.layout)
      screen.on('display-metrics-changed', this.layout)
    }
    this.registerEscape()
  }

  hide(): void {
    if (!this.onEscape) return
    this.onEscape = null
    this.unregisterEscape()
    this.stopWatchingDisplays()
    this.cursor = null
    this.label = undefined
    this.arrival?.finish()
    this.publish()
    this.hideTimer = setTimeout(() => {
      for (const window of this.windows.values()) if (!window.isDestroyed()) window.hide()
    }, COMPUTER_USE_OVERLAY_FADE_MS)
  }

  async suspendEscape<T>(run: () => Promise<T>): Promise<T> {
    this.suspended += 1
    this.unregisterEscape()
    try {
      return await run()
    } finally {
      this.suspended -= 1
      if (this.suspended === 0 && this.onEscape) this.registerEscape()
    }
  }

  async moveCursor(physicalPoint: ScreenPoint): Promise<void> {
    if (!this.onEscape) return
    const point = screen.screenToDipPoint({ x: Math.round(physicalPoint.x), y: Math.round(physicalPoint.y) })
    const display = screen.getDisplayNearestPoint(point)
    const pointer = screen.getCursorScreenPoint()
    const moveSequence = this.nextSequence++
    this.cursor = {
      displayId: display.id,
      view: {
        ...toLocal(point, display),
        moveSequence,
        pressed: this.cursor?.view.pressed,
        ...(screen.getDisplayNearestPoint(pointer).id === display.id ? { from: toLocal(pointer, display) } : {})
      }
    }
    this.arrival?.finish()
    const arrived = new Promise<void>((resolve) => {
      const finish = (): void => {
        clearTimeout(timer)
        if (this.arrival?.moveSequence === moveSequence) this.arrival = null
        resolve()
      }
      const timer = setTimeout(finish, CURSOR_ARRIVAL_TIMEOUT_MS)
      this.arrival = { moveSequence, finish }
    })
    this.publish()
    await arrived
  }

  pressCursor(pressed: boolean): void {
    if (!this.cursor) return
    this.cursor.view = { ...this.cursor.view, pressed }
    this.publish()
  }

  labelCursor(label: string | undefined): void {
    if (this.label === label) return
    this.label = label
    if (this.cursor) this.publish()
  }

  dispose(): void {
    this.hide()
    clearTimeout(this.hideTimer)
    for (const window of this.windows.values()) if (!window.isDestroyed()) window.destroy()
    this.windows.clear()
  }

  private readonly layout = (): void => {
    const displays = screen.getAllDisplays()
    for (const [id, window] of this.windows) {
      if (displays.some((display) => display.id === id) && !window.isDestroyed()) continue
      if (!window.isDestroyed()) window.destroy()
      this.windows.delete(id)
    }
    for (const display of displays) {
      const window = this.windows.get(display.id) ?? this.createWindow(display.id)
      window.setBounds(display.bounds)
      window.showInactive()
      this.send(display, window)
    }
  }

  private publish(): void {
    for (const display of screen.getAllDisplays()) {
      const window = this.windows.get(display.id)
      if (window) this.send(display, window)
    }
  }

  private send(display: Display, window: BrowserWindow): void {
    if (!this.appearance || window.isDestroyed()) return
    window.webContents.send('computer-use-overlay:state', {
      ...this.appearance,
      shown: this.onEscape !== null,
      topInset: display.workArea.y - display.bounds.y,
      ...(this.cursor?.displayId === display.id ? { cursor: { ...this.cursor.view, label: this.label } } : {})
    })
  }

  private createWindow(displayId: number): BrowserWindow {
    const window = new BrowserWindow({
      show: false,
      frame: false,
      transparent: true,
      backgroundColor: '#00000000',
      resizable: false,
      movable: false,
      minimizable: false,
      maximizable: false,
      focusable: false,
      skipTaskbar: true,
      hasShadow: false,
      alwaysOnTop: true,
      webPreferences: {
        preload: join(__dirname, '../preload/computerUse.js'),
        sandbox: true,
        contextIsolation: true,
        nodeIntegration: false,
        backgroundThrottling: false
      }
    })
    this.windows.set(displayId, window)
    window.setAlwaysOnTop(true, 'screen-saver')
    window.setIgnoreMouseEvents(true)
    window.setContentProtection(true)
    window.webContents.setWindowOpenHandler(() => ({ action: 'deny' }))
    window.webContents.on('will-navigate', (event) => event.preventDefault())
    window.webContents.ipc.on('computer-use-overlay:ready', () => this.publish())
    window.webContents.ipc.on('computer-use-overlay:arrived', (_event, moveSequence: unknown) => {
      if (this.arrival?.moveSequence === moveSequence) this.arrival?.finish()
    })
    const loaded = import.meta.env.DEV
      ? window.loadURL(DEV_OVERLAY_URL)
      : window.loadFile(join(__dirname, '../renderer/computer-use.html'))
    void loaded.catch((error: unknown) => console.warn('[computer-use] overlay failed to load', error))
    return window
  }

  private stopWatchingDisplays(): void {
    if (!this.watchingDisplays) return
    this.watchingDisplays = false
    screen.off('display-added', this.layout)
    screen.off('display-removed', this.layout)
    screen.off('display-metrics-changed', this.layout)
  }

  private registerEscape(): void {
    if (this.escapeRegistered || this.suspended > 0 || !this.onEscape) return
    this.escapeRegistered = globalShortcut.register('Escape', () => this.onEscape?.())
  }

  private unregisterEscape(): void {
    if (!this.escapeRegistered) return
    globalShortcut.unregister('Escape')
    this.escapeRegistered = false
  }
}
