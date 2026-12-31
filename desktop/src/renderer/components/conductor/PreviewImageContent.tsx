import { useMemo, type JSX } from 'react'
import { createPortal } from 'react-dom'
import { Download } from 'lucide-react'
import type { ViewerImage } from '../../../shared/viewer/types'
import { useLocale, useT } from '../../contexts/LocaleContext'
import { useSideChatStore, type SideChat } from '../../stores/sideChatStore'
import { downloadImage } from '../conversation/imagePreview/imageActions'
import { ImageContentViewer } from '../detail/viewers/ImageContentViewer'
import { ViewerHeaderSlotContext } from '../detail/viewers/ImageZoomPill'
import { ViewerChatContext, type ViewerChat } from '../detail/viewers/viewerChat'
import { IconButton } from '../ui/IconButton'
import styles from './ConductorPreviewDialog.module.css'

export function PreviewImageContent({ image, workspacePath, side, actions }: {
  image: ViewerImage
  workspacePath: string
  side: SideChat | undefined
  actions: HTMLElement | null
}): JSX.Element {
  const t = useT()
  const locale = useLocale()
  const chatKey = side?.key ?? null
  const viewerChat = useMemo<ViewerChat>(() => ({
    threadId: chatKey,
    workspacePath,
    turns: [],
    reveal: null,
    onRevealed: () => {},
    focusComposer: () => { if (chatKey) useSideChatStore.getState().requestFocus(chatKey) }
  }), [chatKey, workspacePath])
  return (
    <ViewerChatContext.Provider value={viewerChat}>
      {actions ? createPortal(
        <IconButton
          size={30}
          label={t('imagePreview.download')}
          tooltipLabel={t('imagePreview.download')}
          tooltipPlacement="bottom"
          icon={<Download size={16} aria-hidden />}
          onClick={() => { void downloadImage(image, t, locale) }}
        />,
        actions
      ) : null}
      <div className={`${styles.page} ${styles.file}`}>
        <ViewerHeaderSlotContext.Provider value={actions}>
          <ImageContentViewer image={image} remoteWorkspace={side?.remoteWorkspace === true} />
        </ViewerHeaderSlotContext.Provider>
      </div>
    </ViewerChatContext.Provider>
  )
}
