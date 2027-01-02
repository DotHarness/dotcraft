import { spawn, type ChildProcessWithoutNullStreams } from 'node:child_process'
import { createInterface } from 'node:readline'
import { toResolvedWindowApp, type IdentityRow, type ResolvedWindowApp } from './appIdentity'
import helperSource from './windowHelper.cs?raw'

export interface Bounds {
  x: number
  y: number
  width: number
  height: number
}

export interface ElementFrame {
  x: number
  y: number
  w: number
  h: number
}

interface PopupImage {
  hwnd: number
  bounds: Bounds | null
  x: number
  y: number
  /** Physical pixels per image pixel. */
  scale: number
  width: number
  height: number
  png: string
}

export interface FocusedElement {
  role: string
  name: string | null
  frame?: ElementFrame
  value?: string | null
  selectedText?: string | null
}

export interface WindowObservation {
  bounds: Bounds | null
  popups: PopupImage[]
  focus: FocusedElement | null
}

export interface PointCheck {
  x: number
  y: number
  surface?: number
}

export interface WindowCheck {
  foreground: boolean
  /** What is above each point, or null when the point is free. */
  covers: Array<{ title: string; app: string | null; popup: boolean } | null>
  bounds: Array<Bounds | null>
}

interface SecondaryAction {
  role: string
  name: string
  frame: ElementFrame
  action: string
}

export interface WindowHelper {
  identify(hwnds: number[]): Promise<ResolvedWindowApp[]>
  describe(path: string): Promise<string | null>
  observe(hwnd: number, options: { popups: boolean; focus: boolean; maxDimension: number }): Promise<WindowObservation>
  check(hwnd: number, points: PointCheck[]): Promise<WindowCheck>
  act(hwnd: number, target: SecondaryAction): Promise<void>
  hidePointer(): Promise<void>
  /** Counts the user's inputs so far. While `injecting`, input sent by programs is not counted. */
  userInputs(injecting: boolean): Promise<number>
  stop(): void
}

// The source is too long for a command line, so a short bootstrap reads it from the first input line.
const BOOTSTRAP = String.raw`$ErrorActionPreference = 'Stop'
$ProgressPreference = 'SilentlyContinue'
$source = [Text.Encoding]::UTF8.GetString([Convert]::FromBase64String([Console]::In.ReadLine()))
Add-Type -TypeDefinition $source -ReferencedAssemblies System.Drawing, System.Web.Extensions
[DcWindowHelper]::Run()`

const STARTUP_TIMEOUT_MS = 20_000
const REQUEST_TIMEOUT_MS = 10_000
const EXIT_TIMEOUT_MS = 1000

interface PendingRequest {
  resolve(value: unknown): void
  reject(error: Error): void
  timer: ReturnType<typeof setTimeout>
}

export class PowerShellWindowHelper implements WindowHelper {
  private child: ChildProcessWithoutNullStreams | null = null
  private readonly pending = new Map<number, PendingRequest>()
  private nextId = 1

  constructor(private readonly onEscape: () => void) {}

  async identify(hwnds: number[]): Promise<ResolvedWindowApp[]> {
    if (hwnds.length === 0) return []
    const rows = await this.request('identify', { hwnds }) as IdentityRow[]
    return rows.map(toResolvedWindowApp).filter((row): row is ResolvedWindowApp => row !== null)
  }

  describe(path: string): Promise<string | null> {
    return this.request('describe', { path }) as Promise<string | null>
  }

  observe(hwnd: number, options: { popups: boolean; focus: boolean; maxDimension: number }): Promise<WindowObservation> {
    return this.request('observe', { hwnd, ...options }) as Promise<WindowObservation>
  }

  check(hwnd: number, points: PointCheck[]): Promise<WindowCheck> {
    return this.request('check', { hwnd, points: points.map(({ x, y, surface }) => ({ x: Math.round(x), y: Math.round(y), surface })) }) as Promise<WindowCheck>
  }

  async act(hwnd: number, target: SecondaryAction): Promise<void> {
    await this.request('act', { hwnd, ...target })
  }

  async hidePointer(): Promise<void> {
    await this.request('hidePointer', {})
  }

  userInputs(injecting: boolean): Promise<number> {
    return this.request('userInputs', { injecting }) as Promise<number>
  }

  stop(): void {
    const child = this.child
    this.child = null
    if (this.pending.size > 0) child?.kill()
    else if (child) {
      child.stdin.end()
      setTimeout(() => child.kill(), EXIT_TIMEOUT_MS).unref()
    }
    this.failPending(new Error('driver_unavailable: the window helper was stopped'))
  }

  private start(): ChildProcessWithoutNullStreams {
    const child = spawn('powershell.exe', [
      '-NoProfile', '-NonInteractive', '-ExecutionPolicy', 'Bypass',
      '-EncodedCommand', Buffer.from(BOOTSTRAP, 'utf16le').toString('base64')
    ], { windowsHide: true, stdio: ['pipe', 'pipe', 'pipe'] })
    const ended = (error: Error): void => {
      if (this.child !== child) return
      this.child = null
      this.failPending(error)
    }
    child.once('error', (error) => ended(new Error(`driver_unavailable: ${error.message}`)))
    child.once('exit', () => ended(new Error('driver_unavailable: the window helper exited')))
    child.stdin.on('error', () => {})
    child.stderr.resume()
    createInterface({ input: child.stdout }).on('line', (line) => { if (this.child === child) this.onLine(line) })
    child.stdin.write(`${Buffer.from(helperSource, 'utf8').toString('base64')}\n`)
    this.child = child
    return child
  }

  private request(op: string, params: Record<string, unknown>): Promise<unknown> {
    const starting = this.child === null
    const child = this.child ?? this.start()
    const id = this.nextId++
    return new Promise((resolve, reject) => {
      const timeoutMs = starting ? STARTUP_TIMEOUT_MS : REQUEST_TIMEOUT_MS
      const timer = setTimeout(() => {
        this.pending.delete(id)
        reject(new Error(`timeout: the window did not answer within ${timeoutMs}ms; observe it before retrying.`))
        this.stop()
      }, timeoutMs)
      this.pending.set(id, { resolve, reject, timer })
      // Escaped, because the helper reads its input in the console code page.
      const line = JSON.stringify({ id, op, ...params }).replace(/[\u0080-\uffff]/g, (char) => `\\u${char.charCodeAt(0).toString(16).padStart(4, '0')}`)
      child.stdin.write(`${line}\n`)
    })
  }

  private onLine(line: string): void {
    let reply: { id?: unknown; event?: unknown; result?: unknown; error?: string }
    try {
      reply = JSON.parse(line)
    } catch {
      return
    }
    if (reply.event === 'escape') this.onEscape()
    if (typeof reply.id !== 'number') return
    const entry = this.pending.get(reply.id)
    if (!entry) return
    this.pending.delete(reply.id)
    clearTimeout(entry.timer)
    if (reply.error !== undefined) entry.reject(new Error(reply.error))
    else entry.resolve(reply.result)
  }

  private failPending(error: Error): void {
    for (const entry of this.pending.values()) {
      clearTimeout(entry.timer)
      entry.reject(error)
    }
    this.pending.clear()
  }
}
