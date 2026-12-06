import { create } from 'zustand'
import type { OwnedThreadRecord } from '../../shared/ownedThreads'
import { isConductorRecord, openConductor } from '../components/conductor/conductorThread'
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
}

export const useSpaceStore = create<SpaceState>(() => ({
  returnTo: null,
  outside: null,
  entering: false
}))

function resolveActiveSpace(
  activeMainView: string,
  threadId: string | null,
  records: readonly OwnedThreadRecord[]
): string | null {
  if (activeMainView !== 'conversation' || !threadId) return null
  const conductor = records.find(isConductorRecord)
  return conductor?.threadId === threadId ? threadId : null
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

export function enterSpace(): void {
  if (!currentActiveSpace()) useSpaceStore.setState({ returnTo: captureOutside(), entering: true })
  openConductor().catch((error: unknown) => {
    useSpaceStore.setState({ returnTo: null, entering: false })
    addToast(error instanceof Error ? error.message : String(error), 'error')
  })
}

export function selectSpace(): void {
  if (currentActiveSpace()) void leaveSpace()
  else enterSpace()
}

function openNewChat(): void {
  useUIStore.getState().setActiveMainView('conversation')
  useThreadStore.getState().setActiveThreadId(null)
}

export async function leaveSpace(): Promise<void> {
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
  const update = (): void => {
    const active = currentActiveSpace()
    if (!active && useUIStore.getState().pendingProjectThreadOpen) return
    const state = useSpaceStore.getState()
    if (!active) {
      if (previous && archiving(previous)) {
        void leaveSpace()
      } else if (!state.entering) {
        const outside = captureOutside()
        if (state.returnTo || JSON.stringify(outside) !== JSON.stringify(state.outside)) {
          useSpaceStore.setState({ returnTo: null, outside })
        }
      }
    } else if (state.entering || (!state.returnTo && state.outside)) {
      useSpaceStore.setState({ entering: false, returnTo: state.returnTo ?? state.outside })
    }
    previous = active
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
