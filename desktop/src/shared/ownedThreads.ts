import type { InputPart, ThreadSharedMemory } from '@dotcraft/sdk/contracts'
import type { ModelSelection } from './modelPreference'
import type { ProjectAppearance } from './projectAppearance'

export const CONDUCTOR_KEY = 'conductor'
const CONDUCTOR_SPACE_PREFIX = 'space:'
export const UPDATE_SPACE_TOOL_NAME = 'UpdateSpace'
export const CONDUCTOR_SPACE_NAME_LIMIT = 60
export const CONDUCTOR_SPACE_INSTRUCTIONS_LIMIT = 8000

export interface ConductorSpaceChanges {
  name?: string
  instructions?: true
  addedProjects?: Array<{ id: string; name: string }>
  removedProjects?: Array<{ id: string; name: string }>
}

export interface ConductorScope {
  name: string
  projectIds: string[]
  instructions?: string
  appearance?: ProjectAppearance
  conductorModel?: ModelSelection
  workerModel?: ModelSelection
}

export function isConductorRecord(record: Pick<OwnedThreadRecord, 'pluginId'>): boolean {
  return record.pluginId === CONDUCTOR_KEY
}

export function isAllProjectsConductor(record: Pick<OwnedThreadRecord, 'pluginId' | 'key'>): boolean {
  return record.pluginId === CONDUCTOR_KEY && record.key === CONDUCTOR_KEY
}

export function conductorSpaceKey(id: string): string {
  return `${CONDUCTOR_SPACE_PREFIX}${id}`
}

export function spaceSharedMemory(key: string, own: boolean): ThreadSharedMemory | undefined {
  if (!key.startsWith(CONDUCTOR_SPACE_PREFIX)) return undefined
  const id = key.slice(CONDUCTOR_SPACE_PREFIX.length)
  return /^[a-z0-9_-]+$/.test(id) ? { id: `space-${id}`, own } : undefined
}

export const MEMORY_INDEX_FILE = 'MEMORY.md'

export interface OwnedThreadMemoryFile {
  fileName: string
  text: string
  modifiedAt: string
}

export function withConductorModel(config: OwnedThreadConfig | Record<string, unknown>, selection: ModelSelection | null): Record<string, unknown> {
  if (selection) return { ...config, providerId: selection.providerId, ...selection.preference }
  const result: Record<string, unknown> = { ...config }
  for (const key of ['providerId', 'model', 'reasoning', 'speed']) delete result[key]
  return result
}

export const OWNED_THREADS_CHANGED_CHANNEL = 'threadTasks:owned-changed'
export const OWNED_CHANNEL_CHANGED_CHANNEL = 'threadTasks:owned-channel-changed'
export const LINKED_CHATS_CHANGED_CHANNEL = 'threadTasks:linked-changed'
export const PROJECT_CONNECTED_CHANNEL = 'threadTasks:project-connected'

export const OWNED_CHANNEL_MCP_SERVER = 'conductor_channel'
export const OWNED_CHANNEL_REPLY_TOOL = 'reply'
export const OWNED_CHANNEL_NO_REPLY_TOOL = 'no_reply_needed'

export interface OwnedChannelMessage {
  id: string
  threadId: string
  turnId?: string
  callId?: string
  text: string
  createdAt: string
}

export interface OwnedChannelSnapshot {
  threadId: string
  messages: OwnedChannelMessage[]
  unreadCount: number
}

export interface OwnedThreadConfig {
  developerInstructions: string
  approvalPolicy?: 'prompt' | 'autoApprove'
  codeModeExcludedNamespaces?: string[]
  sharedMemory?: ThreadSharedMemory
}

export type OwnedThreadPresentation = 'chat'

export interface OwnedThreadRequest {
  pluginId: string
  key: string
  space?: string
  title: string
  config: OwnedThreadConfig
  presentation?: OwnedThreadPresentation
  scope?: ConductorScope
}

export interface OwnedThreadRecord {
  pluginId: string
  key: string
  space: string | null
  title: string
  threadId: string
  workspacePath: string
  fingerprint: string
  presentation?: OwnedThreadPresentation
  scope?: ConductorScope
  paused?: boolean
  archived?: boolean
  /** Scheduled tasks Desktop paused along with this thread, to reactivate when it resumes. */
  heldTaskIds?: string[]
  lastCheckIn?: OwnedThreadCheckIn
}

export interface OwnedThreadCheckIn {
  checkedAt: string
  fingerprint: string
}

export interface RunningThreadDigest {
  id: string
  projectId: string
  activeState: 'needsUser' | 'working'
  waitingFor?: string
}

export interface RecentFinishedThreadDigest {
  id: string
  projectId: string
  lastActiveAt: string
}

export interface RunningThreadsSnapshot {
  activeThreads: RunningThreadDigest[]
  recentFinished: RecentFinishedThreadDigest[]
}

export interface BackgroundCheckInRequest {
  threadId: string
  prompt: string
  requireExistingTurns?: boolean
  notificationTitle?: string
}

export interface BackgroundCheckInResult {
  started: boolean
  turnId?: string
}

export interface OwnedThreadMessage {
  threadId: string
  input: InputPart[]
}

export interface ConnectedProjectEvent {
  id: string
  workspacePath: string
}

let ownedThreadIds: ReadonlySet<string> = new Set()
let ownedChannelThreadIds: ReadonlySet<string> = new Set()

export function setOwnedThreadIds(ids: Iterable<string>): void {
  ownedThreadIds = new Set(ids)
}

export function isOwnedThreadId(id: unknown): boolean {
  return typeof id === 'string' && ownedThreadIds.has(id)
}

export function setOwnedChannelThreadIds(ids: Iterable<string>): void {
  ownedChannelThreadIds = new Set(ids)
}

export function isOwnedChannelThreadId(id: unknown): boolean {
  return typeof id === 'string' && ownedChannelThreadIds.has(id)
}
