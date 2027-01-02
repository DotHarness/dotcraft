import { execFile } from 'node:child_process'
import { win32 } from 'node:path'
import type { DesktopApp } from '../../shared/desktopApps'
import { isBlockedApp } from './blockedApps'

const START_APPS_SCRIPT = String.raw`$ErrorActionPreference = 'Stop'
$ProgressPreference = 'SilentlyContinue'
[Console]::OutputEncoding = [System.Text.Encoding]::UTF8
$folder = (New-Object -ComObject Shell.Application).NameSpace('shell:AppsFolder')
$apps = foreach ($item in $folder.Items()) {
  [pscustomobject]@{ name = $item.Name; appId = $item.Path; target = $item.ExtendedProperty('System.Link.TargetParsingPath') }
}
$running = Get-Process | Where-Object { $_.MainWindowHandle -ne 0 -and $_.Path } | ForEach-Object { $_.Path } | Sort-Object -Unique
ConvertTo-Json -InputObject @{ apps = @($apps); running = @($running) } -Compress -Depth 3`

interface StartAppsOutput {
  apps?: Array<{ name?: unknown; appId?: unknown; target?: unknown }>
  running?: unknown[]
}

function packageFamily(path: string): string | null {
  const match = /\\WindowsApps\\([^_\\]+)_[^\\]*_([^_\\]+)\\/i.exec(path)
  return match ? `${match[1]}_${match[2]}`.toLowerCase() : null
}

export function toDesktopApps(output: StartAppsOutput, ownExecutable = process.execPath): DesktopApp[] {
  const runningPaths = new Set<string>()
  const runningPackages = new Set<string>()
  for (const path of output.running ?? []) {
    if (typeof path !== 'string') continue
    const family = packageFamily(path)
    if (family) runningPackages.add(family)
    else runningPaths.add(path.toLowerCase())
  }

  const apps = new Map<string, DesktopApp>()
  for (const { name, appId, target } of output.apps ?? []) {
    if (typeof name !== 'string' || !name.trim() || typeof appId !== 'string') continue
    const packaged = appId.includes('!')
    const id = packaged ? appId : typeof target === 'string' && /\.exe$/i.test(target) ? target : null
    if (!id || isBlockedApp(id, undefined, ownExecutable)) continue
    if (!packaged && /^(unins|msiexec)|uninst/i.test(win32.basename(id))) continue
    const key = id.toLowerCase()
    const displayName = name.trim()
    const known = apps.get(key)
    // Shortcuts that only add arguments share an executable; the shortest name is the application itself.
    if (known && known.displayName.length <= displayName.length) continue
    const isRunning = packaged ? runningPackages.has(key.split('!')[0]!) : runningPaths.has(key)
    apps.set(key, { id, displayName, isRunning })
  }
  return [...apps.values()].sort((a, b) => a.displayName.localeCompare(b.displayName))
}

export function listDesktopApps(): Promise<DesktopApp[]> {
  if (process.platform !== 'win32') return Promise.resolve([])
  const encoded = Buffer.from(START_APPS_SCRIPT, 'utf16le').toString('base64')
  return new Promise((resolve, reject) => {
    execFile(
      'powershell.exe',
      ['-NoProfile', '-NonInteractive', '-ExecutionPolicy', 'Bypass', '-EncodedCommand', encoded],
      { windowsHide: true, timeout: 20_000, maxBuffer: 4 * 1024 * 1024 },
      (error, stdout) => {
        if (error) return reject(error)
        try {
          resolve(toDesktopApps(JSON.parse(stdout) as StartAppsOutput))
        } catch (parseError) {
          reject(parseError)
        }
      })
  })
}
