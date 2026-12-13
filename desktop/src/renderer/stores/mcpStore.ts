import { create } from 'zustand'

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
  completedAtMs: number
}

const STARTUP_STATS_STORAGE_KEY = 'dotcraft:mcp-startup-stats'

function normalizeKey(name: string): string {
  return name.trim().toLowerCase()
}

function readPersistedStartupStats(): Record<string, McpStartupStat> {
  try {
    const raw = window.localStorage.getItem(STARTUP_STATS_STORAGE_KEY)
    if (!raw) return {}
    const parsed = JSON.parse(raw) as Record<string, unknown>
    if (!parsed || typeof parsed !== 'object') return {}
    const next: Record<string, McpStartupStat> = {}
    for (const [key, value] of Object.entries(parsed)) {
      if (!value || typeof value !== 'object') continue
      const candidate = value as Partial<McpStartupStat>
      if (
        (candidate.status === 'ready' || candidate.status === 'failed')
        && typeof candidate.durationMs === 'number'
        && Number.isFinite(candidate.durationMs)
        && candidate.durationMs >= 0
        && typeof candidate.completedAtMs === 'number'
        && Number.isFinite(candidate.completedAtMs)
      ) {
        next[normalizeKey(key)] = {
          status: candidate.status,
          durationMs: candidate.durationMs,
          completedAtMs: candidate.completedAtMs
        }
      }
    }
    return next
  } catch {
    return {}
  }
}

function persistStartupStats(stats: Record<string, McpStartupStat>): void {
  try {
    window.localStorage.setItem(STARTUP_STATS_STORAGE_KEY, JSON.stringify(stats))
  } catch {
  }
}

interface McpStore {
  statuses: Record<string, McpServerStatusWire>
  startupStats: Record<string, McpStartupStat>
  startupStartedAtMs: Record<string, number>
  catalogRevision: number
  invalidateCatalog(): void
  setStatuses(statuses: McpServerStatusWire[]): void
  setStartupStats(stats: Record<string, McpStartupStat>): void
  markStartupStarted(name: string, startedAtMs?: number): void
  recordStartupResult(name: string, status: 'ready' | 'failed', durationMs?: number, completedAtMs?: number): void
  reset(): void
}

export const useMcpStore = create<McpStore>((set) => ({
  statuses: {},
  startupStats: readPersistedStartupStats(),
  startupStartedAtMs: {},
  catalogRevision: 0,

  invalidateCatalog() {
    set((state) => ({ catalogRevision: state.catalogRevision + 1 }))
  },

  setStatuses(statuses) {
    const next: Record<string, McpServerStatusWire> = {}
    for (const status of statuses) {
      next[normalizeKey(status.name)] = status
    }
    set({ statuses: next })
  },

  setStartupStats(stats) {
    const normalized: Record<string, McpStartupStat> = {}
    for (const [key, stat] of Object.entries(stats)) {
      normalized[normalizeKey(key)] = stat
    }
    persistStartupStats(normalized)
    set({ startupStats: normalized })
  },

  markStartupStarted(name, startedAtMs = Date.now()) {
    const key = normalizeKey(name)
    if (!key) return
    set((state) => ({
      startupStartedAtMs: { ...state.startupStartedAtMs, [key]: startedAtMs }
    }))
  },

  recordStartupResult(name, status, explicitDurationMs, completedAtMs = Date.now()) {
    const key = normalizeKey(name)
    if (!key) return
    set((state) => {
      const startedAt = state.startupStartedAtMs[key]
      const { [key]: _removed, ...remainingStarted } = state.startupStartedAtMs
      const durationMs = typeof explicitDurationMs === 'number'
        ? Math.max(0, explicitDurationMs)
        : typeof startedAt === 'number'
          ? Math.max(1, completedAtMs - startedAt)
          : null
      if (durationMs == null) {
        return { startupStartedAtMs: remainingStarted }
      }
      const nextStats = {
        ...state.startupStats,
        [key]: { status, durationMs, completedAtMs }
      }
      persistStartupStats(nextStats)
      return {
        startupStats: nextStats,
        startupStartedAtMs: remainingStarted
      }
    })
  },

  reset() {
    set((state) => ({
      statuses: {},
      startupStartedAtMs: {},
      catalogRevision: state.catalogRevision + 1
    }))
  }
}))
