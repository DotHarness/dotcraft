import { answerWrapUp, type WrapUpResult } from '@dotcraft/sdk/wrap-up'
import type { DesktopThreadTasks } from './threadTaskService'
import type { ThreadTaskToolCall } from './threadTaskTools'

export function wrapUpTool(
  tasks: DesktopThreadTasks | undefined,
  args: Record<string, unknown>,
  call: ThreadTaskToolCall
): WrapUpResult {
  const { result, question } = answerWrapUp(args)
  const threadId = call.threadId?.trim()
  if (result.success && tasks && threadId) {
    if (question?.blocked && call.turnId && call.callId) {
      tasks.stageQuestion(threadId, call.turnId, call.callId, question.ask)
    } else tasks.clearQuestion(threadId)
  }
  return result
}
