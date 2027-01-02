import type { ResolvedWindowApp } from './appIdentity'
import { ComputerApi, type AppRef, type ScreenPoint } from './computerApi'
import { isComputerApiMethod } from './methods'
import type { CuaDriverClient, DriverToolResult } from './cuaDriverClient'
import { DriverUnavailableError } from './cuaDriverClient'
import { UserActivityGuard, userInputDetected, type UserActivityProbe } from './userActivity'
import type { WindowHelper } from './windowHelper'

export interface ComputerUseSettingsHost {
  getAlwaysAllowedApps(): AppRef[]
}

export interface ComputerUseIndicator {
  show(onStop: () => void): void
  hide(): void
  suspendEscape<T>(run: () => Promise<T>): Promise<T>
  moveCursor(point: ScreenPoint): Promise<void>
  pressCursor(pressed: boolean): void
  labelCursor(label: string | undefined): void
}

export interface ComputerUseCallContext {
  threadId: string
  turnId?: string
  evaluationId: string
  title?: string
  signal: AbortSignal
  requestApproval(app: AppRef, stopped: AbortSignal): Promise<boolean>
  /** Pauses the outer evaluation deadline; the returned function resumes it. */
  pauseTimeout(): () => void
  emitImage(image: { mediaType: string; dataBase64: string }): Promise<void>
  appUsed?(app: AppRef): void
}

export interface ComputerUseManagerDeps {
  createDriver(): CuaDriverClient
  windows: WindowHelper
  settings: ComputerUseSettingsHost
  indicator: ComputerUseIndicator
  userActivity: UserActivityProbe
  platform?: NodeJS.Platform
}

type StopReason = 'user' | 'locked'

interface TurnState {
  key: string
  threadId: string
  turnId: string
  approved: Set<string>
  identities: Map<number, ResolvedWindowApp>
  userInput: UserActivityGuard
  acceptedInputs: number
  api: ComputerApi
  context: ComputerUseCallContext
  stopping: AbortController
}

const IDLE_WAIT_MS = 3000

function turnKey(threadId: string, turnId: string): string {
  return `${threadId}\u0000${turnId}`
}

function stoppedError(reason: StopReason): Error {
  return reason === 'locked'
    ? new Error('computer_use_stopped: the desktop was locked. Stop using dotcraft.computer in this turn and ask the user to unlock it before trying again.')
    : new Error('computer_use_stopped: the user stopped computer use. Do not call dotcraft.computer again in this turn; tell the user what was done.')
}

export class ComputerUseManager {
  private driver: CuaDriverClient | null = null
  private turn: TurnState | null = null
  private readonly stoppedTurns = new Map<string, StopReason>()
  private readonly threadApproved = new Map<string, Set<string>>()
  private busy = false
  private idleWaiters: Array<() => void> = []

  constructor(private readonly deps: ComputerUseManagerDeps) {}

  hasActiveTurn(threadId: string, turnId: string): boolean {
    return this.turn?.threadId === threadId && this.turn.turnId === turnId
  }

  async handleHostCall(method: string, args: unknown, context: ComputerUseCallContext): Promise<unknown> {
    if ((this.deps.platform ?? process.platform) !== 'win32') throw new Error('computer use is only available on Windows.')
    if (!isComputerApiMethod(method)) throw new Error(`invalid_method: dotcraft.computer.${method} does not exist.`)
    const turnId = context.turnId ?? context.evaluationId
    const key = turnKey(context.threadId, turnId)
    const stopped = this.stoppedTurns.get(key)
    if (stopped) throw stoppedError(stopped)
    if (this.busy) throw new Error('computer_use_busy: another computer use request is running on this computer; wait for it to finish and try again.')

    this.busy = true
    try {
      const turn = await this.enterTurn(context, turnId, key)
      turn.context = context
      this.deps.indicator.labelCursor(context.title)
      if (!this.driver?.running) {
        const driver = this.deps.createDriver()
        this.driver = driver
        await driver.start()
      }
      return await turn.api.invoke(method, args)
    } catch (error) {
      const stoppedDuringCall = this.stoppedTurns.get(key)
      throw stoppedDuringCall ? stoppedError(stoppedDuringCall) : error
    } finally {
      this.busy = false
      const waiters = this.idleWaiters
      this.idleWaiters = []
      for (const resolve of waiters) resolve()
    }
  }

  stop(reason: StopReason): void {
    const turn = this.turn
    if (!turn) return
    this.stoppedTurns.set(turn.key, reason)
    this.turn = null
    turn.stopping.abort()
    this.deps.indicator.hide()
    this.killDriver()
  }

  handleRunEnded(threadId: string): void {
    if (this.turn?.threadId === threadId) this.deps.indicator.labelCursor(undefined)
  }

  handleTurnEnded(threadId: string, turnId: string): void {
    const key = turnKey(threadId, turnId)
    this.stoppedTurns.delete(key)
    if (this.turn?.key === key) void this.closeTurn()
  }

  approveForThread(threadId: string, appIds: string[]): void {
    let scoped = this.threadApproved.get(threadId)
    if (!scoped) {
      scoped = new Set()
      this.threadApproved.set(threadId, scoped)
    }
    for (const id of appIds) scoped.add(id.toLowerCase())
  }

  clearThreadApprovals(threadId: string): void {
    this.threadApproved.delete(threadId)
  }

  async dispose(): Promise<void> {
    this.turn = null
    this.stoppedTurns.clear()
    this.threadApproved.clear()
    this.deps.indicator.hide()
    this.killDriver()
  }

  private killDriver(): void {
    this.driver?.kill()
    this.driver = null
    this.deps.windows.stop()
  }

