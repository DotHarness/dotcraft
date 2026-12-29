import { BrowserWindow, MessageChannelMain, ipcMain, screen } from 'electron'
import { join } from 'path'
import { clampPet, type PetCommand, type PetEvent, type PetPoint, type PetRect, type PetSnapshot } from '../shared/desktopPet'
import { PET_HANDOFF_DURATION, PET_RETURN_DURATION, samplePetReturn, type PetReturnFrame } from '../shared/desktopPetMotion'
import { validDecisionCommand, validLayout, validPoint, validRead, validRect, validSnapshot, validStop, validVoice } from './desktopPetValidation'

const pets = new Map<BrowserWindow, DesktopPet>()

export function restoreDesktopPet(win: BrowserWindow): boolean {
  const pet = pets.get(win)
  if (!pet?.detached) return false
  pet.returnHome()
  return true
}

export function attachDesktopPet(owner: BrowserWindow): void {
  if (pets.size === 0) {
    ipcMain.handle('desktop-pet:command', (event, command: PetCommand) => {
      const pet = [...pets.values()].find(candidate => candidate.ownsSender(event.sender))
      if (!pet) throw new Error('Unknown desktop pet sender')
      pet.handleCommand(event.sender, command)
    })
  }
  pets.set(owner, new DesktopPet(owner))
}

class DesktopPet {
  private overlay: BrowserWindow | null = null
  private snapshot: PetSnapshot | null = null
  private point: PetPoint = { x: 0, y: 0 }
  private seat: PetRect | null = null
  private dragging: { cursor: PetPoint; point: PetPoint } | null = null
  private generation = 0
  private watchdog: ReturnType<typeof setTimeout> | undefined
  private returning = false
  private revealing = false
  private uncovering = false
  private output: 'loading' | 'connected' | 'presented' = 'loading'
  private started = false
  private settled = false
  private disposed = false
  private sourceDragging = false
  private reserve = 0
  private warnedSnapshot = false
  private sourceTimer: ReturnType<typeof setInterval> | undefined
  private readonly ownerContents: Electron.WebContents
  detached = false

  constructor(readonly owner: BrowserWindow) {
    this.ownerContents = owner.webContents
    owner.on('show', this.onShow)
    owner.on('closed', this.onClosed)
    owner.webContents.on('render-process-gone', this.onFailure)
    owner.webContents.on('did-start-loading', this.onFailure)
    screen.on('display-removed', this.onDisplayChange)
    screen.on('display-metrics-changed', this.onDisplayChange)
  }

  ownsSender(sender: Electron.WebContents): boolean {
    return sender === this.ownerContents || !!this.overlay && !this.overlay.isDestroyed() && sender === this.overlay.webContents
  }

