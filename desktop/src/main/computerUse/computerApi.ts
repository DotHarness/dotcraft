import { realpath, stat } from 'node:fs/promises'
import { win32 } from 'node:path'
import type { ResolvedWindowApp } from './appIdentity'
import { isBlockedApp } from './blockedApps'
import type { DriverToolResult } from './cuaDriverClient'
import { parseKeyChord } from './keyNames'
import type { ComputerApiMethod } from './methods'
import type { Bounds, ElementFrame, FocusedElement, WindowHelper, WindowObservation } from './windowHelper'

export interface AppRef {
  id: string
  displayName: string
}

export interface ScreenPoint {
  x: number
  y: number
}

interface ListedApp extends AppRef {
  isRunning: boolean
  windows: ComputerWindow[]
}

interface ComputerWindow {
  id: number
  pid: number
  title: string
  app: AppRef
}

export interface ComputerApiHost {
  call(tool: string, args: Record<string, unknown>, timeoutMs?: number): Promise<DriverToolResult>
  resolveWindows(hwnds: number[]): Promise<Map<number, ResolvedWindowApp>>
  windows: WindowHelper
  authorize(app: AppRef): Promise<void>
  emitImage(image: { mediaType: string; dataBase64: string }): Promise<void>
  injectingEscape<T>(run: () => Promise<T>): Promise<T>
  pointAt(point: ScreenPoint): Promise<void>
  pressing<T>(run: () => Promise<T>, destination?: ScreenPoint): Promise<T>
  injecting(run: () => Promise<unknown>): Promise<void>
  acceptUserInput(): Promise<void>
}

const DELIVERY_MODE = 'foreground'
const DEFAULT_TIMEOUT_MS = 10_000
const SLOW_TIMEOUT_MS = 15_000
const MAX_IMAGE_DIMENSION = 1568
/** The driver crops this many pixels from each side of a window screenshot. */
const SCREENSHOT_INSET = 1
const MAX_SELECTED_ELEMENTS = 20

type Args = Record<string, unknown>

function driverError(result: DriverToolResult): Error {
  const structured = result.structuredContent ?? {}
  const text = result.content.filter((block) => block.type === 'text' && block.text).map((block) => block.text).join('\n').trim()
  const code = typeof structured.code === 'string'
    ? structured.code
    : typeof structured.refusal === 'string' ? structured.refusal : undefined
  const message = text || (typeof structured.message === 'string' ? structured.message : 'the driver rejected the request')
  return new Error(code && !message.startsWith(`${code}`) ? `${code}: ${message}` : message)
}

function args(value: unknown): Args {
  return value && typeof value === 'object' && !Array.isArray(value) ? value as Args : {}
}

function requiredNumber(source: Args, name: string): number {
  const value = source[name]
  if (typeof value !== 'number' || !Number.isFinite(value)) throw new Error(`invalid_arguments: ${name} must be a number.`)
  return value
}

function optionalNumber(source: Args, name: string): number | undefined {
  return source[name] === undefined ? undefined : requiredNumber(source, name)
}

function requiredString(source: Args, name: string): string {
  const value = source[name]
  if (typeof value !== 'string') throw new Error(`invalid_arguments: ${name} must be a string.`)
  return value
}

function windowHandle(source: Args): number {
  const window = source.window
  if (typeof window === 'number') return window
  if (window && typeof window === 'object' && typeof (window as Args).id === 'number') return (window as Args).id as number
  throw new Error('invalid_arguments: window must be a window from list_windows().')
}

function aumidFromLaunchPath(launchPath: unknown): string | undefined {
  if (typeof launchPath !== 'string') return undefined
  const match = /^shell:appsfolder\\(.+![^\s]+)$/i.exec(launchPath.trim())
  return match?.[1]
}

function numericFields<K extends string>(value: unknown, names: readonly K[]): Record<K, number> | undefined {
  const source = args(value)
  return names.every((name) => typeof source[name] === 'number') ? source as Record<K, number> : undefined
}

