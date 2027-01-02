import type { ModelCatalogItem, ThreadConfiguration, ThreadReadState, ThreadRuntimeState, UserInputQuestion } from '@dotcraft/sdk/contracts'
import type { ProviderUsage } from './accountUsage'
import type { BackgroundTask, TaskSource, TaskSources } from './backgroundTasks'
import { chatState, needsYou, type ChatState } from './chatState'
import { applyContext, type ContextUpdate, type ContextUsage } from './contextUsage'
import type { ReferenceEntry } from './draft'
import type { PairingOffer, RelayInfo } from '@dotcraft/sdk/gateway'
import {
  applyDeltas,
  applyEvent,
  emptyHistory,
  prependTurns,
  replaceTurnItems,
  withChangeDetails,
  withItemDetails,
  type HistoryItem,
  type ChatHistory,
  type Echo,
  type HistoryEvent,
  type TurnPageEntry,
} from './history'
import type { ApprovalPolicy } from './threadConfig'
import type { TodoPlan } from './todoCard'
import type { Transcriber } from './transcribers'

export interface ComputerRecord {
  id: string
  name: string
  version: string | null
  port: number
  fingerprint: string
  addresses: string[]
  relay: RelayInfo | null
  lastAddress: string | null
  deviceId: string
  pairedAt: string
  transcriberId?: string
}

export interface ProjectInfo {
  id: string
  name: string
  isChats: boolean
  running: boolean
  lastActiveAt: string | null
}

export type ProjectPhase = 'connecting' | 'ready' | 'starting' | 'cantStart'

export interface ChatSummary {
  key: string
  projectId: string
  threadId: string
  title: string | null
  updatedAt: string | null
  runtime: ThreadRuntimeState | null
  lastTurnFailed: boolean
  profileId: string | null
  archived?: boolean
  spawnedFrom?: string | null
  readState: ThreadReadState | null
}

export interface ChatDetail {
  loading: boolean
  loadingOlder?: boolean
  currentPlanTurnId?: string | null
  currentPlan?: string | null
  todoPlan?: TodoPlan | null
  /** The input this phone sent to implement the plan. */
  planInput?: string | null
  closedNextStep?: string | null
  history: ChatHistory
  profileName: string | null
  config: ThreadConfiguration | null
  workspacePath: string | null
  effectiveWorkspacePath: string | null
  context: ContextUsage | null
}

export interface StreamRetry {
  turnId: string
  attempt: number
  max: number
  busy: boolean
}

export interface ChatSignals {
  compacting: 'manual' | 'auto' | null
  retry: StreamRetry | null
  stopped: string[]
}

export const NO_SIGNALS: ChatSignals = { compacting: null, retry: null, stopped: [] }

export interface ProjectModels {
  canConfigure: boolean
  canListModels: boolean
  canFork: boolean
  fileSystem: boolean
  canListSkills: boolean
  canReadUsage: boolean
  canCompact: boolean
  approvalDefault: ApprovalPolicy
  defaultProviderId: string | null
  providers: { id: string; name: string; service?: string }[]
  transcribers: Transcriber[]
  catalogs: Record<string, ModelCatalogItem[]>
  usage: Record<string, ProviderUsage>
}

export type PendingRequest =
  | {
      kind: 'approval'
      requestId: string
      approvalType: string
      operation: string
      target: string
      targetLabel: string | null
      reason: string
    }
  | { kind: 'question'; requestId: string; isBlocking: boolean; questions: UserInputQuestion[] }

export type PairingState =
  | { step: 'idle' }
  | { step: 'reaching'; offer: PairingOffer }
  | { step: 'waiting'; offer: PairingOffer }
  | { step: 'denied'; offer: PairingOffer }
  | { step: 'unreachable'; offer: PairingOffer; requestKey?: string }
  | { step: 'invalid' }
  | { step: 'connected'; name: string }

export type Link = 'idle' | 'connecting' | 'online' | 'offline'

export const THEME_PREFERENCES = ['system', 'light', 'dark'] as const
export type ThemePreference = (typeof THEME_PREFERENCES)[number]

export type LocalePreference = 'system' | 'en' | 'zh-Hans' | 'ja' | 'ko' | 'es' | 'fr' | 'de'

