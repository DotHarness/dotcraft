import { useAutoFixWaiting } from '../../stores/pullRequestAutoFixStore'
import { useThreadAwaitsAnswer } from '../../stores/threadTasksStore'
import type { ThreadRuntimeSnapshot } from '../../types/thread'

export type ThreadWaitingStatus = 'input' | 'approval' | null

type WaitingRuntime = Pick<ThreadRuntimeSnapshot, 'waitingOnApproval' | 'waitingOnInput'>

export function threadWaitingStatus(runtime: Partial<WaitingRuntime> | undefined): ThreadWaitingStatus {
  if (runtime?.waitingOnInput) return 'input'
  if (runtime?.waitingOnApproval) return 'approval'
  return null
}

export function useThreadWaitingStatus(
  threadId: string,
  runtime: Partial<WaitingRuntime> | undefined
): ThreadWaitingStatus {
  const awaitsAnswer = useThreadAwaitsAnswer(threadId)
  const autoFixWaiting = useAutoFixWaiting(threadId)
  return threadWaitingStatus(awaitsAnswer || autoFixWaiting ? { ...runtime, waitingOnInput: true } : runtime)
}
