import { useMemo } from 'react'
import { create } from 'zustand'
import type { LinkedChatSummary } from '../../shared/linkedChats'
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
import { useLinkedChatsStore } from './linkedChatsStore'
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
  open: boolean
}

export const useSpaceStore = create<SpaceState>(() => ({
  returnTo: null,
  outside: null,
  entering: false,
  open: false
}))

export interface ActiveSpace {
  conductorThreadId: string
  threadId: string
}

export interface OpenSpaceContext {
  open: boolean
  linkedChats: Readonly<Record<string, readonly LinkedChatSummary[]>>
  pendingThreadId: string | null
}

export function resolveActiveSpace(
  activeMainView: string,
  activeThreadId: string | null,
  records: readonly OwnedThreadRecord[],
  context: OpenSpaceContext | null = null
): ActiveSpace | null {
  if (activeMainView !== 'conversation') return null
  const threadId = context?.pendingThreadId ?? activeThreadId
  const conductor = records.find(isConductorRecord)
  if (!threadId || !conductor) return null
  if (threadId === conductor.threadId) return { conductorThreadId: conductor.threadId, threadId }
  const followed = context?.open && context.linkedChats[conductor.threadId]?.some((chat) => chat.threadId === threadId)
  return followed ? { conductorThreadId: conductor.threadId, threadId } : null
}

function currentActiveSpace(): ActiveSpace | null {
  return resolveActiveSpace(
    useUIStore.getState().activeMainView,
    useThreadStore.getState().activeThreadId,
    useOwnedThreadsStore.getState().records,
    {
      open: useSpaceStore.getState().open,
      linkedChats: useLinkedChatsStore.getState().byParent,
      pendingThreadId: useUIStore.getState().pendingProjectThreadOpen?.threadId ?? null
    }
  )
}

export function useActiveSpace(): ActiveSpace | null {
  const activeMainView = useUIStore((state) => state.activeMainView)
  const pendingThreadId = useUIStore((state) => state.pendingProjectThreadOpen?.threadId ?? null)
  const activeThreadId = useThreadStore((state) => state.activeThreadId)
  const records = useOwnedThreadsStore((state) => state.records)
  const open = useSpaceStore((state) => state.open)
  const linkedChats = useLinkedChatsStore((state) => state.byParent)
  return useMemo(
    () => resolveActiveSpace(activeMainView, activeThreadId, records, { open, linkedChats, pendingThreadId }),
    [activeMainView, activeThreadId, records, open, linkedChats, pendingThreadId]
  )
}

export function isFollowedChatLocation(active: ActiveSpace | null): boolean {
  return active !== null && active.threadId !== active.conductorThreadId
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
  openSpaceHome()
}

export function openSpaceHome(): void {
  openConductor().catch((error: unknown) => {
    useSpaceStore.setState({ entering: false })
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
  useSpaceStore.setState({ returnTo: null, entering: false, open: false })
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
  let previous: ActiveSpace | null = currentActiveSpace()
  const update = (): void => {
    const active = currentActiveSpace()
    if (!active && useUIStore.getState().pendingProjectThreadOpen) return
    const state = useSpaceStore.getState()
    if (!active) {
      if (previous && archiving(previous.threadId)) {
        if (isFollowedChatLocation(previous)) {
          useSpaceStore.setState({ entering: true })
          openSpaceHome()
        } else {
          void leaveSpace()
        }
      } else if (previous) {
        if (state.returnTo || state.open) useSpaceStore.setState({ returnTo: null, open: false })
      } else if (!state.entering) {
        const outside = captureOutside()
        if (JSON.stringify(outside) !== JSON.stringify(state.outside)) useSpaceStore.setState({ outside })
      }
    } else if (!state.open || state.entering || (!state.returnTo && state.outside)) {
      useSpaceStore.setState({ open: true, entering: false, returnTo: state.returnTo ?? state.outside })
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
    useOwnedThreadsStore.subscribe(schedule),
    useLinkedChatsStore.subscribe(schedule)
  ]
  update()
  return () => {
    stopped = true
    stops.forEach((stop) => stop())
  }
}
