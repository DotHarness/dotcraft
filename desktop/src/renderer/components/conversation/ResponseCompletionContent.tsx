import { Fragment } from 'react'
import { TurnArtifacts } from './TurnArtifacts'
import { TurnAutomations } from './TurnAutomations'
import { TurnCompletionSummary } from './TurnCompletionSummary'
import { TurnThreadActions } from './TurnThreadActions'

export function ResponseCompletionContent({ threadId, turnIds }: {
  threadId: string
  turnIds: readonly string[]
}): JSX.Element {
  return (
    <>
      {turnIds.map((turnId) => <Fragment key={turnId}>
        <TurnThreadActions turnId={turnId} />
        <TurnAutomations turnId={turnId} />
      </Fragment>)}
      <TurnArtifacts turnIds={turnIds} />
      <TurnCompletionSummary turnIds={turnIds} threadId={threadId} />
    </>
  )
}
