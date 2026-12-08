import type { AddTabMenuAction } from './addTabMenu'

const ACTIONS: ReadonlySet<string> = new Set<AddTabMenuAction>([
  'openFile', 'newBrowser', 'newTerminal', 'newChanges', 'newPlan', 'newSubagents', 'newBoard', 'newSideChat', 'newConductor'
])
const MAX_USES = 200

export const NEW_TAB_SHORTCUT_USE_WINDOW_MS = 7 * 24 * 60 * 60 * 1000

export interface NewTabShortcutUse {
  action: AddTabMenuAction
  at: number
}

/** `pins` stays null until the user first pins, unpins, or reorders. Until then tiles follow recent use. */
export interface NewTabShortcuts {
  pins: AddTabMenuAction[] | null
  order: AddTabMenuAction[]
  uses: NewTabShortcutUse[]
}

export const DEFAULT_NEW_TAB_SHORTCUTS: NewTabShortcuts = { pins: null, order: [], uses: [] }

function actionList(value: unknown): AddTabMenuAction[] {
  if (!Array.isArray(value)) return []
  return [...new Set(value.filter((item): item is AddTabMenuAction => typeof item === 'string' && ACTIONS.has(item)))]
}

export function normalizeNewTabShortcuts(value: unknown): NewTabShortcuts | undefined {
  if (!value || typeof value !== 'object') return undefined
  const raw = value as Record<string, unknown>
  const uses = Array.isArray(raw.uses)
    ? raw.uses.filter((use): use is NewTabShortcutUse => {
        const entry = use as Partial<NewTabShortcutUse> | null
        return typeof entry?.action === 'string' && ACTIONS.has(entry.action) && typeof entry.at === 'number' && Number.isFinite(entry.at)
      }).slice(-MAX_USES)
    : []
  return { pins: raw.pins === null || raw.pins === undefined ? null : actionList(raw.pins), order: actionList(raw.order), uses }
}

export function withNewTabShortcutUse(shortcuts: NewTabShortcuts, action: AddTabMenuAction, now: number): NewTabShortcuts {
  const recent = shortcuts.uses.filter((use) => use.at > now - NEW_TAB_SHORTCUT_USE_WINDOW_MS)
  return { ...shortcuts, uses: [...recent, { action, at: now }].slice(-MAX_USES) }
}
