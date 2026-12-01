export type BrowserFinalizeKeepStatus = 'handoff' | 'deliverable'

export function stringParam(params: Record<string, unknown>, key: string): string | undefined {
  const value = params[key]
  return typeof value === 'string' && value.trim() ? value.trim() : undefined
}

export function objectParam(params: Record<string, unknown>, key: string): Record<string, unknown> | null {
  const value = params[key]
  return value && typeof value === 'object' && !Array.isArray(value)
    ? value as Record<string, unknown>
    : null
}

export function positiveIntegerParam(params: Record<string, unknown>, key: string): number | null {
  return positiveIntegerFromUnknown(params[key])
}

function positiveIntegerFromUnknown(value: unknown): number | null {
  const numeric = Number(value)
  return Number.isInteger(numeric) && numeric > 0 ? numeric : null
}

export function parseBackendFinalizeKeep(value: unknown): Map<number, BrowserFinalizeKeepStatus> {
  if (value == null) return new Map()
  if (!Array.isArray(value)) throw new Error('finalizeTabs keep must be an array of { tabId, status: "deliverable"|"handoff" } entries.')
  const keep = new Map<number, BrowserFinalizeKeepStatus>()
  for (const item of value) {
    if (!item || typeof item !== 'object' || Array.isArray(item)) {
      throw new Error('finalizeTabs keep entries must be objects shaped like { tabId, status: "deliverable"|"handoff" }.')
    }
    const entry = item as Record<string, unknown>
    const id = positiveIntegerFromUnknown(entry.tabId ?? entry.tab_id ?? entry.id)
    const status = entry.status
    if (!id) throw new Error('finalizeTabs keep entries require a positive integer tabId; use { tabId, status: "deliverable"|"handoff" }.')
    if (status !== 'handoff' && status !== 'deliverable') {
      throw new Error('finalizeTabs keep entries must include status "handoff" or "deliverable"; use { tabId, status: "deliverable"|"handoff" }.')
    }
    keep.set(id, status)
  }
  return keep
}