function observedElements(elements: unknown): Map<number, ObservedElement> {
  const observed = new Map<number, ObservedElement>()
  for (const element of Array.isArray(elements) ? elements as Args[] : []) {
    if (typeof element.element_index !== 'number') continue
    const frame = numericFields(element.frame, ['x', 'y', 'w', 'h'])
    observed.set(element.element_index, {
      role: typeof element.role === 'string' ? element.role : '',
      label: typeof element.label === 'string' ? element.label : '',
      frame: frame && frame.w > 0 && frame.h > 0 ? frame : undefined
    })
  }
  return observed
}

function sameFrame(a: ElementFrame | undefined, b: ElementFrame | undefined): boolean {
  return !!a && !!b && (['x', 'y', 'w', 'h'] as const).every((side) => Math.abs(a[side] - b[side]) <= 2)
}

function focusDetails(tree: string, raw: unknown, elements: Map<number, ObservedElement>, focus: FocusedElement | null): Args {
  const lines = new Map<number, string>()
  for (const line of tree.split('\n')) {
    const match = /^\s*- (\[(\d+)\].*)$/.exec(line)
    if (match) lines.set(Number(match[2]), match[1]!)
  }
  const details: Args = {}
  if (focus) {
    const index = [...elements].find(([, element]) => element.role === focus.role && element.label === (focus.name ?? '') && sameFrame(element.frame, focus.frame))?.[0]
    details.focused_element = (index !== undefined && lines.get(index))
      || `${focus.role}${focus.name ? ` "${focus.name}"` : ''}${focus.value ? ` [value="${focus.value}"]` : ''}`
    if (focus.selectedText) details.selected_text = focus.selectedText
  }
  const selected = (Array.isArray(raw) ? raw as Args[] : [])
    .filter((element) => element.selected === true)
    .map((element) => lines.get(element.element_index as number))
    .filter((line): line is string => line !== undefined)
    .slice(0, MAX_SELECTED_ELEMENTS)
  if (selected.length) details.selected_elements = selected
  return details
}

const WINDOW_SCREENSHOT = 'window'

const SECONDARY_ACTIONS = new Set([
  'invoke', 'expand', 'collapse', 'toggle', 'select',
  'scroll_up', 'scroll_down', 'scroll_left', 'scroll_right', 'scroll_into_view'
])

interface ScreenshotSpace extends ScreenPoint {
  scale: number
  bounds: Bounds | null
  popup?: number
}

interface ObservedElement {
  role: string
  label: string
  frame?: ElementFrame
}

interface ElementSnapshot {
  id: string
  bounds: Bounds | null
  elements: Map<number, ObservedElement>
}

interface Aim {
  at: ScreenPoint
  to?: ScreenPoint
  press?: boolean
  bounds: Bounds | null
  popup?: number
}

export class ComputerApi {
  private readonly snapshots = new Map<number, ElementSnapshot>()
  private readonly screenshotSpaces = new Map<number, Map<string, ScreenshotSpace>>()
  /** The driver keeps one scale per process, from its latest screenshot of any of its windows. */
  private readonly driverScales = new Map<number, number>()
  private readonly catalog = new Map<string, AppRef>()

  constructor(private readonly host: ComputerApiHost) {}

  async invoke(method: ComputerApiMethod, rawArgs: unknown): Promise<unknown> {
    const input = args(rawArgs)
    switch (method) {
      case 'list_apps': return this.listApps()
      case 'list_windows': return this.listWindows()
      case 'get_window': return this.getWindow(requiredNumber(input, 'id'))
      case 'launch_app': return this.launchApp(input)
      case 'get_window_state': return this.getWindowState(input)
      case 'click': return this.click(input)
      case 'type_text': return this.act(input, 'type_text', { text: requiredString(input, 'text') })
      case 'press_key': return this.pressKey(input)
      case 'scroll': return this.scroll(input)
      case 'set_value': return this.setValue(input)
      case 'drag': return this.drag(input)
      case 'perform_secondary_action': return this.performSecondaryAction(input)
      case 'activate_window': return this.activateWindow(input)
    }
  }

  private async call(tool: string, toolArgs: Args, timeoutMs = DEFAULT_TIMEOUT_MS): Promise<DriverToolResult> {
    const result = await this.host.call(tool, toolArgs, timeoutMs)
    if (result.isError) throw driverError(result)
    return result
  }

