import { execFile } from 'node:child_process'
import { shell } from 'electron'
import { resolveWindowsAppUserModelId } from './appIdentity'

const CURRENT_VERSION = 'HKCU\\Software\\Microsoft\\Windows\\CurrentVersion'

type ReadValue = (key: string, name: string) => Promise<string | null>

const readRegistryValue: ReadValue = (key, name) => new Promise((resolve) => {
  execFile('reg', ['query', key, '/v', name], { windowsHide: true, timeout: 3_000 }, (error, stdout) => {
    resolve(error ? null : String(stdout).match(/REG_DWORD\s+(0x[\da-f]+)/i)?.[1] ?? null)
  })
})

/** Windows writes these values only after the user changes them, so a missing value means on. */
export async function areSystemNotificationsOff(read: ReadValue = readRegistryValue): Promise<boolean> {
  if (process.platform !== 'win32') return false
  const values = await Promise.all([
    read(`${CURRENT_VERSION}\\PushNotifications`, 'ToastEnabled'),
    read(`${CURRENT_VERSION}\\Notifications\\Settings\\${resolveWindowsAppUserModelId()}`, 'Enabled')
  ])
  return values.some((value) => value !== null && Number(value) === 0)
}

export function openSystemNotificationSettings(): Promise<void> {
  return shell.openExternal('ms-settings:notifications')
}
