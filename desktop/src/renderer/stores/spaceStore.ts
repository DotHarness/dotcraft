import { useMemo } from 'react'
import { create } from 'zustand'
import type { DesktopPluginSpaceLocation } from '@dotcraft/plugin'
import type { LinkedChatSummary } from '../../shared/linkedChats'
import type { OwnedThreadRecord } from '../../shared/ownedThreads'
import { openProjectConnection, openProjectThread } from '../components/sidebar/projectConnectionActions'
import { projectIdentity } from '../components/sidebar/projectThreads'
import {
  findDesktopPluginMainView,
  useDesktopPluginRegistry,
  type ActiveDesktopPluginSpace
} from '../plugins/desktopPluginRegistry'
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
import { useUIStore, type DesktopPluginMainView } from './uiStore'
import { useWorkspaceProjectsStore } from './workspaceProjectsStore'
import { useFeatureGuideStore } from './featureGuideStore'
import { spaceFeatureGuideId } from '../../shared/featureGuides'

type SpaceLocation =
  | { kind: 'view'; viewKey: DesktopPluginMainView }
  | { kind: 'thread' }

interface ReturnTarget {
  projectKey: string | null
  location: AppNavigationLocation
}

interface SpaceState {
  last: Readonly<Record<string, SpaceLocation>>
  returnTo: ReturnTarget | null
  outside: ReturnTarget | null
  entering: boolean
  open: string | null
}

export const useSpaceStore = create<SpaceState>(() => ({
  last: {},
  returnTo: null,
  outside: null,
  entering: false,
  open: null
}))

export interface ActiveSpace {
  space: ActiveDesktopPluginSpace
  location: DesktopPluginSpaceLocation
}

export function resolveActiveSpace(
  spaces: readonly ActiveDesktopPluginSpace[],
  activeMainView: string,
  activeThreadId: string | null,
  records: readonly OwnedThreadRecord[],
  open: OpenSpaceContext | null = null
): ActiveSpace | null {
  if (activeMainView === 'conversation') {
    const record = activeThreadId ? records.find((candidate) => candidate.threadId === activeThreadId && candidate.space) : undefined
    const space = record && spaces.find((candidate) => candidate.pluginId === record.pluginId && candidate.id === record.space)
    if (space && record) return { space, location: { kind: 'thread', threadId: record.threadId } }
    const openSpace = open?.spaceKey ? spaces.find((candidate) => candidate.spaceKey === open.spaceKey) : undefined
    const owned = openSpace && records.find((candidate) => candidate.pluginId === openSpace.pluginId && candidate.space === openSpace.id)
    const linked = owned ? open?.linkedChats[owned.threadId] : undefined
    const threadId = [open?.pendingThreadId, activeThreadId]
      .find((id) => id && linked?.some((chat) => chat.threadId === id))
    return openSpace && threadId ? { space: openSpace, location: { kind: 'thread', threadId } } : null
  }
  for (const space of spaces) {
    const index = space.viewKeys.indexOf(activeMainView as DesktopPluginMainView)
    if (index >= 0) return { space, location: { kind: 'view', viewId: space.views[index] } }
  }
  return null
}

export interface OpenSpaceContext {
  spaceKey: string | null
  linkedChats: Readonly<Record<string, readonly LinkedChatSummary[]>>
  pendingThreadId: string | null
}

function currentActiveSpace(): ActiveSpace | null {
  return resolveActiveSpace(
    useDesktopPluginRegistry.getState().spaces,
    useUIStore.getState().activeMainView,
    useThreadStore.getState().activeThreadId,
    useOwnedThreadsStore.getState().records,
    {
      spaceKey: useSpaceStore.getState().open,
      linkedChats: useLinkedChatsStore.getState().byParent,
      pendingThreadId: useUIStore.getState().pendingProjectThreadOpen?.threadId ?? null
    }
  )
}

