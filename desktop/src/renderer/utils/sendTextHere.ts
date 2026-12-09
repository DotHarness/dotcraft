import { useConversationStore } from '../stores/conversationStore'
import { buildComposerInputParts } from './composeInputParts'
import { enqueueTurn } from './enqueueTurn'
import { startTurnWithOptimisticUI } from './startTurn'
import type { DesktopTurnTrigger } from '../../shared/turnTriggers'

export async function sendTextHere(
  threadId: string,
  workspacePath: string,
  text: string,
  fallbackThreadName: string,
  turnTrigger?: DesktopTurnTrigger
): Promise<void> {
  if (useConversationStore.getState().turnStatus === 'idle') {
    await startTurnWithOptimisticUI({
      threadId,
      workspacePath,
      text,
      segments: [],
      images: [],
      files: [],
      fallbackThreadName,
      throwOnStartError: true,
      turnTrigger
    })
    return
  }
  const { inputParts } = buildComposerInputParts({ text })
  await enqueueTurn({
    identityWorkspacePath: workspacePath,
    clientUserMessageId: crypto.randomUUID(),
    threadId,
    input: inputParts,
    ...(turnTrigger ? { turnTrigger } : {})
  })
}
