import { EventEmitter } from 'node:events'
import type { MenuItemConstructorOptions, WebContents } from 'electron'
import { beforeEach, expect, it, vi } from 'vitest'
import { showTextContextMenu } from '../textContextMenu'

const native = vi.hoisted(() => ({ build: vi.fn(), from: vi.fn(), popup: vi.fn() }))
vi.mock('electron', () => ({
  BrowserWindow: { fromWebContents: native.from },
  Menu: { buildFromTemplate: native.build },
}))

beforeEach(() => {
  vi.clearAllMocks()
  native.build.mockReturnValue({ popup: native.popup })
})

function setup(selectionText = 'A & 中文\nB', editable = false) {
  const sender = Object.assign(new EventEmitter(), { isDestroyed: () => false, getZoomFactor: () => 1.25,
    cut: vi.fn(), copy: vi.fn(), paste: vi.fn(), selectAll: vi.fn() })
  const window = { webContents: sender, isDestroyed: () => false }
  native.from.mockReturnValue(window)
  const open = vi.fn(async (_url: string) => {})
  const completion = showTextContextMenu(sender as unknown as WebContents,
    { x: 20, y: 40, selectionText, editable }, 'en', open)
  const items = native.build.mock.calls[0][0] as MenuItemConstructorOptions[]
  return { sender, window, open, completion, items, close: () => native.popup.mock.calls[0][0].callback() }
}

it('searches the exact selection in the external browser and completes after dismissal', async () => {
  const { items, open, completion, close, sender, window } = setup()
  const finished = vi.fn()
  void completion.then(finished)
  items[0].click?.(undefined as never, undefined as never, undefined as never)
  expect(new URL(open.mock.calls[0][0]).searchParams.get('q')).toBe('A & 中文\nB')
  expect(new URL(open.mock.calls[0][0]).origin).toBe('https://www.google.com')
  expect(native.popup).toHaveBeenCalledWith(expect.objectContaining({ window, x: 25, y: 50 }))
  await Promise.resolve()
  expect(finished).not.toHaveBeenCalled()
  close()
  await completion
  expect(sender.listenerCount('destroyed')).toBe(0)
})

it('copies and selects using only the requesting WebContents', async () => {
  const { sender, items, completion, close } = setup()
  items.find((item) => item.accelerator === 'CmdOrCtrl+C')!.click?.(undefined as never, undefined as never, undefined as never)
  expect(sender.copy).toHaveBeenCalledOnce()
  if (process.platform !== 'darwin') {
    items.at(-1)!.click?.(undefined as never, undefined as never, undefined as never)
    expect(sender.selectAll).toHaveBeenCalledOnce()
  }
  close()
  await completion
})

it.skipIf(process.platform === 'darwin')('offers only native select-all without a selection', async () => {
  const { sender, items, open, completion, close } = setup('')
  expect(items).toHaveLength(1)
  expect(items[0].label).toBe('Select all')
  items[0].click?.(undefined as never, undefined as never, undefined as never)
  expect(sender.selectAll).toHaveBeenCalledOnce()
  expect(sender.copy).not.toHaveBeenCalled()
  expect(open).not.toHaveBeenCalled()
  close()
  await completion
})

it('cuts and pastes in editable text through the requesting WebContents', () => {
  const { sender, items } = setup('text', true)
  for (const key of ['X', 'V']) {
    items.find((item) => item.accelerator === `CmdOrCtrl+${key}`)!.click?.(undefined as never, undefined as never, undefined as never)
  }
  expect(sender.cut).toHaveBeenCalledOnce()
  expect(sender.paste).toHaveBeenCalledOnce()
})

it('disables cut and copy but not paste in editable text without a selection', () => {
  const { items } = setup('', true)
  const enabled = Object.fromEntries(items.map((item) => [item.accelerator, item.enabled]))
  expect(enabled).toMatchObject({ 'CmdOrCtrl+X': false, 'CmdOrCtrl+C': false, 'CmdOrCtrl+V': true })
})

it('rejects embedded-page senders and invalid requests', async () => {
  const sender = { isDestroyed: () => false } as WebContents
  native.from.mockReturnValue({ webContents: {}, isDestroyed: () => false })
  await showTextContextMenu(sender, { x: 0, y: 0, selectionText: 'text' }, 'en', vi.fn())
  expect(native.build).not.toHaveBeenCalled()
  await expect(showTextContextMenu(sender, { x: NaN, y: 0, selectionText: '' }, 'en', vi.fn())).rejects.toThrow()
})

it('settles when its source closes and propagates external-open failures', async () => {
  const { items, open, completion, close } = setup()
  open.mockRejectedValueOnce(new Error('Open failed'))
  items[0].click?.(undefined as never, undefined as never, undefined as never)
  close()
  await expect(completion).rejects.toThrow('Open failed')
  const next = setup()
  next.sender.emit('destroyed')
  await next.completion
  expect(next.sender.listenerCount('destroyed')).toBe(0)
  native.popup.mockImplementationOnce(() => { throw new Error('Popup failed') })
  const failed = setup()
  await expect(failed.completion).rejects.toThrow('Popup failed')
  expect(failed.sender.listenerCount('destroyed')).toBe(0)
})
