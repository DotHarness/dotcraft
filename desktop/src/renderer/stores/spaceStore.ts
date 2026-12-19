import { create } from 'zustand'
import { isAllProjectsConductor, isConductorRecord, type OwnedThreadRecord } from '../../shared/ownedThreads'
import { openConductor } from '../components/conductor/conductorThread'
import { openProjectConnection, openProjectThread } from '../components/sidebar/projectConnectionActions'
import { projectIdentity } from '../components/sidebar/projectThreads'
import { isPendingThreadArchive } from './pendingThreadArchives'
import { addToast } from './toastStore'
import { useConnectionStore } from './connectionStore'
import {
  captureAppNavigationLocation,
  returnToAppNavigationLocation,
  type AppNavigationLocation
} from './appNavigationStore'
import { useOwnedThreadsStore } from './ownedThreadsStore'
import { useThreadStore } from './threadStore'
import { useUIStore } from './uiStore'
import { useWorkspaceProjectsStore } from './workspaceProjectsStore'

interface ReturnTarget {
  projectKey: string | null
  location: AppNavigationLocation
}

interface SpaceState {
  returnTo: ReturnTarget | null
  outside: ReturnTarget | null
  entering: boolean
  target: string | null
}

export const useSpaceStore = create<SpaceState>(() => ({
  returnTo: null,
  outside: null,
  entering: false,
  target: null
}))

function resolveActiveSpace(
  activeMainView: string,
  threadId: string | null,
  records: readonly OwnedThreadRecord[]
): string | null {
  if (activeMainView !== 'conversation' || !threadId) return null
  return records.some((record) => isConductorRecord(record) && record.threadId === threadId) ? threadId : null
}

function currentActiveSpace(): string | null {
  const { activeMainView, pendingProjectThreadOpen } = useUIStore.getState()
  return resolveActiveSpace(
    activeMainView,
    pendingProjectThreadOpen?.threadId ?? useThreadStore.getState().activeThreadId,
    useOwnedThreadsStore.getState().records
  )
}

export function useActiveSpace(): string | null {
  const activeMainView = useUIStore((state) => state.activeMainView)
  const pendingThreadId = useUIStore((state) => state.pendingProjectThreadOpen?.threadId ?? null)
  const activeThreadId = useThreadStore((state) => state.activeThreadId)
  const records = useOwnedThreadsStore((state) => state.records)
  return resolveActiveSpace(activeMainView, pendingThreadId ?? activeThreadId, records)
}

function foregroundProjectKey(): string | null {
  const { projects, chat } = useWorkspaceProjectsStore.getState()
  const foreground = [...projects, ...(chat ? [chat] : [])].find((project) => project.state === 'foreground')
  return foreground ? projectIdentity(foreground) : null
}

function captureOutside(): ReturnTarget {
  return { projectKey: foregroundProjectKey(), location: captureAppNavigationLocation() }
}

let enterAttempt = 0

export function enterSpace(target?: OwnedThreadRecord): void {
  if (currentActiveSpace()) return
  const attempt = ++enterAttempt
  if (!useSpaceStore.getState().entering) {
    useSpaceStore.setState({ returnTo: captureOutside(), entering: true })
  }
  useSpaceStore.setState({ target: target?.threadId ?? null })
  useUIStore.getState().setActiveMainView('conversation')
  const isStillCurrent = (): boolean => (
    enterAttempt === attempt
    && (useSpaceStore.getState().entering || currentActiveSpace() !== null)
  )
  openConductor(isStillCurrent, target).catch((error: unknown) => {
    if (enterAttempt !== attempt) return
    if (currentActiveSpace()) useSpaceStore.setState({ entering: false })
    else useSpaceStore.setState({ returnTo: null, entering: false })
    addToast(error instanceof Error ? error.message : String(error), 'error')
  })
}

function activeConductor(): OwnedThreadRecord | null {
  const threadId = currentActiveSpace()
  return threadId ? useOwnedThreadsStore.getState().records.find((record) => record.threadId === threadId) ?? null : null
}

