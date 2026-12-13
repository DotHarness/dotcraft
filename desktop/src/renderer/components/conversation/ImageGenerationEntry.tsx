import { useT } from '../../contexts/LocaleContext'
import { useConversationStore } from '../../stores/conversationStore'
import type { ConversationItem } from '../../types/conversation'
import { ActionTooltip } from '../ui/ActionTooltip'
import { generatedImage } from './imagePreview/galleryImages'
import { useImagePreview } from './imagePreview/useImagePreview'
import { ImageGenerationStatus } from './ImageGenerationStatus'
import styles from './ImageGenerationEntry.module.css'

export function ImageGenerationEntry({ item }: { item: ConversationItem }): JSX.Element {
  const t = useT()
  const remoteWorkspaceActive = useConversationStore((s) => s.remoteWorkspaceActive)
  const image = generatedImage(item, !remoteWorkspaceActive)
  const { open, openMenu, overlay } = useImagePreview()

  return (
    <div className={styles.entry}>
      <ImageGenerationStatus item={item} />
      {image && (
        <ActionTooltip label={item.savedPath?.trim() ?? ''} multiline wrapperClassName={styles.output}>
          <button
            type="button"
            aria-label={t('conversation.generatedImage.previewAria')}
            onClick={() => open(image, [image])}
            onContextMenu={(event) => openMenu(event, image, [image])}
            className={styles.preview}
          >
            <img src={image.src} alt={t('conversation.generatedImage.alt')} />
          </button>
        </ActionTooltip>
      )}
      {overlay}
    </div>
  )
}
