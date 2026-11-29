import { useT } from '../../contexts/LocaleContext'
import type { ThreadWaitingStatus } from './threadWaitingStatus'

export function ThreadWaitingBadge({ status }: { status: NonNullable<ThreadWaitingStatus> }): JSX.Element {
  const t = useT()
  return (
    <span className="dc-status-badge" data-size="compact" data-tone={status === 'input' ? 'accent' : 'success'}>
      <span className="dc-status-badge__label">
        {t(status === 'input' ? 'threadEntry.pendingUserInput' : 'threadEntry.pendingApproval')}
      </span>
    </span>
  )
}