  handleCommand(sender: Electron.WebContents, command: PetCommand): void {
    const fromOwner = sender === this.ownerContents
    const fromPet = !fromOwner
    if (!command || typeof command.type !== 'string') throw new Error('Invalid desktop pet command')
    switch (command.type) {
      case 'detach':
        if (fromOwner && !this.detached && validRect(command.seat) && validPoint(command.point)
          && validSnapshot(command.snapshot)) this.detach(command)
        break
      case 'ready': if (fromPet) this.ready(); break
      case 'presented':
        if (fromPet && this.output === 'connected') {
          this.output = 'presented'
          this.send(this.owner, { type: 'ownership', detached: true })
        }
        break
      case 'source-drag': if (fromOwner && this.sourceDragging) this.updateSourceDrag(command.stage === 'end'); break
      case 'layout':
        if (fromPet && !this.returning && validLayout(command)) {
          this.reserve = command.height
          this.place(this.point)
        }
        break
      case 'stop':
        if (fromPet && this.detached && !this.returning && validStop(command, this.snapshot)) this.send(this.owner, { type: 'stop', turnId: command.turnId })
        break
      case 'read':
        if (fromPet && this.detached && validRead(command)) this.send(this.owner, { type: 'read', turnId: command.turnId })
        break
      case 'decision':
        if (fromPet && this.detached && !this.returning && validDecisionCommand(command, this.snapshot)) {
          this.send(this.owner, { type: 'decision', id: command.id, value: command.value })
        }
        break
      case 'voice':
        if (fromPet && this.detached && !this.returning && validVoice(command, this.snapshot)) this.send(this.owner, { type: 'voice', action: command.action })
        break
      case 'hidden': if (fromOwner && this.output === 'presented' && !this.returning && !this.started) this.leave(); break
      case 'shown': if (fromOwner && this.revealing) this.uncover(); break
      case 'return': this.returnHome(); break
      case 'seat':
        if (fromOwner && this.returning) this.land(validRect(command.seat) ? this.toScreen(command.seat) : this.seat)
        break
      case 'snapshot':
        if (fromOwner && validSnapshot(command.snapshot)) {
          this.snapshot = command.snapshot
          this.send(this.overlay, { type: 'snapshot', snapshot: command.snapshot })
        } else if (fromOwner && !this.warnedSnapshot) {
          this.warnedSnapshot = true
          console.warn('[desktop-pet] snapshot rejected by validation; the companion keeps its last state')
        }
        break
      case 'edit':
        if (fromPet && this.detached && !this.returning && this.snapshot?.canChat
          && typeof command.text === 'string' && command.text.length <= 100000 && typeof command.submit === 'boolean'
          && Number.isSafeInteger(command.revision) && command.revision >= 0) {
          this.send(this.owner, command)
        }
        break
      case 'drag': if (fromPet && this.settled && !this.returning) this.drag(command.stage); break
      case 'interactive':
        if (fromPet && typeof command.value === 'boolean') this.overlay?.setIgnoreMouseEvents(this.sourceDragging || !command.value, { forward: true })
        break
    }
  }

  private send(win: BrowserWindow | null, event: PetEvent): void {
    if (win && !win.isDestroyed() && !win.webContents.isDestroyed()) win.webContents.send('desktop-pet:event', event)
  }

  private toScreen(rect: PetRect): PetRect {
    const bounds = this.owner.getContentBounds()
    const zoom = this.owner.webContents.getZoomFactor()
    return { x: bounds.x + rect.x * zoom, y: bounds.y + rect.y * zoom, width: rect.width * zoom, height: rect.height * zoom }
  }

  private detach(command: Extract<PetCommand, { type: 'detach' }>): void {
    this.detached = true
    this.owner.webContents.setBackgroundThrottling(false)
    this.snapshot = command.snapshot
    this.seat = this.toScreen(command.seat)
    const release = this.toScreen({ ...command.point, width: 0, height: 0 })
    this.point = { x: release.x - this.seat.width / 2, y: release.y - this.seat.height / 2 }
    this.sourceDragging = command.pointerHeld === true
    if (this.sourceDragging) {
      this.dragging = { cursor: screen.getCursorScreenPoint(), point: { ...this.point } }
      this.sourceTimer = setInterval(() => this.updateSourceDrag(false), 16)
    }
    const area = screen.getDisplayNearestPoint({ x: Math.round(this.point.x), y: Math.round(this.point.y) }).workArea
    const overlay = new BrowserWindow({
      ...area, show: false, frame: false, transparent: true, backgroundColor: '#00000000',
      resizable: false, hasShadow: false, skipTaskbar: true, alwaysOnTop: true,
      webPreferences: { preload: join(__dirname, '../preload/pet.js'), contextIsolation: true,
        nodeIntegration: false, sandbox: true, backgroundThrottling: false }
    })
    this.overlay = overlay
    overlay.setIgnoreMouseEvents(true, { forward: true })
    overlay.webContents.setWindowOpenHandler(() => ({ action: 'deny' }))
    overlay.webContents.on('will-navigate', event => event.preventDefault())
    overlay.webContents.once('render-process-gone', this.onFailure)
    overlay.webContents.once('did-fail-load', (_event, code, description) => {
      console.error(`[desktop-pet] companion failed to load (${code}): ${description}`)
      this.onFailure()
    })
    overlay.webContents.once('preload-error', (_event, preloadPath, error) => {
      console.error(`[desktop-pet] companion preload failed: ${preloadPath}`, error)
      this.onFailure()
    })
    overlay.once('closed', () => { if (this.overlay === overlay) this.recover() })
    const url = this.owner.webContents.getURL()
    const load = url.startsWith('http')
      ? overlay.loadURL(new URL('/pet.html', url).href)
      : overlay.loadFile(join(__dirname, '../renderer/pet.html'))
    void load.catch(this.onFailure)
    this.watchdog = setTimeout(this.onFailure, 5000)
  }