  private async enterTurn(context: ComputerUseCallContext, turnId: string, key: string): Promise<TurnState> {
    if (this.turn?.key === key) return this.turn
    if (this.turn) await this.closeDriver()
    const turn: TurnState = {
      key,
      threadId: context.threadId,
      turnId,
      approved: new Set(),
      identities: new Map(),
      userInput: new UserActivityGuard(this.deps.userActivity),
      acceptedInputs: 0,
      context,
      stopping: new AbortController(),
      api: undefined!
    }
    const windows = (): WindowHelper => this.windowsFor(turn)
    turn.api = new ComputerApi({
      call: (tool, toolArgs, timeoutMs) => this.callDriver(tool, toolArgs, timeoutMs),
      resolveWindows: (hwnds) => this.resolveWindows(turn, hwnds),
      get windows() { return windows() },
      authorize: (app) => this.authorize(turn, app),
      emitImage: (image) => turn.context.emitImage(image),
      injectingEscape: (run) => this.deps.indicator.suspendEscape(run),
      pointAt: (point) => this.pointAt(turn, point),
      pressing: (run, destination) => this.pressing(run, destination),
      injecting: (run) => this.injecting(turn, run),
      acceptUserInput: () => this.acceptUserInput(turn)
    })
    this.turn = turn
    this.deps.indicator.show(() => this.stop('user'))
    return turn
  }

  private async closeTurn(): Promise<void> {
    this.turn = null
    this.deps.indicator.hide()
    if (this.busy) {
      await Promise.race([
        new Promise<void>((resolve) => this.idleWaiters.push(resolve)),
        new Promise<void>((resolve) => setTimeout(resolve, IDLE_WAIT_MS))
      ])
    }
    if (!this.turn) await this.closeDriver()
  }

  private async closeDriver(): Promise<void> {
    const driver = this.driver
    this.driver = null
    this.deps.windows.stop()
    await driver?.close()
  }

  private callDriver(tool: string, toolArgs: Record<string, unknown>, timeoutMs = 10_000): Promise<DriverToolResult> {
    const driver = this.driver
    if (!driver?.running) return Promise.reject(new DriverUnavailableError('the driver is not running'))
    return driver.callTool(tool, toolArgs, timeoutMs)
  }

  private async pointAt(turn: TurnState, point: ScreenPoint): Promise<void> {
    void this.windowsFor(turn).hidePointer().catch(() => {})
    await this.deps.indicator.moveCursor(point).catch(() => {})
    turn.context.signal.throwIfAborted()
  }

  private async pressing<T>(run: () => Promise<T>, destination?: ScreenPoint): Promise<T> {
    this.deps.indicator.pressCursor(true)
    if (destination) void this.deps.indicator.moveCursor(destination).catch(() => {})
    try {
      return await run()
    } finally {
      this.deps.indicator.pressCursor(false)
    }
  }

  private async injecting(turn: TurnState, run: () => Promise<unknown>): Promise<void> {
    turn.userInput.check()
    try {
      if (await this.windowsFor(turn).userInputs(true) !== turn.acceptedInputs) throw userInputDetected()
      turn.context.signal.throwIfAborted()
      try {
        await run()
      } finally {
        turn.userInput.rebase()
      }
    } finally {
      if (this.turn === turn) await this.deps.windows.userInputs(false).catch(() => {})
    }
  }

  private async acceptUserInput(turn: TurnState): Promise<void> {
    turn.userInput.rebase()
    const inputs = await this.windowsFor(turn).userInputs(false).catch(() => null)
    if (inputs !== null) turn.acceptedInputs = inputs
  }

  /** A call still running after its turn ended or stopped must not start the helper again. */
  private windowsFor(turn: TurnState): WindowHelper {
    if (this.turn !== turn) throw new Error('driver_unavailable: computer use has ended for this turn')
    return this.deps.windows
  }

  private async resolveWindows(turn: TurnState, hwnds: number[]): Promise<Map<number, ResolvedWindowApp>> {
    const missing = hwnds.filter((hwnd) => !turn.identities.has(hwnd))
    if (missing.length > 0) {
      for (const identity of await this.windowsFor(turn).identify(missing)) turn.identities.set(identity.hwnd, identity)
    }
    const resolved = new Map<number, ResolvedWindowApp>()
    for (const hwnd of hwnds) {
      const identity = turn.identities.get(hwnd)
      if (identity) resolved.set(hwnd, identity)
    }
    return resolved
  }

  private async authorize(turn: TurnState, app: AppRef): Promise<void> {
    await this.requireApproval(turn, app)
    turn.context.appUsed?.(app)
  }

  private async requireApproval(turn: TurnState, app: AppRef): Promise<void> {
    const id = app.id.toLowerCase()
    if (turn.approved.has(id) || this.threadApproved.get(turn.threadId)?.has(id)) {
      turn.approved.add(id)
      return
    }
    if (this.deps.settings.getAlwaysAllowedApps().some((allowed) => allowed.id.toLowerCase() === id)) {
      turn.approved.add(id)
      return
    }
    const resume = turn.context.pauseTimeout()
    let approved: boolean
    try {
      approved = await turn.context.requestApproval(app, turn.stopping.signal)
    } finally {
      resume()
    }
    const stopped = this.stoppedTurns.get(turn.key)
    if (stopped) throw stoppedError(stopped)
    if (!approved) throw new Error(`app_not_approved: the user did not allow DotCraft to use ${app.displayName}.`)
    turn.approved.add(id)
    this.approveForThread(turn.threadId, [id])
    await this.acceptUserInput(turn)
  }
}
