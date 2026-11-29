import { create } from 'zustand'
import type { DesktopPluginBackgroundTaskPresenter } from '@dotcraft/plugin'

const RESERVED_BACKGROUND_TASK_KINDS = new Set([
  'shell',
  'agent',
  'workflow',
  'thread'
])

const CUSTOM_KIND_PATTERN = /^[a-z0-9][a-z0-9_-]*$/

interface BackgroundTaskPresenterRegistration {
  readonly id: number
  readonly pluginId: string
  readonly kind: string
  readonly presenter: DesktopPluginBackgroundTaskPresenter
}

interface DesktopPluginBackgroundTasksState {
  readonly registrations: readonly BackgroundTaskPresenterRegistration[]
  readonly byKind: ReadonlyMap<string, BackgroundTaskPresenterRegistration>
}

let nextRegistrationId = 1

function buildByKind(
  registrations: readonly BackgroundTaskPresenterRegistration[]
): ReadonlyMap<string, BackgroundTaskPresenterRegistration> {
  const byKind = new Map<string, BackgroundTaskPresenterRegistration>()
  for (const registration of registrations) {
    byKind.set(registration.kind, registration)
  }
  return byKind
}

export const useDesktopPluginBackgroundTasks = create<DesktopPluginBackgroundTasksState>(() => ({
  registrations: [],
  byKind: new Map()
}))

export function registerDesktopPluginBackgroundTaskPresenter(
  pluginId: string,
  kind: string,
  presenter: DesktopPluginBackgroundTaskPresenter
): () => void {
  const normalized = kind.trim().toLowerCase()
  if (!CUSTOM_KIND_PATTERN.test(normalized) || RESERVED_BACKGROUND_TASK_KINDS.has(normalized)) {
    console.warn(`Plugin "${pluginId}" ignored invalid or reserved background task kind "${kind}".`)
    return () => { }
  }
  const id = nextRegistrationId++
  useDesktopPluginBackgroundTasks.setState((state) => {
    const registrations = [...state.registrations, { id, pluginId, kind: normalized, presenter }]
    return { registrations, byKind: buildByKind(registrations) }
  })
  return () => {
    useDesktopPluginBackgroundTasks.setState((state) => {
      const registrations = state.registrations.filter((entry) => entry.id !== id)
      if (registrations.length === state.registrations.length) return state
      return { registrations, byKind: buildByKind(registrations) }
    })
  }
}

export function getDesktopPluginBackgroundTaskPresenter(
  kind: string | null | undefined
): DesktopPluginBackgroundTaskPresenter | undefined {
  return kind ? useDesktopPluginBackgroundTasks.getState().byKind.get(kind)?.presenter : undefined
}

export function useDesktopPluginBackgroundTaskPresenter(
  kind: string | null | undefined
): DesktopPluginBackgroundTaskPresenter | undefined {
  return useDesktopPluginBackgroundTasks((state) => (kind ? state.byKind.get(kind)?.presenter : undefined))
}

export function useDesktopPluginBackgroundTaskPresenterId(
  kind: string | null | undefined
): number | undefined {
  return useDesktopPluginBackgroundTasks((state) => (kind ? state.byKind.get(kind)?.id : undefined))
}

export function clearDesktopPluginBackgroundTaskPresenters(): void {
  nextRegistrationId = 1
  useDesktopPluginBackgroundTasks.setState({ registrations: [], byKind: new Map() })
}