  private ready(): void {
    if (!this.snapshot || !this.overlay || this.returning || this.output !== 'loading') return
    clearTimeout(this.watchdog)
    this.output = 'connected'
    this.send(this.overlay, { type: 'snapshot', snapshot: this.snapshot })
    this.place(this.point, this.seat?.width ?? 44)
    const { port1, port2 } = new MessageChannelMain()
    this.ownerContents.postMessage('desktop-pet:frames', null, [port1])
    this.overlay.webContents.postMessage('desktop-pet:frames', null, [port2])
    this.watchdog = setTimeout(this.onFailure, 3000)
  }

  private leave(): void {
    clearTimeout(this.watchdog)
    this.started = true
    this.overlay?.showInactive()
    void this.animate(320, progress => {
      this.owner.setOpacity(1 - progress)
      this.place(this.point, (this.seat?.width ?? 44) + (59 - (this.seat?.width ?? 44)) * progress)
    }).then(done => {
      if (!done || this.disposed || this.owner.isDestroyed()) return
      this.settled = true
      if (!this.sourceDragging) { this.owner.hide(); this.owner.setOpacity(1) }
      this.place(this.point, 59, !this.sourceDragging)
    })
  }

  private place(point: PetPoint, size = 59, snap = false, pose?: PetReturnFrame): void {
    if (!this.overlay || this.overlay.isDestroyed()) return
    const area = screen.getDisplayNearestPoint({ x: Math.round(point.x), y: Math.round(point.y) }).workArea
    this.point = clampPet(point, area, size, snap)
    this.point.y = Math.min(this.point.y, area.y + area.height - size - this.reserved(area))
    this.overlay.setBounds(area)
    this.send(this.overlay, { type: 'position', point: { x: this.point.x - area.x, y: this.point.y - area.y }, size,
      phase: this.returning ? 'returning' : this.settled ? 'pet' : 'leaving',
      held: this.sourceDragging,
      ...(pose ? { pose: { scaleX: pose.scaleX, scaleY: pose.scaleY, rotation: pose.rotation } } : {}) })
  }

  /** Room kept below the pet for its activity pill, never pushing the pet past mid-screen. */
  private reserved(area: PetRect): number {
    return this.reserve > 0 && !this.returning ? Math.min(this.reserve + 12, Math.floor(area.height / 2)) : 40
  }

  private drag(stage: 'start' | 'move' | 'end'): void {
    const cursor = screen.getCursorScreenPoint()
    if (stage === 'start') this.dragging = { cursor, point: this.point }
    else if (this.dragging) {
      this.place({ x: this.dragging.point.x + cursor.x - this.dragging.cursor.x,
        y: this.dragging.point.y + cursor.y - this.dragging.cursor.y }, 59, stage === 'end')
      if (stage === 'end') this.dragging = null
    }
  }

  private updateSourceDrag(end: boolean): void {
    if (!this.sourceDragging || this.disposed || this.returning) return
    this.drag(end ? 'end' : 'move')
    if (!end) return
    this.stopSourceDrag()
    this.place(this.point, 59, true)
    if (this.settled && !this.owner.isDestroyed()) { this.owner.hide(); this.owner.setOpacity(1) }
  }

  private stopSourceDrag(): void {
    clearInterval(this.sourceTimer)
    this.sourceTimer = undefined
    this.sourceDragging = false
    this.dragging = null
  }

