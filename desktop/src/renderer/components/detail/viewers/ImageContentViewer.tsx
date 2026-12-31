import { useMemo, useState } from 'react'
import type { ViewerImage } from '../../../../shared/viewer/types'
import { useT } from '../../../contexts/LocaleContext'
import { useImageComments } from '../../conversation/imagePreview/useImageComments'
import { ImageSheet } from './ImageSheet'
import { useCommentChat } from './viewerChat'

export function ImageContentViewer({ image, remoteWorkspace }: { image: ViewerImage; remoteWorkspace: boolean }): JSX.Element {
  const t = useT()
  const { threadId, workspacePath } = useCommentChat()
  const chat = useMemo(
    () => threadId && workspacePath ? { threadId, workspacePath, remoteWorkspace } : null,
    [remoteWorkspace, threadId, workspacePath]
  )
  const comments = useImageComments(image, chat)
  const [failed, setFailed] = useState(false)
  const name = image.title?.trim() || t('imagePreview.untitled')

  if (failed) {
    return (
      <div role="status" style={{ margin: 'auto', color: 'var(--text-secondary)', fontSize: 'var(--type-ui-size)' }}>
        {t('imagePreview.loadFailed')}
      </div>
    )
  }
  return <ImageSheet src={image.src} alt={name} comments={comments} onError={() => setFailed(true)} />
}
