import { create } from 'zustand'
import type { AppServerConnectionSource } from '../../shared/appServerBoundary'

export type McpTransport = 'stdio' | 'streamableHttp'
export type McpStartupState = 'idle' | 'starting' | 'ready' | 'error' | 'disabled'
export type McpAuthStatus = 'unsupported' | 'notLoggedIn' | 'bearerToken' | 'oAuth'

export interface McpRuntimeToolWire {
  name?: string
  description?: string | null
  inputSchema?: unknown
  outputSchema?: unknown
}

export interface McpServerOriginWire {
  kind: 'workspace' | 'user' | 'plugin'
  pluginId?: string | null
  pluginDisplayName?: string | null
  declaredName?: string | null
}

export type McpOAuthConfigWire = import('@dotcraft/sdk/contracts').McpOAuthConfig

export interface McpServerConfigWire {
  name: string
  enabled: boolean
  transport: McpTransport
  command?: string | null
  args?: string[] | null
  env?: Record<string, string> | null
  envVars?: string[] | null
  cwd?: string | null
  url?: string | null
  bearerTokenEnvVar?: string | null
  oauth?: McpOAuthConfigWire | null
  httpHeaders?: Record<string, string> | null
  envHttpHeaders?: Record<string, string> | null
  startupTimeoutSec?: number | null
  toolTimeoutSec?: number | null
  origin?: McpServerOriginWire | null
  readOnly?: boolean
}

export interface McpServerStatusWire {
  name: string
  enabled: boolean
  startupState: McpStartupState
  toolCount?: number | null
  tools?: Record<string, McpRuntimeToolWire> | null
  resourceCount?: number | null
  resourceTemplateCount?: number | null
  lastError?: string | null
  authStatus?: McpAuthStatus | null
  failureReason?: 'reauthenticationRequired' | null
  transport: McpTransport
  origin?: McpServerOriginWire | null
  readOnly?: boolean
}

export interface McpStartupStat {
  status: 'ready' | 'failed'
  durationMs: number
  receivedAtMs: number
  pluginId?: string | null
  originKind?: string
  transport?: string | null
}

type StartupStats = Record<string, McpStartupStat>

function storageKey(connectionKey: string): string {
  return 'dotcraft.mcpStartupStats:' + connectionKey
}

export function readMcpStartupStats(connectionKey: string): StartupStats {
  try {
    const raw = localStorage.getItem(storageKey(connectionKey))
    if (!raw) return {}
    const stats = JSON.parse(raw) as StartupStats
    return Object.fromEntries(Object.entries(stats).filter(([, stat]) =>
      (stat?.status === 'ready' || stat?.status === 'failed')
      && Number.isFinite(stat.durationMs) && stat.durationMs >= 0
      && Number.isFinite(stat.receivedAtMs)))
  } catch {
    return {}
  }
}

function normalizeKey(name: string): string {
  return name.trim().toLowerCase()
}

export interface McpCatalog {
  scope: AppServerConnectionSource
  revision: number
  servers?: McpServerConfigWire[]
  statuses: Record<string, McpServerStatusWire>
  error: string | null
  refreshing: boolean
  expiresAt: number
}

interface McpStore {
  catalog: McpCatalog | null
  startupStatsByWorkspace: Record<string, StartupStats>
  catalogRevision: number
  invalidateCatalog(): void
  setStartupStat(connectionKey: string, name: string, stat: McpStartupStat): void
  reset(): void
}

export const useMcpStore = create<McpStore>((set) => ({
  catalog: null,
  startupStatsByWorkspace: {},
  catalogRevision: 0,

  invalidateCatalog() {
    set((state) => ({ catalogRevision: state.catalogRevision + 1 }))
  },

  setStartupStat(connectionKey, name, stat) {
    set((state) => {
      const previous = state.startupStatsByWorkspace[connectionKey] ?? readMcpStartupStats(connectionKey)
      const stats = { ...previous, [normalizeKey(name)]: stat }
      try {
        localStorage.setItem(storageKey(connectionKey), JSON.stringify(stats))
      } catch {
      }
      return { startupStatsByWorkspace: { ...state.startupStatsByWorkspace, [connectionKey]: stats } }
    })
  },

  reset() {
    set((state) => ({
      catalog: null,
      startupStatsByWorkspace: {},
      catalogRevision: state.catalogRevision + 1
    }))
  }
}))