  private async listApps(): Promise<ListedApp[]> {
    const result = await this.call('list_apps', {}, SLOW_TIMEOUT_MS)
    const windows = await this.listWindows()
    const apps = Array.isArray(result.structuredContent?.apps) ? result.structuredContent.apps as Args[] : []
    const listed = new Map<string, ListedApp>()
    for (const app of apps) {
      const id = app.kind === 'uwp' ? aumidFromLaunchPath(app.launch_path) : typeof app.bundle_id === 'string' ? app.bundle_id : undefined
      if (!id || isBlockedApp(id)) continue
      const displayName = typeof app.name === 'string' && app.name ? app.name : id
      listed.set(id.toLowerCase(), { id, displayName, isRunning: app.running === true, windows: [] })
    }
    for (const window of windows) {
      const key = window.app.id.toLowerCase()
      const app = listed.get(key) ?? { ...window.app, isRunning: true, windows: [] }
      app.isRunning = true
      app.windows.push(window)
      listed.set(key, app)
    }
    for (const [key, { id, displayName }] of listed) this.catalog.set(key, { id, displayName })
    return [...listed.values()]
  }

  private async listWindows(): Promise<ComputerWindow[]> {
    const result = await this.call('list_windows', { on_screen_only: true })
    const windows = Array.isArray(result.structuredContent?.windows) ? result.structuredContent.windows as Args[] : []
    const handles = windows.map((window) => window.window_id).filter((id): id is number => typeof id === 'number')
    const identities = await this.host.resolveWindows(handles)
    const listed: ComputerWindow[] = []
    for (const window of windows) {
      const identity = typeof window.window_id === 'number' ? identities.get(window.window_id) : undefined
      if (!identity || isBlockedApp(identity.id, identity.exePath)) continue
      listed.push({
        id: identity.hwnd,
        pid: identity.windowPid,
        title: typeof window.title === 'string' ? window.title : '',
        app: { id: identity.id, displayName: identity.displayName }
      })
    }
    return listed
  }

  private async getWindow(hwnd: number): Promise<ComputerWindow> {
    const window = (await this.listWindows()).find((candidate) => candidate.id === hwnd)
    if (!window) throw new Error(`window_target_not_found: window ${hwnd} is not an on-screen window of an allowed app.`)
    return window
  }

  private async launchApp(input: Args): Promise<void> {
    const raw = input.app
    const id = typeof raw === 'string' ? raw : raw && typeof raw === 'object' && typeof (raw as Args).id === 'string' ? (raw as Args).id as string : undefined
    if (!id) throw new Error('invalid_arguments: app must be an id from list_apps() or the full path of an .exe file.')
    if (isBlockedApp(id)) throw new Error('app_blocked: this application cannot be operated.')
    const app = this.catalog.get(id.toLowerCase()) ?? await this.appFromPath(id)
    await this.host.authorize(app)
    await this.call('launch_app', app.id.includes('!') ? { aumid: app.id } : { path: app.id }, SLOW_TIMEOUT_MS)
  }

  /** Links are resolved first, so that approval and the blocked list see the file that actually runs. */
  private async appFromPath(path: string): Promise<AppRef> {
    if (!win32.isAbsolute(path) || !/\.exe$/i.test(path)) {
      throw new Error('invalid_arguments: app must be an id returned by list_apps() in this turn or the full path of an .exe file.')
    }
    const id = await realpath(path).catch(() => null)
    if (!id || !/\.exe$/i.test(id) || !(await stat(id)).isFile()) throw new Error(`invalid_arguments: ${path} is not an existing .exe file.`)
    if (isBlockedApp(id)) throw new Error('app_blocked: this application cannot be operated.')
    const displayName = (await this.host.windows.describe(id))?.trim() || win32.basename(id).replace(/\.exe$/i, '')
    return { id, displayName }
  }