export interface ComputerState {
  computer: ComputerRecord
  accessOff: boolean
  link: Link
  identityChanged: boolean
  syncing: boolean
  syncedAt: string | null
  projects: ProjectInfo[]
  phases: Record<string, ProjectPhase>
  chats: Record<string, ChatSummary>
  details: Record<string, ChatDetail>
  pending: Record<string, PendingRequest[]>
  models: Record<string, ProjectModels>
  references: Record<string, ReferenceEntry[]>
  tasks: Record<string, TaskSources>
  signals: Record<string, ChatSignals>
}

export interface MobileState {
  hydrated: boolean
  computers: Record<string, ComputerState>
  order: string[]
  selected: string | null
  revokedBy: string | null
  pairing: PairingState
  theme: ThemePreference
  locale: LocalePreference
}

export interface PersistedComputer {
  computer: ComputerRecord
  accessOff: boolean
  syncedAt: string | null
  projects: ProjectInfo[]
  chats: Record<string, ChatSummary>
  details: Record<string, ChatDetail>
}

export interface PersistedState {
  order: string[]
  selected: string | null
  computers: Record<string, PersistedComputer>
  theme?: ThemePreference
  locale?: LocalePreference
}

export type Action =
  | { type: 'hydrated'; persisted: PersistedState | null }
  | { type: 'paired'; computer: ComputerRecord }
  | { type: 'forgotten'; computerId: string; revoked: boolean }
  | { type: 'selected'; computerId: string }
  | { type: 'themeSet'; theme: ThemePreference }
  | { type: 'localeSet'; locale: LocalePreference }
  | { type: 'revokedNoticeSeen' }
  | { type: 'pairing'; pairing: PairingState }
  | { type: 'computer'; computerId: string; action: ComputerAction }

export type ComputerAction =
  | { type: 'link'; link: Link }
  | { type: 'accessOff' }
  | { type: 'identityChanged' }
  | { type: 'syncing'; value: boolean; at?: string }
  | { type: 'computerSeen'; patch: Partial<Pick<ComputerRecord, 'name' | 'version' | 'port' | 'addresses' | 'relay' | 'lastAddress'>> }
  | { type: 'projects'; projects: ProjectInfo[] }
  | { type: 'projectRunning'; projectId: string; running: boolean }
  | { type: 'phase'; projectId: string; phase: ProjectPhase | null }
  | { type: 'threads'; projectId: string; chats: ChatSummary[] }
  | { type: 'chatUpserted'; chat: ChatSummary }
  | { type: 'chatPatched'; key: string; patch: Partial<Omit<ChatSummary, 'key' | 'projectId' | 'threadId'>> }
  | { type: 'chatRemoved'; key: string }
  | { type: 'detailLoading'; key: string }
  | { type: 'detailPreview'; key: string; history: ChatHistory }
  | { type: 'detailReady'; key: string }
  | {
      type: 'detailLoaded'
      key: string
      loading?: boolean
      currentPlanTurnId?: string | null
      currentPlan?: string | null
      todoPlan?: TodoPlan | null
      history: ChatHistory
      profileName: string | null
      config: ThreadConfiguration | null
      workspacePath: string | null
      effectiveWorkspacePath: string | null
      context: ContextUsage | null
    }
  | { type: 'chatConfig'; key: string; config: ThreadConfiguration }
  | { type: 'currentPlan'; key: string; content: string | null; todoPlan: TodoPlan | null }
  | { type: 'planInput'; key: string; clientId: string }
  | { type: 'nextStepClosed'; key: string; callId: string }
  | { type: 'context'; key: string; update: ContextUpdate }
  | {
      type: 'capabilities'
      projectId: string
      capabilities: Pick<ProjectModels, 'canConfigure' | 'canListModels' | 'canFork' | 'fileSystem' | 'canListSkills' | 'canReadUsage' | 'canCompact'>
    }
  | { type: 'usage'; projectId: string; providerId: string; usage: ProviderUsage }
  | { type: 'approvalDefault'; projectId: string; policy: ApprovalPolicy }
  | { type: 'references'; projectId: string; entries: ReferenceEntry[] }
  | { type: 'catalog'; projectId: string; providerId: string; models: ModelCatalogItem[]; isDefault: boolean }
  | { type: 'providers'; projectId: string; providers: ProjectModels['providers'] }
  | { type: 'transcribers'; projectId: string; transcribers: Transcriber[] }
  | { type: 'transcriberChosen'; transcriberId: string }
  | { type: 'history'; key: string; event: HistoryEvent }
  | { type: 'historyBatch'; key: string; deltas: Extract<HistoryEvent, { kind: 'delta' }>[] }
  | { type: 'olderLoading'; key: string; value: boolean }
  | { type: 'olderLoaded'; key: string; cursor: string; turns: TurnPageEntry[]; olderCursor: string | null }
  | { type: 'changeDetailsLoaded'; key: string; items: HistoryItem[] }
  | { type: 'itemDetailsLoaded'; key: string; items: HistoryItem[] }
  | { type: 'turnItemsLoaded'; key: string; turnId: string; items: HistoryItem[]; nextCursor?: string | null }
  | { type: 'echo'; key: string; echo: Echo }
  | { type: 'echoDropped'; key: string; clientId: string }
  | { type: 'pendingAdded'; key: string; request: PendingRequest }
  | { type: 'pendingRemoved'; key: string; requestId: string }
  | { type: 'pendingCleared'; projectId: string }
  | { type: 'tasks'; key: string; source: TaskSource; tasks: BackgroundTask[] }
  | { type: 'signals'; key: string; signals: ChatSignals }

