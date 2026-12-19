import { Unlink, Wrench } from 'lucide-react'
import { useMemo, type JSX, type MouseEvent } from 'react'
import { forgeRefNumberLabel, forgeRefShortLabel, forgeRefUrl, type ForgePullSummary } from '../../../../shared/forgeReferences'
import { useT } from '../../../contexts/LocaleContext'
import { useConversationStore } from '../../../stores/conversationStore'
import { usePullAutoFix } from '../../../stores/pullRequestAutoFixStore'
import { useRemovePull } from '../../../stores/removedPulls'
import { useThreadStore } from '../../../stores/threadStore'
import { ActionTooltip } from '../../ui/ActionTooltip'
import { IconButton } from '../../ui/IconButton'
import { useLinkContextMenu } from '../LinkContextMenu'
import { autoFixHint, autoFixMenuItems } from './autoFixMenu'
import { ForgeRefGlyph, pullRequestLabel } from './forgeRefState'
import { openForgeLink } from './openForgeLink'
import { useForgeRefHoverCard } from './useForgeRefHoverCard'

export interface ChatPull {
  threadId: string
  workspacePath?: string
  pull: ForgePullSummary
}

export function PullRequestLink({ threadId, workspacePath, pull }: ChatPull): JSX.Element {
  const t = useT()
  const linkMenu = useLinkContextMenu()
  const open = pull.state !== 'merged' && pull.state !== 'closed'
  const { view, toggle } = usePullAutoFix(threadId, open ? pull : null, workspacePath)
  const enabled = view?.kind === 'on'
  const remove = useRemovePull(threadId, pull, enabled)
  const reference = forgeRefShortLabel(pull, null)
  const url = forgeRefUrl(pull)
  const label = `${pull.title}, ${pull.path}, ${pullRequestLabel(pull, t)}`
  const openLink = (href: string, event: MouseEvent<HTMLElement>): void => {
    void openForgeLink(href, event, t)
  }
  const load = useMemo(() => ({ status: 'ready' as const, ref: pull }), [pull])
  const { anchorProps, card } = useForgeRefHoverCard<HTMLButtonElement>({
    repo: pull,
    load,
    label,
    preferredSide: 'left',
    panelSelector: '.conversation-summary',
    onOpenLink: openLink
  })
  const action = t('autoFix.label')
  const hint = view ? autoFixHint(view, pull.provider, t) : undefined

  return (
    <li className={view ? 'conversation-summary-row-item' : undefined}>
      <button
        type="button"
        className="conversation-summary-row conversation-summary-row--action"
        aria-label={label}
        {...anchorProps}
        onClick={(event) => openLink(url, event)}
        onAuxClick={(event) => {
          if (event.button !== 1) return
          event.preventDefault()
          openLink(url, event)
        }}
        onContextMenu={(event) => linkMenu.openFromEvent(event, {
          url,
          threadId: useConversationStore.getState().workspacePath ? useThreadStore.getState().activeThreadId : null,
          reference,
          extraItems: [
            ...(open ? autoFixMenuItems(view, toggle, pull.provider, t) : []),
            { type: 'separator' },
            { label: t('summary.pullRequests.remove'), icon: <Unlink size={16} />, onClick: remove }
          ]
        })}
      >
        <span className="conversation-summary-row__leading" aria-hidden>
          <ForgeRefGlyph refData={pull} size={16} />
        </span>
        <span className="conversation-summary-row__label">{pull.title}</span>
        <span className="conversation-summary-row__meta">{forgeRefNumberLabel(pull)}</span>
      </button>
      {view ? (
        <span className="conversation-summary-row__trailing">
          <ActionTooltip label={action} detail={hint} multiline>
            <IconButton
              icon={<Wrench size={14} fill={enabled ? 'currentColor' : 'none'} aria-hidden />}
              size={24}
              label={`${action}: ${reference}`}
              aria-pressed={enabled}
              aria-description={hint}
              disabled={view.kind === 'unavailable'}
              onClick={toggle}
            />
          </ActionTooltip>
        </span>
      ) : null}
      {card}
      {linkMenu.menu}
    </li>
  )
}
