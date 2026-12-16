import { useCallback, useEffect, useMemo, type JSX, type MouseEvent } from 'react'
import { useT } from '../../../contexts/LocaleContext'
import { useBranchPullRequest, useForgeRefStore, type ForgeRefLoad } from '../../../stores/forgeRefStore'
import { useConversationStore } from '../../../stores/conversationStore'
import { useThreadStore } from '../../../stores/threadStore'
import { forgeRefNumberLabel, forgeRefShortLabel, forgeRefUrl } from '../../../../shared/forgeReferences'
import { useLinkContextMenu } from '../LinkContextMenu'
import { inspectThreadPullAutoFix } from '../../../stores/pullRequestAutoFixStore'
import { autoFixMenuItems } from './autoFixMenu'
import { ForgeRefGlyph, pullRequestLabel } from './forgeRefState'
import { openForgeLink } from './openForgeLink'
import { useForgeRefHoverCard } from './useForgeRefHoverCard'

const OPEN_PULL_REFRESH_MS = 30_000

export function BranchPullRequestPill({ gitPath, branch }: { gitPath: string; branch: string | null }): JSX.Element | null {
  const t = useT()
  const enabled = Boolean(gitPath && branch)
  const pull = useBranchPullRequest(gitPath, branch, enabled)
  const pullOpen = pull != null && pull.state !== 'merged' && pull.state !== 'closed'
  const label = pull ? pullRequestLabel(pull, t) : ''
  const linkMenu = useLinkContextMenu()
  const activeThreadId = useThreadStore((s) => s.activeThreadId)
  const workspacePath = useConversationStore((s) => s.workspacePath)
  const openLink = (url: string, event: MouseEvent<HTMLElement>): void => {
    void openForgeLink(url, event, t)
  }
  const load = useMemo<ForgeRefLoad>(() => (pull ? { status: 'ready', ref: pull } : { status: 'loading' }), [pull])
  const revalidate = useCallback(() => {
    if (branch) void useForgeRefStore.getState().ensureBranchPull(gitPath, branch)
  }, [branch, gitPath])
  const { anchorProps, card } = useForgeRefHoverCard<HTMLButtonElement>({
    repo: pull,
    load,
    label,
    preferredSide: 'above',
    onOpenLink: openLink,
    onOpen: revalidate,
    overComposer: true
  })

  useEffect(() => {
    if (!enabled || !branch) return
    const refresh = (): void => {
      void useForgeRefStore.getState().ensureBranchPull(gitPath, branch, { force: true })
    }
    window.addEventListener('focus', refresh)
    return () => window.removeEventListener('focus', refresh)
  }, [branch, enabled, gitPath])

  useEffect(() => {
    if (!enabled || !branch || !pullOpen) return
    const timer = window.setInterval(() => {
      if (document.hasFocus()) void useForgeRefStore.getState().ensureBranchPull(gitPath, branch, { force: true })
    }, OPEN_PULL_REFRESH_MS)
    return () => window.clearInterval(timer)
  }, [branch, enabled, gitPath, pullOpen])

  useEffect(() => {
    if (!activeThreadId || !pull || !pullOpen) return
    inspectThreadPullAutoFix(activeThreadId, {
      provider: pull.provider,
      host: pull.host,
      path: pull.path,
      kind: 'pull',
      number: pull.number
    }, workspacePath ?? undefined)
  }, [activeThreadId, pull, pullOpen, workspacePath])

  if (!pull) return null

  return (
    <>
      <button
        type="button"
        className="dc-composer-pill dc-gh-branch-pill"
        aria-label={label}
        {...anchorProps}
        onClick={(event) => openLink(forgeRefUrl(pull), event)}
        onAuxClick={(event) => {
          if (event.button !== 1) return
          event.preventDefault()
          openLink(forgeRefUrl(pull), event)
        }}
        onContextMenu={(event) => linkMenu.openFromEvent(event, {
          url: forgeRefUrl(pull),
          threadId: workspacePath ? activeThreadId : null,
          reference: forgeRefShortLabel(pull, null),
          extraItems: pullOpen ? autoFixMenuItems(activeThreadId, pull.provider, t) : []
        })}
      >
        <ForgeRefGlyph refData={pull} size={17} />
        <span>{forgeRefNumberLabel(pull)}</span>
      </button>
      {card}
      {linkMenu.menu}
    </>
  )
}