export function initialState(): MobileState {
  return { hydrated: false, computers: {}, order: [], selected: null, revokedBy: null, pairing: { step: 'idle' }, theme: 'system', locale: 'system' }
}

function freshComputer(computer: ComputerRecord): ComputerState {
  return {
    computer,
    accessOff: false,
    link: 'idle',
    identityChanged: false,
    syncing: false,
    syncedAt: null,
    projects: [],
    phases: {},
    chats: {},
    details: {},
    pending: {},
    models: {},
    references: {},
    tasks: {},
    signals: {},
  }
}

export function chatKey(projectId: string, threadId: string): string {
  return `${projectId}:${threadId}`
}

function withoutKey<T>(record: Record<string, T>, key: string): Record<string, T> {
  if (!(key in record)) return record
  const next = { ...record }
  delete next[key]
  return next
}

function patchModels(state: ComputerState, projectId: string, patch: Partial<ProjectModels>): ComputerState {
  const current = state.models[projectId] ?? {
    canConfigure: false,
    canListModels: false,
    canFork: false,
    fileSystem: false,
    canListSkills: false,
    canReadUsage: false,
    canCompact: false,
    approvalDefault: 'prompt',
    defaultProviderId: null,
    providers: [],
    transcribers: [],
    catalogs: {},
    usage: {},
  }
  return { ...state, models: { ...state.models, [projectId]: { ...current, ...patch } } }
}

function patchDetail(state: ComputerState, key: string, update: (history: ChatHistory) => ChatHistory): ComputerState {
  const detail = state.details[key]
  if (!detail) return state
  return { ...state, details: { ...state.details, [key]: { ...detail, history: update(detail.history) } } }
}

function hydrated(persisted: PersistedState | null): Pick<MobileState, 'computers' | 'order' | 'selected' | 'theme' | 'locale'> {
  if (!persisted) return { computers: {}, order: [], selected: null, theme: 'system', locale: 'system' }
  const order = persisted.order.filter((id) => persisted.computers[id])
  const computers: Record<string, ComputerState> = {}
  for (const id of order) {
    const saved = persisted.computers[id]
    const details = Object.fromEntries(Object.entries(saved.details).map(([key, detail]) => [key, { ...detail, loading: true }]))
    computers[id] = { ...freshComputer(saved.computer), ...saved, details }
  }
  const selected = persisted.selected && computers[persisted.selected] ? persisted.selected : (order[0] ?? null)
  return { computers, order, selected, theme: persisted.theme ?? 'system', locale: persisted.locale ?? 'system' }
}