function switchInPlace(target?: OwnedThreadRecord): void {
  openConductor(undefined, target).catch((error: unknown) => {
    addToast(error instanceof Error ? error.message : String(error), 'error')
  })
}

export function selectSpace(): void {
  const active = activeConductor()
  if (active && !isAllProjectsConductor(active)) switchInPlace()
  else if (active || useSpaceStore.getState().entering) void leaveSpace()
  else enterSpace()
}

export function openSpace(record: OwnedThreadRecord): void {
  const active = activeConductor()
  if (active?.threadId === record.threadId) void leaveSpace()
  else if (active) switchInPlace(record)
  else enterSpace(record)
}

function openNewChat(): void {
  useUIStore.getState().setActiveMainView('conversation')
  useThreadStore.getState().setActiveThreadId(null)
}

export async function leaveSpace(): Promise<void> {
  enterAttempt += 1
  const target = useSpaceStore.getState().returnTo
  useSpaceStore.setState({ returnTo: null, entering: false })
  if (!target) {
    openNewChat()
    return
  }
  const { projects, chat } = useWorkspaceProjectsStore.getState()
  const project = [...projects, ...(chat ? [chat] : [])].find((candidate) => projectIdentity(candidate) === target.projectKey)
  if (project && project.state !== 'foreground') {
    if (target.location.kind === 'conversation' && target.location.threadId) {
      await openProjectThread(project, target.location.threadId)
      return
    }
    if (!await openProjectConnection(project)) return
    if (target.location.kind === 'conversation') openNewChat()
    else returnToAppNavigationLocation(target.location)
    return
  }
  returnToAppNavigationLocation(target.location)
  if (currentActiveSpace()) openNewChat()
}

function archiving(threadId: string): boolean {
  const projectKey = useThreadStore.getState().threadListProjectKey ?? useConnectionStore.getState().connectionKey
  return isPendingThreadArchive(projectKey, threadId)
}

export function startSpaceTracking(): () => void {
  let previous = currentActiveSpace()
  let lastThreadId = useThreadStore.getState().activeThreadId
  const update = (): void => {
    const active = currentActiveSpace()
    const ui = useUIStore.getState()
    const activeThreadId = useThreadStore.getState().activeThreadId
    const state = useSpaceStore.getState()
    if (!active && ui.pendingProjectThreadOpen) {
      if (state.entering) {
        enterAttempt += 1
        useSpaceStore.setState({ entering: false, returnTo: null })
      }
      lastThreadId = activeThreadId
      return
    }
    if (!active) {
      if (previous && archiving(previous)) {
        void leaveSpace()
      } else if (state.entering) {
        const navigatedAway = ui.activeMainView !== 'conversation'
          || (activeThreadId !== null && activeThreadId !== lastThreadId)
        if (navigatedAway) {
          enterAttempt += 1
          useSpaceStore.setState({ entering: false, returnTo: null, outside: captureOutside() })
        }
      } else {
        const outside = captureOutside()
        if (state.returnTo || JSON.stringify(outside) !== JSON.stringify(state.outside)) {
          useSpaceStore.setState({ returnTo: null, outside })
        }
      }
    } else if (state.entering || (!state.returnTo && state.outside)) {
      useSpaceStore.setState({ entering: false, returnTo: state.returnTo ?? state.outside })
    }
    previous = active
    lastThreadId = activeThreadId
  }
  let scheduled = false
  let stopped = false
  const schedule = (): void => {
    if (scheduled) return
    scheduled = true
    queueMicrotask(() => {
      scheduled = false
      if (!stopped) update()
    })
  }
  const stops = [
    useUIStore.subscribe(schedule),
    useThreadStore.subscribe(schedule),
    useOwnedThreadsStore.subscribe(schedule)
  ]
  update()
  return () => {
    stopped = true
    stops.forEach((stop) => stop())
  }
}
