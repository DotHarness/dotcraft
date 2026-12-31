import { useCallback, useEffect, useRef, type JSX } from 'react'
import { createPortal } from 'react-dom'
import { RotateCw } from 'lucide-react'
import { useEmbeddedPage } from '../../browser/useEmbeddedPage'
import { useT } from '../../contexts/LocaleContext'
import type { PreviewFile } from '../../stores/conductorPreviewStore'
import type { WatchedChat } from '../../stores/sideChatStore'
import { addToast } from '../../stores/toastStore'
import { BrowserPageFeedback } from '../detail/viewers/BrowserPageFeedback'
import { Button } from '../ui/Button'
import { IconButton } from '../ui/IconButton'
import { Spinner } from '../ui/Spinner'
import styles from './ConductorPreviewDialog.module.css'

function openWebPage(url: string): void {
  if (/^https?:/i.test(url)) void window.api.shell.openExternal(url)
}

export function PreviewPageContent({ chat, page, chatKey, running, actions, onPageShown }: {
  chat: WatchedChat
  page: PreviewFile
  chatKey: string | null
  running: boolean
  actions: HTMLElement | null
  onPageShown: (body: HTMLElement | null) => void
}): JSX.Element {
  const t = useT()
  const body = useRef<HTMLDivElement>(null)
  const { workspacePath, projectId } = chat
  const { path } = page
  const resolveUrl = useCallback(async () => {
    const { url } = await window.api.workspace.viewer.toViewerUrl({ absolutePath: path, scope: { workspacePath, projectKey: projectId } })
    return url
  }, [path, projectId, workspacePath])
  const { tabId, state, reload } = useEmbeddedPage(body, {
    workspacePath, projectKey: projectId, resolveUrl, onOpenLink: openWebPage, raised: true, onPageShown
  })

  const run = useCallback((operation: () => Promise<unknown>): void => {
    operation().catch((error: unknown) => addToast(error instanceof Error ? error.message : String(error), 'error'))
  }, [])

  const wasRunning = useRef(running)
  useEffect(() => {
    const ended = wasRunning.current && !running
    wasRunning.current = running
    if (ended) reload()
  }, [reload, running])

  return (
    <>
      {actions ? createPortal(
        <>
          {tabId ? <BrowserPageFeedback tabId={tabId} threadId={chatKey} body={body} disabled={state !== 'ready'} run={run} /> : null}
          <IconButton size={30} icon={<RotateCw size={15} aria-hidden />} label={t('viewer.browser.reload')} onClick={reload} />
        </>,
        actions
      ) : null}
      <div ref={body} className={styles.page} aria-busy={state === 'loading'}>
        {state === 'failed' ? (
          <div className={styles.notice} role="status">
            <strong>{t('conductor.preview.failedTitle')}</strong>
            <p>{t('conductor.preview.failedBody')}</p>
            <Button size="sm" variant="secondary" onClick={reload}>{t('common.retry')}</Button>
          </div>
        ) : <div className={styles.notice}><Spinner size={18} /></div>}
      </div>
    </>
  )
}