export function reducer(state: MobileState, action: Action): MobileState {
  switch (action.type) {
    case 'hydrated':
      return { ...state, ...hydrated(action.persisted), hydrated: true }
    case 'paired': {
      const { id } = action.computer
      const order = state.order.includes(id) ? state.order : [...state.order, id]
      const computer = { ...freshComputer(action.computer), syncing: true }
      return { ...state, computers: { ...state.computers, [id]: computer }, order, selected: id, revokedBy: null }
    }
    case 'forgotten': {
      const gone = state.computers[action.computerId]
      if (!gone) return state
      const order = state.order.filter((id) => id !== action.computerId)
      const selected = state.selected === action.computerId ? (order[0] ?? null) : state.selected
      const revokedBy = action.revoked ? gone.computer.name : state.revokedBy
      return { ...state, computers: withoutKey(state.computers, action.computerId), order, selected, revokedBy }
    }
    case 'selected':
      return state.computers[action.computerId] && state.selected !== action.computerId ? { ...state, selected: action.computerId } : state
    case 'themeSet':
      return state.theme === action.theme ? state : { ...state, theme: action.theme }
    case 'localeSet':
      return state.locale === action.locale ? state : { ...state, locale: action.locale }
    case 'revokedNoticeSeen':
      return state.revokedBy === null ? state : { ...state, revokedBy: null }
    case 'pairing':
      return { ...state, pairing: action.pairing }
    case 'computer': {
      const current = state.computers[action.computerId]
      if (!current) return state
      const next = computerReducer(current, action.action)
      return next === current ? state : { ...state, computers: { ...state.computers, [action.computerId]: next } }
    }
  }
}

