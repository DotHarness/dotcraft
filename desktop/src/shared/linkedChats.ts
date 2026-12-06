export type LinkedChatOutcome = 'completed' | 'failed' | 'stopped'
export type LinkedChatStatus = 'idle' | 'running' | 'waitingForInput' | LinkedChatOutcome
export type LinkedChatWait = 'approval' | 'input' | 'planConfirmation'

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