  /** The model-supplied `window.app` is never trusted; identity always comes from the handle. */
  private async target(input: Args): Promise<{ hwnd: number; identity: ResolvedWindowApp }> {
    const hwnd = windowHandle(input)
    const identity = (await this.host.resolveWindows([hwnd])).get(hwnd)
    if (!identity) throw new Error(`app_unidentified: the application of window ${hwnd} could not be identified.`)
    if (isBlockedApp(identity.id, identity.exePath)) throw new Error('app_blocked: this application cannot be operated.')
    await this.host.authorize({ id: identity.id, displayName: identity.displayName })
    return { hwnd, identity }
  }

  private async getWindowState(input: Args): Promise<unknown> {
    const includeScreenshot = input.include_screenshot !== false
    const includeText = input.include_text === true
    if (!includeScreenshot && !includeText) {
      throw new Error('invalid_arguments: include_screenshot and include_text cannot both be false.')
    }
    const { hwnd, identity } = await this.target(input)
    const [result, view] = await Promise.all([
      this.call('get_window_state', {
        pid: identity.windowPid,
        window_id: hwnd,
        include_screenshot: includeScreenshot,
        include_accessibility_tree: includeText,
        max_dimension: MAX_IMAGE_DIMENSION
      }),
      this.host.windows.observe(hwnd, { popups: includeScreenshot, focus: includeText, maxDimension: MAX_IMAGE_DIMENSION })
        .catch((): WindowObservation => ({ bounds: null, popups: [], focus: null }))
    ])
    await this.host.acceptUserInput()
    const state = result.structuredContent ?? {}
    const elements = observedElements(state.elements)
    if (typeof state.snapshot_id === 'string') this.snapshots.set(hwnd, { id: state.snapshot_id, bounds: view.bounds, elements })
    const spaces = new Map<string, ScreenshotSpace>()
    const bounds = numericFields(state.window_bounds, ['x', 'y', 'width'])
    if (bounds && typeof state.screenshot_width === 'number' && state.screenshot_width > 0) {
      const scale = (bounds.width - 2 * SCREENSHOT_INSET) / state.screenshot_width
      spaces.set(WINDOW_SCREENSHOT, { x: bounds.x + SCREENSHOT_INSET, y: bounds.y + SCREENSHOT_INSET, scale, bounds: view.bounds })
      this.driverScales.set(identity.windowPid, scale)
    }
    for (const block of result.content) {
      if (block.type === 'image' && block.data) {
        await this.host.emitImage({ mediaType: block.mimeType ?? 'image/png', dataBase64: block.data })
      }
    }
    for (const [index, popup] of view.popups.entries()) {
      spaces.set(`popup-${index + 1}`, { x: popup.x, y: popup.y, scale: popup.scale, bounds: popup.bounds, popup: popup.hwnd })
      await this.host.emitImage({ mediaType: 'image/png', dataBase64: popup.png })
    }
    if (includeScreenshot) this.screenshotSpaces.set(hwnd, spaces)
    const window: ComputerWindow = {
      id: hwnd,
      pid: identity.windowPid,
      title: typeof state.window_title === 'string' ? state.window_title : '',
      app: { id: identity.id, displayName: identity.displayName }
    }
    const screenshots = includeScreenshot && typeof state.screenshot_width === 'number'
      ? [
          { id: WINDOW_SCREENSHOT, width: state.screenshot_width, height: state.screenshot_height },
          ...view.popups.map((popup, index) => ({ id: `popup-${index + 1}`, width: popup.width, height: popup.height }))
        ]
      : []
    const tree = typeof state.tree_markdown === 'string' ? state.tree_markdown : ''
    return {
      window,
      screenshots,
      accessibility: includeText ? { tree, ...focusDetails(tree, state.elements, elements, view.focus) } : null
    }
  }

  private async act(input: Args, tool: string, extra: Args, aim?: Aim, pixels?: (scale: number) => object): Promise<void> {
    const { hwnd, identity } = await this.target(input)
    if (aim) await this.host.pointAt(aim.at)
    await this.bringForward(hwnd, identity, aim)
    const send = () => this.call(tool, {
      pid: identity.windowPid, window_id: hwnd, delivery_mode: DELIVERY_MODE, ...extra, ...pixels?.(this.driverScales.get(identity.windowPid) ?? 1)
    })
    await this.host.injecting(() => aim?.press ? this.host.pressing(send, aim.to) : send())
  }