export function computerReducer(state: ComputerState, action: ComputerAction): ComputerState {
  switch (action.type) {
    case 'link':
      if (state.link === action.link) return state
      return action.link === 'online' ? { ...state, link: 'online', accessOff: false } : { ...state, link: action.link }
    case 'accessOff':
      return state.accessOff ? state : { ...state, accessOff: true }
    case 'identityChanged':
      return { ...state, identityChanged: true, link: 'offline', syncing: false, pending: {}, phases: {} }
    case 'syncing':
      return { ...state, syncing: action.value, syncedAt: action.at ?? state.syncedAt }
    case 'computerSeen':
      return { ...state, computer: { ...state.computer, ...action.patch } }
    case 'projects':
      return { ...state, projects: action.projects }
    case 'projectRunning': {
      const projects = state.projects.map((project) =>
        project.id === action.projectId ? { ...project, running: action.running } : project,
      )
      return { ...state, projects }
    }
    case 'phase': {
      if (action.phase === null) return { ...state, phases: withoutKey(state.phases, action.projectId) }
      if (state.phases[action.projectId] === action.phase) return state
      return { ...state, phases: { ...state.phases, [action.projectId]: action.phase } }
    }
    case 'threads': {
      const chats: Record<string, ChatSummary> = {}
      for (const [key, chat] of Object.entries(state.chats)) {
        if (chat.projectId !== action.projectId) chats[key] = chat
      }
      for (const chat of action.chats) {
        const previous = state.chats[chat.key]
        chats[chat.key] = {
          ...chat,
          title: chat.title ?? previous?.title ?? null,
          lastTurnFailed: chat.runtime?.running ? false : (previous?.lastTurnFailed ?? chat.lastTurnFailed),
          profileId: chat.profileId ?? previous?.profileId ?? null,
        }
      }
      return { ...state, chats }
    }
    case 'chatUpserted':
      return { ...state, chats: { ...state.chats, [action.chat.key]: action.chat } }
    case 'chatPatched': {
      const chat = state.chats[action.key]
      return chat ? { ...state, chats: { ...state.chats, [action.key]: { ...chat, ...action.patch } } } : state
    }
    case 'chatRemoved':
      return {
        ...state,
        chats: withoutKey(state.chats, action.key),
        details: withoutKey(state.details, action.key),
        pending: withoutKey(state.pending, action.key),
        tasks: withoutKey(state.tasks, action.key),
        signals: withoutKey(state.signals, action.key),
      }
    case 'detailLoading': {
      const detail = state.details[action.key]
      return {
        ...state,
        details: {
          ...state.details,
          [action.key]: detail
            ? { ...detail, loading: true }
            : { loading: true, history: emptyHistory(), profileName: null, config: null, workspacePath: null, effectiveWorkspacePath: null, context: null },
        },
      }
    }
    case 'detailPreview': {
      const detail = state.details[action.key]
      return detail?.loading ? { ...state, details: { ...state.details, [action.key]: { ...detail, history: action.history } } } : state
    }
    case 'detailReady': {
      const detail = state.details[action.key]
      return detail ? { ...state, details: { ...state.details, [action.key]: { ...detail, loading: false } } } : state
    }
    case 'detailLoaded':
      return {
        ...state,
        details: {
          ...state.details,
          [action.key]: {
            loading: action.loading ?? false,
            currentPlanTurnId: action.currentPlanTurnId ?? null,
            currentPlan: action.currentPlan ?? null,
            todoPlan: action.todoPlan ?? null,
            planInput: state.details[action.key]?.planInput ?? null,
            closedNextStep: state.details[action.key]?.closedNextStep ?? null,
            history: withChangeDetails(action.history, state.details[action.key]?.history.items),
            profileName: action.profileName,
            config: action.config,
            workspacePath: action.workspacePath,
            effectiveWorkspacePath: action.effectiveWorkspacePath,
            context: action.context,
          },
        },
      }
    case 'olderLoading': {
      const detail = state.details[action.key]
      return detail ? { ...state, details: { ...state.details, [action.key]: { ...detail, loadingOlder: action.value } } } : state
    }
    case 'olderLoaded':
      // A reload while the page was read replaced the history and its cursor; drop the stale page.
      if (state.details[action.key]?.history.olderCursor !== action.cursor) return state
      return patchDetail(state, action.key, (history) => prependTurns(history, action.turns, action.olderCursor))
    case 'changeDetailsLoaded':
      return patchDetail(state, action.key, (history) => withChangeDetails(history, action.items))
    case 'itemDetailsLoaded':
      return patchDetail(state, action.key, (history) => withItemDetails(history, action.items))
    case 'turnItemsLoaded':
      return patchDetail(state, action.key, (history) => replaceTurnItems(history, action.turnId, action.items, action.nextCursor))
    case 'currentPlan': {
      const detail = state.details[action.key]
      return detail ? { ...state, details: { ...state.details, [action.key]: { ...detail, currentPlan: action.content, todoPlan: action.todoPlan, currentPlanTurnId: null } } } : state
    }
    case 'planInput': {
      const detail = state.details[action.key]
      return detail ? { ...state, details: { ...state.details, [action.key]: { ...detail, planInput: action.clientId } } } : state
    }
    case 'nextStepClosed': {
      const detail = state.details[action.key]
      return detail ? { ...state, details: { ...state.details, [action.key]: { ...detail, closedNextStep: action.callId } } } : state
    }
    case 'chatConfig': {
      const detail = state.details[action.key]
      return detail ? { ...state, details: { ...state.details, [action.key]: { ...detail, config: action.config } } } : state
    }
    case 'context': {
      const detail = state.details[action.key]
      if (!detail) return state
      return { ...state, details: { ...state.details, [action.key]: { ...detail, context: applyContext(detail.context ?? null, action.update) } } }
    }
    case 'capabilities':
      return patchModels(state, action.projectId, action.capabilities)
    case 'usage':
      return patchModels(state, action.projectId, {
        usage: { ...state.models[action.projectId]?.usage, [action.providerId]: action.usage },
      })
    case 'approvalDefault':
      return patchModels(state, action.projectId, { approvalDefault: action.policy })
    case 'references':
      return { ...state, references: { ...state.references, [action.projectId]: action.entries } }
    case 'catalog': {
      const current = state.models[action.projectId]
      return patchModels(state, action.projectId, {
        catalogs: { ...current?.catalogs, [action.providerId]: action.models },
        ...(action.isDefault ? { defaultProviderId: action.providerId } : {}),
      })
    }
    case 'providers':
      return patchModels(state, action.projectId, { providers: action.providers })
    case 'transcribers':
      return patchModels(state, action.projectId, { transcribers: action.transcribers })
    case 'transcriberChosen':
      return { ...state, computer: { ...state.computer, transcriberId: action.transcriberId } }
    case 'history':
      return patchDetail(state, action.key, (history) => applyEvent(history, action.event))
    case 'historyBatch': {
      const detail = state.details[action.key]
      if (!detail) return state
      const history = applyDeltas(detail.history, action.deltas)
      return history === detail.history ? state : patchDetail(state, action.key, () => history)
    }
    case 'echo':
      return patchDetail(state, action.key, (history) => ({ ...history, echoes: [...history.echoes, action.echo] }))
    case 'echoDropped':
      return patchDetail(state, action.key, (history) => ({
        ...history,
        echoes: history.echoes.filter((echo) => echo.clientId !== action.clientId),
      }))
    case 'pendingAdded': {
      const list = (state.pending[action.key] ?? []).filter((request) => request.requestId !== action.request.requestId)
      return { ...state, pending: { ...state.pending, [action.key]: [...list, action.request] } }
    }
    case 'pendingRemoved': {
      const list = state.pending[action.key]
      if (!list?.some((request) => request.requestId === action.requestId)) return state
      const rest = list.filter((request) => request.requestId !== action.requestId)
      return { ...state, pending: rest.length > 0 ? { ...state.pending, [action.key]: rest } : withoutKey(state.pending, action.key) }
    }
    case 'pendingCleared': {
      const pending: Record<string, PendingRequest[]> = {}
      for (const [key, list] of Object.entries(state.pending)) {
        if (!key.startsWith(`${action.projectId}:`)) pending[key] = list
      }
      return { ...state, pending }
    }
    case 'tasks':
      return { ...state, tasks: { ...state.tasks, [action.key]: { ...state.tasks[action.key], [action.source]: action.tasks } } }
    case 'signals':
      return { ...state, signals: { ...state.signals, [action.key]: action.signals } }
  }
}

