import type { ToolGroupLabel } from './toolGroups'
import type { NextStep } from './nextStep'
import type { TodoCard, TodoPlan } from './todoCard'
import type { TurnChanges } from './turnChanges'
import type { ImageSource, UserSegment } from './userSegments'

export const DESKTOP_TOOL_VERBS = [
  'chatRead',
  'chatsListed',
  'chatsSearched',
  'chatMessaged',
  'chatCreated',
  'chatRenamed',
  'chatArchived',
  'chatRestored',
  'chatPinned',
  'chatUnpinned',
  'terminalRead',
  'terminalsListed',
  'suggestionDismissed',
  'pullRequestUpdated',
] as const

export type DesktopToolVerb = (typeof DESKTOP_TOOL_VERBS)[number]

export type ToolVerb =
  | DesktopToolVerb
  | 'ran'
  | 'edited'
  | 'read'
  | 'searched'
  | 'readSkill'
  | 'createdSkill'
  | 'updatedSkill'
  | 'used'
  | 'loadedTools'
  | 'foundNoTools'
  | 'backgroundStarted'
  | 'backgroundStopped'
  | 'spawned'
  | 'messaged'
  | 'listedAgents'
  | 'stoppedShell'
  | 'stoppedAgent'
  | 'stoppedWorkflow'
  | 'stoppingShell'
  | 'stoppingAgent'
  | 'stoppingWorkflow'
  | 'agentFinished'
  | 'agentInterrupted'
  | 'worktreeEntered'
  | 'worktreeExited'
  | 'worktreeRemoved'

export type ToolIcon =
  | 'terminal' | 'declined' | 'stopped' | 'read' | 'search' | 'folder' | 'edit' | 'web'
  | 'agent' | 'message' | 'chat' | 'newChat' | 'board' | 'channel' | 'memory'
  | 'archive' | 'restore' | 'pin' | 'unpin' | 'folderOpen' | 'folderPlus'
  | 'puzzle' | 'plug' | 'follow' | 'unfollow' | 'dismiss' | 'pullRequest' | 'worktree' | 'other'

export type TaskWakeKind = 'terminal' | 'subagent' | 'workflow' | 'thread' | 'task'

export interface TaskWake {
  task: TaskWakeKind
  label: string
  status: string | null
  displayText?: string
  /** A subagent message rather than an ending: it names its sender on a boundary but adds no line inside a response. */
  message?: true
}

export interface ToolDetail {
  target: string
  output: string | null
}

export type NoticeKind =
  | 'allowedOnce'
  | 'allowedForSession'
  | 'allowedAlways'
  | 'rejected'

export type MessageOrigin = 'workflow' | 'automation' | 'app' | 'goal' | 'thread' | 'subagent'

export interface OriginMark {
  kind: MessageOrigin
  label: string
  threadId: string | null
}

export type DividerKind =
  | 'forked'
  | 'remoteConnected'
  | 'remoteLocal'
  | 'remoteDisconnected'
  | 'channelBound'
  | 'channelUnbound'
  | 'compactedAuto'
  | 'compactedIdle'
  | 'compactedManual'
  | 'compactedReactive'
  | 'usageLimit'

export interface ThreadAction {
  kind: 'created' | 'messaged'
  threadId: string
  name: string | null
  queued: boolean
}

export interface TranscriptOptions {
  workingAgentPaths?: ReadonlySet<string>
  stopped?: readonly string[]
  spawnedFrom?: string | null
  hasBackgroundWork?: boolean
  todoPlan?: TodoPlan | null
  planInput?: string | null
  closedNextStep?: string | null
}

export type TranscriptEntry =
  | {
      kind: 'user'
      id: string
      text: string
      segments: UserSegment[]
      images: ImageSource[]
      added: boolean
      origin: OriginMark | null
      goal: boolean
    }
  | {
      kind: 'assistant'
      id: string
      text: string
      streaming: boolean
      phase: 'commentary' | 'final' | null
      at: string
      copy: boolean
      changes: TurnChanges[]
      todos?: TodoCard
      nextStep?: NextStep
    }
  | {
      kind: 'thinking'
      id: string
      working: boolean
      heading: string | null
    }
  | {
      kind: 'tool'
      id: string
      verb: ToolVerb
      icon: ToolIcon
      subject: string | null
      details: ToolDetail[]
      images: string[]
      startedAt: string
      category: ToolCategory | null
      web: 'search' | 'fetch' | null
      path: string
      created: boolean
      live: boolean
      failed: boolean
      added?: number
      removed?: number
      skill?: { name: string; file: string | null }
      threadId?: string
      deferredDetail?: { turnId: string; itemId: string; callId?: string }
    }
  | { kind: 'toolGroup'; id: string; label: ToolGroupLabel; icon: ToolIcon; failed: boolean; active: boolean; children: ToolEntry[] }
  | {
      kind: 'activity'
      id: string
      status: 'working' | 'worked' | 'stopped' | 'youStopped'
      startedAt: string | null
      endedAt: string | null
      origin: TaskWake | null
      children: TranscriptEntry[]
      /** The summarized Turn whose folded work loads when the row opens. */
      pendingTurnId?: string
    }
  | { kind: 'notice'; id: string; notice: NoticeKind; detail?: string }
  | { kind: 'wake'; id: string; origin: TaskWake }
  /** The folded work of an earlier summarized Turn of a response. */
  | { kind: 'turnWork'; id: string; turnId: string }
  | { kind: 'questions'; id: string; questions: QuestionAnswer[] }
  | { kind: 'failure'; id: string; message: string; overloaded: boolean; retry: { delay: number | null } | null }
  | { kind: 'image'; id: string; status: 'inProgress' | 'completed' | 'failed'; uri: string | null; dropped: boolean; error?: string }
  | { kind: 'plan'; id: string; title: string; overview: string; todos: PlanTodo[]; content: string }
  | { kind: 'changes'; id: string; changes: TurnChanges }
  | { kind: 'todos'; id: string; card: TodoCard }
  | { kind: 'nextStep'; id: string; step: NextStep }
  | { kind: 'divider'; id: string; divider: DividerKind; host?: string; channel?: string; target?: string; pinned?: boolean }
  | { kind: 'threadAction'; id: string; action: ThreadAction }

export interface QuestionAnswer {
  id: string
  question: string
  answers: string[]
  hidden: boolean
}

export type ToolEntry = Extract<TranscriptEntry, { kind: 'tool' }>

export type ToolCategory = 'explore' | 'shell' | 'write' | 'web'

export interface PlanTodo {
  content: string
  status: 'pending' | 'in_progress' | 'completed' | 'cancelled'
}
