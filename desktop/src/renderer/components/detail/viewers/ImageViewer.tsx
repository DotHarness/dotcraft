import { useState } from 'react'
import { basename } from '../../../utils/path'
import { buildVersionedViewerUrl } from '../../../utils/viewerUrl'
import { fileComments } from '../../conversation/imagePreview/useImageComments'
import { FileChangedNotice } from './FileChangedNotice'
import type { FilePreviewProps } from './filePreview'
import { ImageSheet } from './ImageSheet'
import { UnavailableNotice } from './UnavailableNotice'
import { useViewerFileVersion } from './useViewerFileVersion'
import { useCommentThreadId, useFileReveal } from './viewerChat'

export function ImageViewer({ absolutePath, relativePath, tabId }: FilePreviewProps): JSX.Element {
  const { version, stale, refresh } = useViewerFileVersion(absolutePath)
  const { reveal, onRevealed } = useFileReveal(tabId)
  const commentable = useCommentThreadId() !== null
  const [failed, setFailed] = useState(false)

  if (failed) {
    const retry = (): void => {
      setFailed(false)
      refresh()
    }
    return <UnavailableNotice absolutePath={absolutePath} relativePath={relativePath} reason={{ kind: 'load', onRetry: retry }} />
  }

  return (
    <>
      {stale && <FileChangedNotice onRefresh={refresh} />}
      <ImageSheet
        path={absolutePath}
        src={buildVersionedViewerUrl(absolutePath, version)}
        alt={basename(absolutePath)}
        comments={fileComments(absolutePath, commentable)}
        reveal={reveal}
        onRevealed={onRevealed}
        onError={() => setFailed(true)}
      />
    </>
  )
}