export type ComputerStatus = 'online' | 'connecting' | 'offline' | 'access-off'

export function computerStatus(state: Pick<ComputerState, 'link' | 'accessOff'>): ComputerStatus {
  if (state.link === 'online') return 'online'
  if (state.accessOff) return 'access-off'
  return state.link === 'offline' ? 'offline' : 'connecting'
}

export function isReachable(status: ComputerStatus): boolean {
  return status === 'online' || status === 'connecting'
}

export function stateOf(chat: ChatSummary): ChatState {
  return chatState(chat.runtime, chat.lastTurnFailed)
}

function time(value: string | null): number {
  return Date.parse(value ?? '') || 0
}

function byRecent(left: ChatSummary, right: ChatSummary): number {
  return time(right.updatedAt) - time(left.updatedAt)
}

const RECENT_CHAT_LIMIT = 5

export function projectById(state: Pick<ComputerState, 'projects'>, projectId: string): ProjectInfo | undefined {
  return state.projects.find((project) => project.id === projectId)
}

export function chatsProject(state: Pick<ComputerState, 'projects'>): ProjectInfo | undefined {
  return state.projects.find((project) => project.isChats)
}

export function folderProjects(state: Pick<ComputerState, 'projects'>): ProjectInfo[] {
  return state.projects.filter((project) => !project.isChats)
}

export function runningChats(state: Pick<ComputerState, 'projects' | 'chats'>): ChatSummary[] {
  const running = new Set(state.projects.filter((project) => project.running).map((project) => project.id))
  return Object.values(state.chats)
    .filter((chat) => running.has(chat.projectId))
    .sort(byRecent)
}

export function projectChats(state: Pick<ComputerState, 'chats'>, projectId: string): ChatSummary[] {
  return Object.values(state.chats)
    .filter((chat) => chat.projectId === projectId)
    .sort(byRecent)
}

export function directChats(state: Pick<ComputerState, 'projects' | 'chats'>): ChatSummary[] {
  const chats = chatsProject(state)
  return chats?.running ? projectChats(state, chats.id) : []
}

export function previewChats(chats: readonly ChatSummary[]): ChatSummary[] {
  return chats.filter((chat, index) => index < RECENT_CHAT_LIMIT || needsYou(stateOf(chat)))
}

export function recentChats(state: Pick<ComputerState, 'projects' | 'chats'>): ChatSummary[] {
  const chatsId = chatsProject(state)?.id
  return previewChats(runningChats(state).filter((chat) => chat.projectId !== chatsId))
}

export function projectsByRecentUse(state: Pick<ComputerState, 'projects' | 'chats'>): ProjectInfo[] {
  const latest = new Map<string, number>()
  for (const chat of Object.values(state.chats)) {
    latest.set(chat.projectId, Math.max(latest.get(chat.projectId) ?? 0, time(chat.updatedAt)))
  }
  const score = (project: ProjectInfo) => Math.max(latest.get(project.id) ?? 0, time(project.lastActiveAt))
  return [...state.projects].sort((left, right) => score(right) - score(left))
}

export { persistable } from './persistenceSnapshot'

export function selectedComputer(state: MobileState): ComputerState | null {
  return state.selected ? (state.computers[state.selected] ?? null) : null
}
