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

export interface LinkedChatSummary {
  threadId: string
  projectId: string
  projectName: string
  workspacePath: string
  title: string
  status: LinkedChatStatus
  waitingFor?: LinkedChatWait
  detail?: string
  followed?: true
  unread?: true
  git?: LinkedChatGit
  createdAt: string
}

export interface LinkedChatStart {
  threadId: string
  projectId: string
  parentThreadId: string
  parentProjectId: string
}
