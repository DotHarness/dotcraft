import { basename } from 'node:path'

export interface ResolvedWindowApp {
  hwnd: number
  /** Process that owns the top-level window; the driver addresses windows through it. */
  windowPid: number
  id: string
  displayName: string
  exePath?: string
}

export interface IdentityRow {
  hwnd?: unknown
  windowPid?: unknown
  exePath?: unknown
  aumid?: unknown
  displayName?: unknown
}

export function toResolvedWindowApp(row: IdentityRow): ResolvedWindowApp | null {
  const hwnd = typeof row.hwnd === 'number' ? row.hwnd : Number.NaN
  const windowPid = typeof row.windowPid === 'number' ? row.windowPid : Number.NaN
  const exePath = typeof row.exePath === 'string' && row.exePath ? row.exePath : undefined
  const aumid = typeof row.aumid === 'string' && row.aumid ? row.aumid : undefined
  if (!Number.isFinite(hwnd) || !Number.isFinite(windowPid)) return null
  const id = aumid ?? exePath
  if (!id) return null
  const named = typeof row.displayName === 'string' ? row.displayName.trim() : ''
  const displayName = named || (exePath ? basename(exePath).replace(/\.exe$/i, '') : id)
  return { hwnd, windowPid, id, displayName, exePath }
}
