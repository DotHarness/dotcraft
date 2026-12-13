import { normalizeStartScreenMode } from '../shared/startupSessionRestore'
import type { AppSettings } from './settings'
import { hasNoWorkspaceArg, hasRemoteEndpointArg } from './workspaceArgs'

export interface StartupSessionRestoreInput {
  workspace: string | null
  argv: readonly string[]
  settings: Pick<AppSettings, 'startScreen'>
  hasPendingNavigation: boolean
}

function hasExplicitWorkspaceArg(argv: readonly string[]): boolean {
  const index = argv.indexOf('--workspace')
  return index !== -1 && Boolean(argv[index + 1])
}

export function shouldRestoreLastSession(input: StartupSessionRestoreInput): boolean {
  if (!input.workspace) return false
  if (normalizeStartScreenMode(input.settings.startScreen) !== 'last') return false
  if (input.hasPendingNavigation) return false
  const { argv } = input
  if (hasNoWorkspaceArg(argv) || hasRemoteEndpointArg(argv) || hasExplicitWorkspaceArg(argv)) return false
  if (argv.some((arg) => arg.startsWith('dotcraft://'))) return false
  return true
}
