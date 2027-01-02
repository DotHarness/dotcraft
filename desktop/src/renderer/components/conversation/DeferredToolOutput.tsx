import { useContext, useEffect, useState } from 'react'
import { useT } from '../../contexts/LocaleContext'
import { loadToolItemDetails, type DeferredToolItemTarget } from '../../stores/toolOutputDetails'
import { loadTranscriptItemDetails } from '../../stores/subAgentTranscriptStore'
import { Button } from '../ui/Button'
import { Spinner } from '../ui/Spinner'
import { TranscriptThreadContext } from './transcriptDiffs'

export function DeferredToolOutput({ target }: { target: DeferredToolItemTarget }): JSX.Element {
  const t = useT()
  const child = useContext(TranscriptThreadContext)
  const [failedKey, setFailedKey] = useState<string | null>(null)
  const targetKey = target.threadId + ':' + target.turnId + ':' + (target.callId ?? target.itemId)

  useEffect(() => {
    if (failedKey === targetKey) return
    let active = true
    const load = child ? loadTranscriptItemDetails : loadToolItemDetails
    void load([target], () => active).catch(() => {
      if (active) setFailedKey(targetKey)
    })
    return () => { active = false }
  }, [child, target.threadId, target.turnId, target.itemId, target.callId, targetKey, failedKey])

  if (failedKey !== targetKey) {
    return (
      <div role="status" aria-label={t('conversation.turnWorkLoading')}>
        <Spinner size={14} />
      </div>
    )
  }
  return (
    <div role="alert">
      <span>{t('conversation.turnWorkFailed')}</span>
      <Button variant="ghost" size="sm" onClick={() => setFailedKey(null)}>
        {t('conversation.turnWorkRetry')}
      </Button>
    </div>
  )
}
