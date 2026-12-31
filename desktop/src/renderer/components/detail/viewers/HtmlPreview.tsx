import { useCallback, useEffect, useRef } from 'react'
import { useEmbeddedPage } from '../../../browser/useEmbeddedPage'
import { useT } from '../../../contexts/LocaleContext'
import { useDetailPanelStore } from '../../../stores/detailPanelStore'
import { addToast } from '../../../stores/toastStore'
import { openConversationLink, openFileViewer } from '../../../utils/conversationDeepLink'
import { viewerUrlToLocalPath } from '../../../utils/viewerUrlAddress'
import { Spinner } from '../../ui/Spinner'
import type { FilePreviewProps } from './filePreview'
import { UnavailableNotice } from './UnavailableNotice'
import { useViewerTabOnScreen } from './useViewerTabOnScreen'

export function HtmlPreview({ tabId, absolutePath, relativePath, version }: FilePreviewProps & { version: number }): JSX.Element {
  const t = useT()
  const body = useRef<HTMLDivElement>(null)
  const threadId = useDetailPanelStore((s) => s.currentThreadId)!
  const workspacePath = useDetailPanelStore((s) => s.currentWorkspacePath)!
  const projectKey = useDetailPanelStore((s) => s.getCurrentScope()?.projectKey)
  const visible = useViewerTabOnScreen(tabId)

  const resolveUrl = useCallback(async () => {
    const { viewer } = window.api.workspace
    const authorized = await viewer.authorizeFile({
      absolutePath,
      workspacePath: useDetailPanelStore.getState().getCurrentPanel().browserWorkspacePath || workspacePath,
      preview: true
    })
    return (await viewer.toViewerUrl({ absolutePath: authorized.absolutePath })).url
  }, [absolutePath, workspacePath])

  const onOpenLink = useCallback((url: string): void => {
    const localPath = viewerUrlToLocalPath(url)
    if (!localPath) {
      void openConversationLink({ target: url, workspacePath, threadId, t })
      return
    }
    // Opening a file grants access to it, so the page may only open files it can already read.
    void window.api.workspace.viewer.toViewerUrl({ absolutePath: localPath }).then(
      () => openFileViewer({ threadId, workspacePath, absolutePath: localPath, forceNew: false, t }),
      () => addToast(t('conversation.deepLink.rejectUnreadable'), 'warning')
    )
  }, [t, threadId, workspacePath])

  const { state, reload } = useEmbeddedPage(body, { workspacePath, projectKey, resolveUrl, onOpenLink, visible, singlePage: true })

  const shownVersion = useRef(version)
  useEffect(() => {
    if (shownVersion.current === version) return
    shownVersion.current = version
    reload()
  }, [reload, version])

  if (state === 'failed') {
    return <UnavailableNotice absolutePath={absolutePath} relativePath={relativePath} reason={{ kind: 'load', onRetry: reload }} />
  }
  return (
    <div ref={body} className="dc-file-editor__centered" aria-busy={state === 'loading'}>
      {state === 'loading' && <Spinner size={18} />}
    </div>
  )
}