  private async bringForward(hwnd: number, identity: ResolvedWindowApp, aim?: Aim): Promise<void> {
    const points = aim ? [aim.at, ...(aim.to ? [aim.to] : [])].map((point) => ({ ...point, surface: aim.popup })) : []
    let state = await this.host.windows.check(hwnd, points)
    if (!state.foreground && aim?.popup === undefined) {
      await this.host.injecting(() => this.call('bring_to_front', { pid: identity.windowPid, window_id: hwnd }))
      state = await this.host.windows.check(hwnd, points)
    }
    if (!aim) return
    const current = state.bounds[0]
    if (!current || (aim.bounds && (['x', 'y', 'width', 'height'] as const).some((side) => current[side] !== aim.bounds![side]))) {
      throw new Error(`window_changed: the ${aim.popup === undefined ? 'window' : 'popup'} changed. Call get_window_state before continuing.`)
    }
    const cover = state.covers.find((entry) => entry !== null)
    if (cover?.popup) throw new Error('window_covered: an open popup of this window is above that position.')
    if (cover) throw new Error(`window_covered: ${cover.title ? `"${cover.title}"` : 'another window'}${cover.app ? ` (${cover.app})` : ''} is above that position.`)
  }

  private aimAtPixel(hwnd: number, input: Args, x: number, y: number): Aim {
    const id = input.screenshot_id === undefined ? WINDOW_SCREENSHOT : requiredString(input, 'screenshot_id')
    const space = this.screenshotSpaces.get(hwnd)?.get(id)
    if (!space) throw new Error(`invalid_arguments: there is no screenshot ${id} of this window. Call get_window_state before continuing.`)
    return { at: { x: space.x + x * space.scale, y: space.y + y * space.scale }, bounds: space.bounds, popup: space.popup }
  }

  /** The driver does not address popups, so a point in one is given in the pixels of the window that opened it. */
  private windowPixel(hwnd: number, point: ScreenPoint, scale: number): ScreenPoint {
    const space = this.screenshotSpaces.get(hwnd)?.get(WINDOW_SCREENSHOT)
    if (!space) throw new Error('window_changed: the window changed. Call get_window_state before continuing.')
    return { x: (point.x - space.x) / scale, y: (point.y - space.y) / scale }
  }

  private aimAtElement(hwnd: number, index: number): Aim | undefined {
    const snapshot = this.snapshots.get(hwnd)
    const frame = snapshot?.elements.get(index)?.frame
    if (!snapshot || !frame) return undefined
    const at = { x: frame.x + frame.w / 2, y: frame.y + frame.h / 2 }
    const { bounds } = snapshot
    // An element scrolled out of view has no place on the screen to point at; the driver still reaches it.
    const visible = !bounds || (at.x >= bounds.x && at.x < bounds.x + bounds.width && at.y >= bounds.y && at.y < bounds.y + bounds.height)
    return visible ? { at, bounds } : undefined
  }

  private snapshotOf(hwnd: number): ElementSnapshot {
    const snapshot = this.snapshots.get(hwnd)
    if (!snapshot) throw new Error('snapshot_id_required: observe the window with get_window_state({ include_text: true }) first.')
    return snapshot
  }

  private async click(input: Args): Promise<void> {
    const button = input.mouse_button === undefined ? 'left' : requiredString(input, 'mouse_button')
    if (!['left', 'right', 'middle'].includes(button)) throw new Error('invalid_arguments: mouse_button must be left, right, or middle.')
    const count = optionalNumber(input, 'click_count') ?? 1
    const hwnd = windowHandle(input)
    if (input.element_index !== undefined) {
      const index = requiredNumber(input, 'element_index')
      const aim = this.aimAtElement(hwnd, index)
      await this.act(input, 'click', { element_index: index, snapshot_id: this.snapshotOf(hwnd).id, button, count }, aim && { ...aim, press: true })
      return
    }
    const x = requiredNumber(input, 'x')
    const y = requiredNumber(input, 'y')
    const aim = this.aimAtPixel(hwnd, input, x, y)
    await this.act(input, 'click', { button, count }, { ...aim, press: true }, (scale) => this.windowPixel(hwnd, aim.at, scale))
  }

