import { mkdtemp, realpath, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { describe, expect, it, vi } from 'vitest'

import type { ResolvedWindowApp } from '../appIdentity'
import type { AppRef } from '../computerApi'
import { ComputerUseManager, type ComputerUseCallContext } from '../ComputerUseManager'
import type { CuaDriverClient, DriverToolResult } from '../cuaDriverClient'
import type { PointCheck, WindowCheck, WindowObservation } from '../windowHelper'

const NOTEPAD: ResolvedWindowApp = {
  hwnd: 101,
  windowPid: 11,
  id: 'C:\\Windows\\System32\\notepad.exe',
  displayName: 'Notepad',
  exePath: 'C:\\Windows\\System32\\notepad.exe'
}

const DOTCRAFT: ResolvedWindowApp = {
  hwnd: 202,
  windowPid: 22,
  id: 'C:\\Program Files\\DotCraft\\DotCraft.exe',
  displayName: 'DotCraft',
  exePath: 'C:\\Program Files\\DotCraft\\DotCraft.exe'
}

class FakeDriver {
  running = false
  calls: Array<{ tool: string; args: Record<string, unknown> }> = []
  closed = 0
  killed = 0
  snapshots = 0
  block: Promise<void> | null = null

  async start(): Promise<void> {
    this.running = true
  }

  async callTool(tool: string, args: Record<string, unknown>): Promise<DriverToolResult> {
    this.calls.push({ tool, args })
    if (this.block) await this.block
    if (!this.running) throw new Error('driver_unavailable: the driver was stopped')
    if (tool === 'get_window_state') {
      return {
        content: [{ type: 'text', text: 'ok' }, { type: 'image', data: 'cG5n', mimeType: 'image/png' }],
        structuredContent: {
          snapshot_id: `snap-${++this.snapshots}`, screenshot_width: 800, screenshot_height: 600,
          window_title: 'Untitled - Notepad', tree_markdown: '- Window "Untitled"\n  - [0] Edit "Body" [value="hi"]',
          window_bounds: { x: 100, y: 50, width: 1600, height: 1200 },
          elements: [{ element_index: 0, role: 'Edit', label: 'Body', selected: true, frame: { x: 300, y: 200, w: 40, h: 20 } }]
        }
      }
    }
    if (tool === 'list_windows') {
      return {
        content: [],
        structuredContent: { windows: [{ window_id: 101, pid: 11, title: 'Untitled - Notepad' }, { window_id: 202, pid: 22, title: 'DotCraft' }] }
      }
    }
    if (tool === 'list_apps') {
      return { content: [], structuredContent: { apps: [{ kind: 'desktop', bundle_id: 'C:\\Apps\\Ledger.exe', name: 'Ledger', running: false }] } }
    }
    return { content: [{ type: 'text', text: 'ok' }], structuredContent: { effect: 'confirmed' } }
  }

  async close(): Promise<void> {
    this.closed += 1
    this.running = false
  }

  kill(): void {
    this.killed += 1
    this.running = false
  }
}

const NOTEPAD_BOUNDS = { x: 100, y: 50, width: 1600, height: 1200 }

class FakeWindows {
  foreground = true
  bounds = NOTEPAD_BOUNDS
  cover: WindowCheck['covers'][number] = null
  observation: WindowObservation = { bounds: NOTEPAD_BOUNDS, popups: [], focus: null }
  identify = vi.fn(async (hwnds: number[]) => [NOTEPAD, DOTCRAFT].filter((app) => hwnds.includes(app.hwnd)))
  describe = vi.fn(async () => 'Tool')
  observe = vi.fn(async () => this.observation)
  check = vi.fn(async (_hwnd: number, points: PointCheck[]): Promise<WindowCheck> => ({
    foreground: this.foreground,
    covers: points.map(() => this.cover),
    bounds: points.map((point) => point.surface === undefined ? this.bounds : this.observation.popups[0]?.bounds ?? null)
  }))
  act = vi.fn(async () => {})
  inputs = 0
  hidePointer = vi.fn(async () => {})
  userInputs = vi.fn(async (_injecting: boolean) => this.inputs)
  stop = vi.fn()
}

function setup(options: { alwaysAllowed?: AppRef[] } = {}) {
  const drivers: FakeDriver[] = []
  const windows = new FakeWindows()
  const alwaysAllowed = [...(options.alwaysAllowed ?? [])]
  const indicator = {
    show: vi.fn(),
    hide: vi.fn(),
    suspendEscape: vi.fn(<T>(run: () => Promise<T>) => run()),
    moveCursor: vi.fn(async (_point: { x: number; y: number }) => {}),
    pressCursor: vi.fn(),
    labelCursor: vi.fn()
  }
  const user = { cursor: { x: 0, y: 0 }, idleSeconds: 0, now: 0 }
  const manager = new ComputerUseManager({
    platform: 'win32',
    createDriver: () => {
      const driver = new FakeDriver()
      drivers.push(driver)
      return driver as unknown as CuaDriverClient
    },
    windows,
    settings: { getAlwaysAllowedApps: () => alwaysAllowed },
    indicator,
    userActivity: { cursor: () => user.cursor, idleSeconds: () => user.idleSeconds, now: () => user.now }
  })
  const context = (overrides: Partial<ComputerUseCallContext> = {}): ComputerUseCallContext => ({
    threadId: 'thread-1',
    turnId: 'turn-1',
    evaluationId: 'eval-1',
    signal: new AbortController().signal,
    requestApproval: vi.fn(async () => true),
    pauseTimeout: vi.fn(() => vi.fn()),
    emitImage: vi.fn(async () => {}),
    ...overrides
  })
  return { manager, drivers, windows, indicator, context, user }
}

describe('ComputerUseManager', () => {
  it('asks once per turn for an unknown app, pausing the deadline, and fails when the user declines', async () => {
    const { manager, context } = setup()
    const resume = vi.fn()
    const ctx = context({ pauseTimeout: vi.fn(() => resume) })

    await manager.handleHostCall('type_text', { window: { id: 101, app: { id: 'spoofed' } }, text: 'hi' }, ctx)
    await manager.handleHostCall('press_key', { window: { id: 101 }, key: 'ctrl+s' }, ctx)

    expect(ctx.requestApproval).toHaveBeenCalledTimes(1)
    expect(ctx.requestApproval).toHaveBeenCalledWith({ id: NOTEPAD.id, displayName: 'Notepad' }, expect.any(AbortSignal))
    expect(ctx.pauseTimeout).toHaveBeenCalledTimes(1)
    expect(resume).toHaveBeenCalledTimes(1)

    const declined = setup()
    await expect(declined.manager.handleHostCall('type_text', { window: { id: 101 }, text: 'hi' },
      declined.context({ requestApproval: vi.fn(async () => false) }))).rejects.toThrow(/^app_not_approved/)
    expect(declined.drivers[0].calls.some((call) => call.tool === 'type_text')).toBe(false)
  })

  it('does not ask for always-allowed apps and refuses blocked apps without asking', async () => {
    const { manager, context } = setup({ alwaysAllowed: [{ id: NOTEPAD.id.toUpperCase(), displayName: 'Notepad' }] })
    const ctx = context()

    await manager.handleHostCall('press_key', { window: { id: 101 }, key: 'F5' }, ctx)
    await expect(manager.handleHostCall('type_text', { window: { id: 202 }, text: 'hi' }, ctx))
      .rejects.toThrow(/^app_blocked/)

    expect(ctx.requestApproval).not.toHaveBeenCalled()
  })

  it('allows an app the user mentioned only in that thread, and never a blocked one', async () => {
    const { manager, context } = setup()
    manager.approveForThread('thread-1', [NOTEPAD.id.toUpperCase(), DOTCRAFT.id])
    const ctx = context({ appUsed: vi.fn() })

    await manager.handleHostCall('type_text', { window: { id: 101 }, text: 'hi' }, ctx)
    await expect(manager.handleHostCall('type_text', { window: { id: 202 }, text: 'hi' }, ctx))
      .rejects.toThrow(/^app_blocked/)
    expect(ctx.requestApproval).not.toHaveBeenCalled()
    expect(ctx.appUsed).toHaveBeenCalledWith({ id: NOTEPAD.id, displayName: 'Notepad' })

    const other = context({ threadId: 'thread-2' })
    await manager.handleHostCall('type_text', { window: { id: 101 }, text: 'hi' }, other)
    expect(other.requestApproval).toHaveBeenCalledTimes(1)
  })

  it('lists only windows of allowed apps with runtime-resolved identity', async () => {
    const { manager, context } = setup()

    const windows = await manager.handleHostCall('list_windows', {}, context())

    expect(windows).toEqual([{ id: 101, pid: 11, title: 'Untitled - Notepad', app: { id: NOTEPAD.id, displayName: 'Notepad' } }])
  })

  it('returns observations, emits screenshots and binds element indexes to the latest snapshot', async () => {
    const { manager, drivers, context } = setup()
    const ctx = context()

    const state = await manager.handleHostCall('get_window_state', { window: { id: 101 }, include_text: true }, ctx)
    await manager.handleHostCall('click', { window: { id: 101 }, element_index: 0 }, ctx)

    expect(state).toMatchObject({
      screenshots: [{ id: 'window', width: 800, height: 600 }],
      accessibility: { tree: expect.stringContaining('[0] Edit "Body"'), selected_elements: ['[0] Edit "Body" [value="hi"]'] }
    })
    expect(ctx.emitImage).toHaveBeenCalledWith({ mediaType: 'image/png', dataBase64: 'cG5n' })
    expect(drivers[0].calls.at(-1)).toMatchObject({
      tool: 'click',
      args: { pid: 11, window_id: 101, element_index: 0, snapshot_id: 'snap-1', delivery_mode: 'foreground' }
    })
  })

  it('rejects a concurrent request instead of queueing it', async () => {
    const { manager, drivers, context } = setup()
    let release!: () => void
    const first = manager.handleHostCall('list_windows', {}, context())
    await vi.waitFor(() => expect(drivers).toHaveLength(1), { interval: 1 })
    drivers[0].block = new Promise((resolve) => { release = resolve })
    await first
    const blocked = manager.handleHostCall('list_windows', {}, context())
    await vi.waitFor(() => expect(drivers[0].calls.length).toBeGreaterThan(1), { interval: 1 })

    await expect(manager.handleHostCall('list_windows', {}, context({ threadId: 'thread-2' })))
      .rejects.toThrow(/^computer_use_busy/)
    release()
    await blocked
  })

  it('stops the turn on request and fails later calls in that turn only', async () => {
    const { manager, drivers, indicator, context } = setup()
    await manager.handleHostCall('list_windows', {}, context())
    expect(indicator.show).toHaveBeenCalledTimes(1)
    const onStop = indicator.show.mock.calls[0][0] as () => void

    onStop()

    expect(drivers[0].killed).toBe(1)
    expect(indicator.hide).toHaveBeenCalled()
    await expect(manager.handleHostCall('list_windows', {}, context())).rejects.toThrow(/^computer_use_stopped/)
    await expect(manager.handleHostCall('list_windows', {}, context({ turnId: 'turn-2' }))).resolves.toBeDefined()
  })

  it('withdraws a pending approval when the user stops computer use', async () => {
    const { manager, indicator, context } = setup()
    const withdrawn = vi.fn()
    const call = manager.handleHostCall('type_text', { window: { id: 101 }, text: 'hi' }, context({
      requestApproval: (_app, stopped) => new Promise((resolve) => {
        stopped.addEventListener('abort', () => { withdrawn(); resolve(false) })
        ;(indicator.show.mock.calls[0][0] as () => void)()
      })
    }))

    await expect(call).rejects.toThrow(/^computer_use_stopped/)
    expect(withdrawn).toHaveBeenCalledTimes(1)
  })

  it('yields when the user takes over while the agent cursor is travelling', async () => {
    const { manager, drivers, indicator, context, user } = setup({ alwaysAllowed: [{ id: NOTEPAD.id, displayName: 'Notepad' }] })
    const ctx = context()
    await manager.handleHostCall('get_window_state', { window: { id: 101 } }, ctx)
    indicator.moveCursor.mockImplementation(async () => { user.cursor = { x: 640, y: 360 } })

    await expect(manager.handleHostCall('click', { window: { id: 101 }, x: 10, y: 20 }, ctx))
      .rejects.toThrow(/^user_input_detected/)
    expect(drivers[0].calls.some((call) => call.tool === 'click')).toBe(false)
  })

  it('closes the driver when the owning turn ends', async () => {
    const { manager, drivers, context } = setup()
    await manager.handleHostCall('list_windows', {}, context())
    expect(manager.hasActiveTurn('thread-1', 'turn-1')).toBe(true)

    manager.handleTurnEnded('thread-1', 'turn-1')

    await vi.waitFor(() => expect(drivers[0].closed).toBe(1), { interval: 1 })
    expect(manager.hasActiveTurn('thread-1', 'turn-1')).toBe(false)
  })

  it('suspends the Escape shortcut while injecting Escape and rejects Windows-logo chords', async () => {
    const { manager, indicator, context } = setup({ alwaysAllowed: [{ id: NOTEPAD.id, displayName: 'Notepad' }] })
    const ctx = context()

    await manager.handleHostCall('press_key', { window: { id: 101 }, key: 'Escape' }, ctx)
    await expect(manager.handleHostCall('press_key', { window: { id: 101 }, key: 'super+r' }, ctx))
      .rejects.toThrow(/^invalid_key/)

    expect(indicator.suspendEscape).toHaveBeenCalledTimes(1)
  })

  it('refuses input after the user moves the pointer until the window is observed again', async () => {
    const { manager, drivers, context, user } = setup({ alwaysAllowed: [{ id: NOTEPAD.id, displayName: 'Notepad' }] })
    const ctx = context()
    await manager.handleHostCall('get_window_state', { window: { id: 101 }, include_text: true }, ctx)

    user.cursor = { x: 640, y: 360 }

    await expect(manager.handleHostCall('click', { window: { id: 101 }, x: 10, y: 20 }, ctx))
      .rejects.toThrow(/^user_input_detected/)
    await manager.handleHostCall('set_value', { window: { id: 101 }, element_index: 0, value: 'hi' }, ctx)
    expect(drivers[0].calls.some((call) => call.tool === 'click')).toBe(false)

    await manager.handleHostCall('get_window_state', { window: { id: 101 } }, ctx)
    await manager.handleHostCall('click', { window: { id: 101 }, x: 10, y: 20 }, ctx)
    expect(drivers[0].calls.at(-1)?.tool).toBe('click')
  })

  it('notices input that arrives while an action runs, and refuses the next one until the window is observed', async () => {
    const { manager, drivers, windows, context } = setup({ alwaysAllowed: [{ id: NOTEPAD.id, displayName: 'Notepad' }] })
    const ctx = context()
    await manager.handleHostCall('get_window_state', { window: { id: 101 } }, ctx)
    windows.userInputs.mockImplementationOnce(async () => {
      const before = windows.inputs
      windows.inputs += 1
      return before
    })

    await manager.handleHostCall('type_text', { window: { id: 101 }, text: 'hi' }, ctx)
    await expect(manager.handleHostCall('type_text', { window: { id: 101 }, text: 'there' }, ctx))
      .rejects.toThrow(/^user_input_detected/)
    expect(drivers[0].calls.filter((call) => call.tool === 'type_text')).toHaveLength(1)
    expect(windows.userInputs).toHaveBeenLastCalledWith(false)

    await manager.handleHostCall('get_window_state', { window: { id: 101 } }, ctx)
    await manager.handleHostCall('type_text', { window: { id: 101 }, text: 'there' }, ctx)
    expect(drivers[0].calls.at(-1)?.tool).toBe('type_text')
  })

  it('detects keyboard input from system idle time without mistaking its own input for the user', async () => {
    const { manager, context, user } = setup({ alwaysAllowed: [{ id: NOTEPAD.id, displayName: 'Notepad' }] })
    const ctx = context()
    await manager.handleHostCall('type_text', { window: { id: 101 }, text: 'hi' }, ctx)

    user.now = 5000
    user.idleSeconds = 5
    await manager.handleHostCall('press_key', { window: { id: 101 }, key: 'Return' }, ctx)

    user.now = 10_000
    user.idleSeconds = 1
    await expect(manager.handleHostCall('press_key', { window: { id: 101 }, key: 'Return' }, ctx))
      .rejects.toThrow(/^user_input_detected/)
  })

  it('does not treat answering an approval as input to yield to', async () => {
    const { manager, drivers, context, user } = setup()
    const ctx = context({
      requestApproval: vi.fn(async () => {
        user.cursor = { x: 900, y: 500 }
        return true
      })
    })

    await manager.handleHostCall('press_key', { window: { id: 101 }, key: 'F5' }, ctx)

    expect(drivers[0].calls.at(-1)?.tool).toBe('press_key')
  })

  it('groups windows under their app and includes running apps the Start menu does not list', async () => {
    const { manager, context } = setup()

    const apps = await manager.handleHostCall('list_apps', {}, context())

    expect(apps).toEqual([
      { id: 'C:\\Apps\\Ledger.exe', displayName: 'Ledger', isRunning: false, windows: [] },
      { id: NOTEPAD.id, displayName: 'Notepad', isRunning: true, windows: [expect.objectContaining({ id: 101 })] }
    ])
  })

  it.runIf(process.platform === 'win32')('launches an .exe by path once approved, and refuses other files', async () => {
    const { manager, drivers, context } = setup()
    const ctx = context()
    const folder = await mkdtemp(join(tmpdir(), 'dotcraft-launch-'))
    try {
      const exe = join(folder, 'tool.exe')
      const own = join(folder, 'dotcraft.exe')
      await Promise.all([writeFile(exe, ''), writeFile(own, ''), writeFile(join(folder, 'notes.txt'), '')])
      await manager.handleHostCall('launch_app', { app: exe }, ctx)

      const id = await realpath(exe)
      expect(ctx.requestApproval).toHaveBeenCalledWith({ id, displayName: 'Tool' }, expect.any(AbortSignal))
      expect(drivers[0].calls.at(-1)).toEqual({ tool: 'launch_app', args: { path: id } })
      await expect(manager.handleHostCall('launch_app', { app: own }, ctx)).rejects.toThrow(/^app_blocked/)
      for (const app of [join(folder, 'missing.exe'), join(folder, 'notes.txt'), 'tool.exe']) {
        await expect(manager.handleHostCall('launch_app', { app }, ctx)).rejects.toThrow(/^invalid_arguments/)
      }
      expect(drivers[0].calls).toHaveLength(1)
    } finally {
      await rm(folder, { recursive: true, force: true })
    }
  })

  it('reports the focus and clicks inside an open menu through its own screenshot', async () => {
    const { manager, drivers, windows, indicator, context } = setup({ alwaysAllowed: [{ id: NOTEPAD.id, displayName: 'Notepad' }] })
    const ctx = context()
    windows.observation = {
      bounds: NOTEPAD_BOUNDS,
      popups: [{ hwnd: 303, bounds: { x: 900, y: 700, width: 200, height: 400 }, x: 900, y: 700, scale: 2, width: 100, height: 200, png: 'bWVudQ==' }],
      focus: { role: 'Edit', name: 'Body', frame: { x: 300, y: 200, w: 40, h: 20 }, selectedText: 'picked' }
    }

    const state = await manager.handleHostCall('get_window_state', { window: { id: 101 }, include_text: true }, ctx)
    await manager.handleHostCall('scroll', { window: { id: 101 }, screenshot_id: 'popup-1', x: 10, y: 20, scrollY: 1 }, ctx)
    expect(drivers[0].calls.at(-1)?.args).toMatchObject({ x: 820, y: 690 })
    await manager.handleHostCall('click', { window: { id: 101 }, screenshot_id: 'popup-1', x: 10, y: 20 }, ctx)

    expect(state).toMatchObject({
      screenshots: [{ id: 'window' }, { id: 'popup-1', width: 100, height: 200 }],
      accessibility: { focused_element: '[0] Edit "Body" [value="hi"]', selected_text: 'picked' }
    })
    expect(ctx.emitImage).toHaveBeenLastCalledWith({ mediaType: 'image/png', dataBase64: 'bWVudQ==' })
    expect(indicator.moveCursor).toHaveBeenLastCalledWith({ x: 920, y: 740 })
    expect(drivers[0].calls.at(-1)).toEqual({ tool: 'click', args: expect.objectContaining({ window_id: 101, x: 410, y: 345 }) })

    windows.observation = { ...windows.observation, popups: [] }
    await expect(manager.handleHostCall('click', { window: { id: 101 }, screenshot_id: 'popup-1', x: 10, y: 20 }, ctx))
      .rejects.toThrow(/^window_changed/)
  })

  it('brings a window behind others to the front before acting, and sends nothing when the target moved or is covered', async () => {
    const { manager, drivers, windows, context } = setup({ alwaysAllowed: [{ id: NOTEPAD.id, displayName: 'Notepad' }] })
    const ctx = context()
    await manager.handleHostCall('get_window_state', { window: { id: 101 } }, ctx)
    const click = () => manager.handleHostCall('click', { window: { id: 101 }, x: 10, y: 20 }, ctx)

    windows.foreground = false
    await click()
    expect(drivers[0].calls.map((call) => call.tool)).toEqual(['get_window_state', 'bring_to_front', 'click'])

    windows.foreground = true
    windows.cover = { title: 'Reminder', app: 'Calendar', popup: false }
    await expect(click()).rejects.toThrow(/^window_covered: "Reminder" \(Calendar\)/)
    windows.cover = null
    windows.bounds = { ...NOTEPAD_BOUNDS, x: 140 }
    await expect(click()).rejects.toThrow(/^window_changed/)
    expect(drivers[0].calls).toHaveLength(3)
  })

  it('checks the target after the cursor arrives, and sends no input once the run is cancelled', async () => {
    const { manager, drivers, windows, indicator, context } = setup({ alwaysAllowed: [{ id: NOTEPAD.id, displayName: 'Notepad' }] })
    const cancelled = new AbortController()
    const ctx = context({ signal: cancelled.signal })
    await manager.handleHostCall('get_window_state', { window: { id: 101 } }, ctx)

    indicator.moveCursor.mockImplementationOnce(async () => { windows.cover = { title: 'Reminder', app: 'Calendar', popup: false } })
    await expect(manager.handleHostCall('click', { window: { id: 101 }, x: 10, y: 20 }, ctx)).rejects.toThrow(/^window_covered/)

    windows.cover = null
    windows.check.mockImplementationOnce(async () => {
      cancelled.abort()
      return { foreground: true, covers: [], bounds: [] }
    })
    await expect(manager.handleHostCall('type_text', { window: { id: 101 }, text: 'hi' }, ctx)).rejects.toThrow()
    expect(drivers[0].calls.map((call) => call.tool)).toEqual(['get_window_state'])
  })

  it('performs secondary actions on observed elements, and not after the user stops computer use', async () => {
    const { manager, windows, indicator, context } = setup({ alwaysAllowed: [{ id: NOTEPAD.id, displayName: 'Notepad' }] })
    const ctx = context()
    await manager.handleHostCall('get_window_state', { window: { id: 101 }, include_text: true }, ctx)
    const act = (action: string) => manager.handleHostCall('perform_secondary_action', { window: { id: 101 }, element_index: 0, action }, ctx)

    await act('Scroll Down')
    await expect(act('close')).rejects.toThrow(/^invalid_arguments/)
    expect(windows.act).toHaveBeenCalledWith(101, { role: 'Edit', name: 'Body', frame: { x: 300, y: 200, w: 40, h: 20 }, action: 'scroll_down' })

    indicator.moveCursor.mockImplementation(async () => manager.stop('user'))
    await expect(act('expand')).rejects.toThrow(/^computer_use_stopped/)
    expect(windows.act).toHaveBeenCalledTimes(1)
  })
})
