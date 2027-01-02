import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import { areSystemNotificationsOff } from '../systemNotifications'

vi.mock('electron', () => ({ app: { isPackaged: true }, shell: {} }))

const platform = Object.getOwnPropertyDescriptor(process, 'platform')!
beforeEach(() => Object.defineProperty(process, 'platform', { ...platform, value: 'win32' }))
afterEach(() => Object.defineProperty(process, 'platform', platform))

it.each([
  ['unchanged', {}, false],
  ['on', { ToastEnabled: '0x1', Enabled: '0x1' }, false],
  ['off for every app', { ToastEnabled: '0x0' }, true],
  ['off for DotCraft', { ToastEnabled: '0x1', Enabled: '0x0' }, true]
])('reads Windows notifications that are %s', async (_name, values: Record<string, string>, off) => {
  expect(await areSystemNotificationsOff(async (_key, name) => values[name] ?? null)).toBe(off)
})