  private async pressKey(input: Args): Promise<void> {
    const press = parseKeyChord(requiredString(input, 'key'))
    const send = () => this.act(input, 'press_key', { key: press.key, ...(press.modifiers.length ? { modifiers: press.modifiers } : {}) })
    await (press.key === 'escape' ? this.host.injectingEscape(send) : send())
  }

  private async scroll(input: Args): Promise<void> {
    const scrollX = optionalNumber(input, 'scrollX') ?? 0
    const scrollY = optionalNumber(input, 'scrollY') ?? 0
    if (scrollX === 0 && scrollY === 0) throw new Error('invalid_arguments: scrollX or scrollY must be non-zero.')
    const vertical = Math.abs(scrollY) >= Math.abs(scrollX)
    const delta = vertical ? scrollY : scrollX
    const direction = vertical ? (delta > 0 ? 'down' : 'up') : (delta > 0 ? 'right' : 'left')
    const x = requiredNumber(input, 'x')
    const y = requiredNumber(input, 'y')
    const hwnd = windowHandle(input)
    const aim = this.aimAtPixel(hwnd, input, x, y)
    // Unlike click and drag, the driver's scroll does not apply its own scale.
    await this.act(input, 'scroll', { direction, amount: Math.min(50, Math.max(1, Math.round(Math.abs(delta)))) }, aim,
      () => this.windowPixel(hwnd, aim.at, 1))
  }

  private async setValue(input: Args): Promise<void> {
    const value = requiredString(input, 'value')
    const index = requiredNumber(input, 'element_index')
    const { hwnd, identity } = await this.target(input)
    const snapshot = this.snapshotOf(hwnd)
    await this.pointAtElement(hwnd, index)
    await this.call('set_value', { pid: identity.windowPid, window_id: hwnd, element_index: index, snapshot_id: snapshot.id, value })
  }

  private async performSecondaryAction(input: Args): Promise<void> {
    const action = requiredString(input, 'action').trim().toLowerCase().replace(/[\s-]+/g, '_')
    if (!SECONDARY_ACTIONS.has(action)) throw new Error(`invalid_arguments: action must be one of ${[...SECONDARY_ACTIONS].join(', ')}.`)
    const index = requiredNumber(input, 'element_index')
    const { hwnd } = await this.target(input)
    const element = this.snapshotOf(hwnd).elements.get(index)
    if (!element) throw new Error(`stale_element_token: element ${index} is not in the latest observation of this window.`)
    if (!element.frame) throw new Error(`action_unavailable: element ${index} has no position on the screen.`)
    await this.pointAtElement(hwnd, index)
    await this.host.windows.act(hwnd, { role: element.role, name: element.label, frame: element.frame, action })
  }

  private async pointAtElement(hwnd: number, index: number): Promise<void> {
    const aim = this.aimAtElement(hwnd, index)
    if (aim) await this.host.pointAt(aim.at)
  }

  private async drag(input: Args): Promise<void> {
    const hwnd = windowHandle(input)
    const fromX = requiredNumber(input, 'from_x')
    const fromY = requiredNumber(input, 'from_y')
    const toX = requiredNumber(input, 'to_x')
    const toY = requiredNumber(input, 'to_y')
    const from = this.aimAtPixel(hwnd, {}, fromX, fromY)
    const to = this.aimAtPixel(hwnd, {}, toX, toY).at
    await this.act(input, 'drag', {}, { ...from, to, press: true }, (scale) => {
      const start = this.windowPixel(hwnd, from.at, scale)
      const end = this.windowPixel(hwnd, to, scale)
      return { from_x: start.x, from_y: start.y, to_x: end.x, to_y: end.y }
    })
  }

  private async activateWindow(input: Args): Promise<void> {
    const { hwnd, identity } = await this.target(input)
    await this.host.injecting(() => this.call('bring_to_front', { pid: identity.windowPid, window_id: hwnd }))
  }
}
