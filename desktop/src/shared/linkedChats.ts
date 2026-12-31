import type { ForgePullSummary } from './forgeReferences'

export type LinkedChatOutcome = 'completed' | 'failed' | 'stopped'
export type LinkedChatStatus = 'idle' | 'running' | 'waitingForInput' | LinkedChatOutcome
export type LinkedChatRequest = 'approval' | 'input' | 'planConfirmation'
export type LinkedChatWait = LinkedChatRequest | 'question'

export interface LinkedChatGit {
  originUrl?: string
  branch?: string
  worktreeBranch?: string
  worktreePath?: string
}

export type LinkedChatTodoStatus = 'pending' | 'in_progress' | 'completed' | 'cancelled'

export interface LinkedChatTodo {
  id: string
  content: string
  status: LinkedChatTodoStatus
}

export interface LinkedChatProgress {
  step: number
  done: number
  total: number
}

export interface LinkedChatSummary {
  threadId: string
  projectId: string
  projectName: string
  workspacePath: string
  title: string
  status: LinkedChatStatus
  waitingFor?: LinkedChatWait
  detail?: string
  progress?: LinkedChatProgress
  todos?: LinkedChatTodo[]
  followed?: true
  unread?: true
  git?: LinkedChatGit
  pulls?: ForgePullSummary[]
  createdAt: string
}

export interface LinkedChatStart {
  threadId: string
  projectId: string
  parentThreadId: string
  parentProjectId: string
}