export function useActiveSpace(): ActiveSpace | null {
  const spaces = useDesktopPluginRegistry((state) => state.spaces)
  const activeMainView = useUIStore((state) => state.activeMainView)
  const pendingThreadId = useUIStore((state) => state.pendingProjectThreadOpen?.threadId ?? null)
  const activeThreadId = useThreadStore((state) => state.activeThreadId)
  const records = useOwnedThreadsStore((state) => state.records)
  const spaceKey = useSpaceStore((state) => state.open)
  const linkedChats = useLinkedChatsStore((state) => state.byParent)
  return useMemo(
    () => resolveActiveSpace(spaces, activeMainView, activeThreadId, records, { spaceKey, linkedChats, pendingThreadId }),
    [spaces, activeMainView, activeThreadId, records, spaceKey, linkedChats, pendingThreadId]
  )
}

/** Whether the active location is a chat the space's owned thread follows rather than the space's own location. */
export function isFollowedChatLocation(active: ActiveSpace | null): boolean {
  if (active?.location.kind !== 'thread') return false
  const threadId = active.location.threadId
  return !useOwnedThreadsStore.getState().records.some((record) => record.threadId === threadId)
}

function foregroundProjectKey(): string | null {
  const { projects, chat } = useWorkspaceProjectsStore.getState()
  const foreground = [...projects, ...(chat ? [chat] : [])].find((project) => project.state === 'foreground')
  return foreground ? projectIdentity(foreground) : null
}

function captureOutside(): ReturnTarget {
  return { projectKey: foregroundProjectKey(), location: captureAppNavigationLocation() }
}

export function enterSpace(space: ActiveDesktopPluginSpace): void {
  if (!currentActiveSpace()) useSpaceStore.setState({ returnTo: captureOutside(), entering: true })
  openSpaceHome(space)
}

export function openSpaceHome(space: ActiveDesktopPluginSpace): void {
  const last = useSpaceStore.getState().last[space.spaceKey]
  const failed = (error: unknown): void => {
    useSpaceStore.setState({ entering: false })
    addToast(error instanceof Error ? error.message : String(error), 'error')
  }
  if (last?.kind === 'view' && findDesktopPluginMainView(last.viewKey)) {
    useUIStore.getState().setActiveMainView(last.viewKey)
  } else {
    try {
      void Promise.resolve(space.open(space.host)).catch(failed)
    } catch (error) {
      failed(error)
    }
  }
}

export function selectSpace(space: ActiveDesktopPluginSpace): void {
  if (currentActiveSpace()?.space.spaceKey === space.spaceKey) void leaveSpace()
  else enterSpace(space)
}

function openNewChat(): void {
  useUIStore.getState().setActiveMainView('conversation')
  useThreadStore.getState().setActiveThreadId(null)
}

export async function leaveSpace(): Promise<void> {
  const target = useSpaceStore.getState().returnTo
  useSpaceStore.setState({ returnTo: null, entering: false, open: null })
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
      if (previous?.location.kind === 'thread' && archiving(previous.location.threadId)) {
        if (isFollowedChatLocation(previous)) {
          useSpaceStore.setState({ entering: true })
          openSpaceHome(previous.space)
        } else {
          void leaveSpace()
        }
      } else if (previous) {
        if (state.returnTo || state.open) useSpaceStore.setState({ returnTo: null, open: null })
      } else if (!state.entering) {
        const outside = captureOutside()
        if (JSON.stringify(outside) !== JSON.stringify(state.outside)) useSpaceStore.setState({ outside })
      }
    } else {
      if (active.space.guide) useFeatureGuideStore.getState().settle(spaceFeatureGuideId(active.space.spaceKey))
      const location: SpaceLocation = active.location.kind === 'view'
        ? { kind: 'view', viewKey: active.space.viewKeys[active.space.views.indexOf(active.location.viewId)] }
        : { kind: 'thread' }
      const last = state.last[active.space.spaceKey]
      const sameLast = isFollowedChatLocation(active) || JSON.stringify(last) === JSON.stringify(location)
      if (state.open !== active.space.spaceKey || state.entering || (!state.returnTo && state.outside) || !sameLast) {
        useSpaceStore.setState({
          open: active.space.spaceKey,
          entering: false,
          returnTo: state.returnTo ?? state.outside,
          ...(sameLast ? {} : { last: { ...state.last, [active.space.spaceKey]: location } })
        })
      }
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
    useLinkedChatsStore.subscribe(schedule),
    useDesktopPluginRegistry.subscribe(schedule)
  ]
  update()
  return () => {
    stopped = true
    stops.forEach((stop) => stop())
  }
}
