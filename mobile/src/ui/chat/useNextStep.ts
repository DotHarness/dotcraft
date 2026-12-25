import { useCallback, useMemo, useState } from 'react'
import { useComputerLink } from '../../app-state/SessionContext'
import { plainMessage } from '../../core/draft'
import { NEXT_STEP_TRIGGER } from '../../core/nextStep'
import type { NextStepActions, NextStepReply } from './NextStepBox'

export function useNextStep(chatKey: string, ready: boolean): NextStepActions {
  const session = useComputerLink()
  const [replied, setReplied] = useState<NextStepReply | null>(null)
  const reply = useCallback<NextStepActions['reply']>(({ callId }, label) => {
    setReplied({ callId, failed: false })
    session.send(chatKey, plainMessage(label), NEXT_STEP_TRIGGER).catch(() => setReplied({ callId, failed: true }))
  }, [session, chatKey])
  const close = useCallback<NextStepActions['close']>(({ callId }) => session.closeNextStep(chatKey, callId), [session, chatKey])
  return useMemo(() => ({ ready, replied, reply, close }), [ready, replied, reply, close])
}