  returnHome(): void {
    if (!this.detached || this.returning) return
    if (!this.started) { this.recover(); return }
    this.generation++
    this.returning = true
    this.stopSourceDrag()
    this.owner.hide()
    this.owner.setOpacity(1)
    clearTimeout(this.watchdog)
    this.send(this.owner, { type: 'return-seat' })
    this.watchdog = setTimeout(() => this.land(this.seat), 500)
  }

  private land(seat: PetRect | null): void {
    if (!this.returning || this.revealing) return
    this.revealing = true
    this.seat = seat
    clearTimeout(this.watchdog)
    const start = { ...this.point }
    void this.animate(PET_RETURN_DURATION, progress => {
      if (seat) {
        const frame = samplePetReturn(start, seat, progress)
        this.place(frame, 59 + ((seat.width || 44) - 59) * frame.travel, false, frame)
      }
    }, true).then(async done => {
      if (!done || this.owner.isDestroyed()) return
      this.owner.setOpacity(0)
      if (this.owner.isMinimized()) this.owner.restore()
      this.owner.show()
      if (!await this.animate(260, progress => this.owner.setOpacity(progress))) return
      const duration = this.handoffDuration()
      this.send(this.owner, { type: 'ownership', detached: false, handoff: { duration } })
      this.watchdog = setTimeout(() => this.recover(), 500 + duration)
    })
  }

  private handoffDuration(): number {
    return this.snapshot?.reducedMotion ? 0 : PET_HANDOFF_DURATION
  }

  private uncover(): void {
    if (this.uncovering) return
    this.uncovering = true
    clearTimeout(this.watchdog)
    const duration = this.handoffDuration()
    this.send(this.overlay, { type: 'handoff', duration })
    this.watchdog = setTimeout(() => this.recover(), duration + 50)
  }

  private async animate(duration: number, frame: (progress: number) => void, linear = false): Promise<boolean> {
    const generation = this.generation
    const start = Date.now()
    do {
      if (generation !== this.generation || this.owner.isDestroyed()) return false
      const p = this.snapshot?.reducedMotion ? 1 : Math.min(1, (Date.now() - start) / duration)
      frame(linear ? p : 1 - Math.pow(1 - p, 3))
      if (p === 1) return true
      await new Promise(resolve => setTimeout(resolve, 16))
    } while (true)
  }

  private closeOverlay(): void {
    const overlay = this.overlay
    this.overlay = null
    if (overlay && !overlay.isDestroyed()) overlay.destroy()
  }
  private recover(): void {
    if (this.disposed) return
    this.generation++
    clearTimeout(this.watchdog)
    this.stopSourceDrag()
    this.detached = false
    this.returning = false
    this.revealing = false
    this.uncovering = false
    this.output = 'loading'
    this.started = false
    this.settled = false
    this.reserve = 0
    this.warnedSnapshot = false
    this.closeOverlay()
    if (!this.owner.isDestroyed()) {
      this.owner.setOpacity(1)
      this.owner.webContents.setBackgroundThrottling(true)
      this.send(this.owner, { type: 'ownership', detached: false })
      this.owner.show()
      this.owner.focus()
    }
  }
  private onFailure = (): void => { if (this.detached) this.recover() }
  private onShow = (): void => { if (this.detached && !this.returning) { this.owner.hide(); this.returnHome() } }
  private onClosed = (): void => this.dispose()
  private onDisplayChange = (): void => { if (this.detached) this.place(this.point, 59, true) }
  dispose(): void {
    if (this.disposed) return
    this.disposed = true
    this.detached = false
    this.generation++
    clearTimeout(this.watchdog)
    this.stopSourceDrag()
    this.closeOverlay()
    this.owner.removeListener('show', this.onShow)
    this.owner.removeListener('closed', this.onClosed)
    // `closed` runs after BrowserWindow's native handle has gone away.
    this.ownerContents.removeListener('render-process-gone', this.onFailure)
    this.ownerContents.removeListener('did-start-loading', this.onFailure)
    screen.removeListener('display-removed', this.onDisplayChange)
    screen.removeListener('display-metrics-changed', this.onDisplayChange)
    pets.delete(this.owner)
    if (pets.size === 0) ipcMain.removeHandler('desktop-pet:command')
  }
}
