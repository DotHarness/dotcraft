import { useContext, useEffect, useState } from 'react'
import { useT } from '../../contexts/LocaleContext'
import { useConversationStore } from '../../stores/conversationStore'
import type { ConversationItem } from '../../types/conversation'
import { ActionTooltip } from '../ui/ActionTooltip'
import { generatedImage, ImageReadScopeContext, resolveGalleryImageSrc } from './imagePreview/galleryImages'
import { useImagePreview } from './imagePreview/useImagePreview'
import { ImageGenerationStatus } from './ImageGenerationStatus'
import styles from './ImageGenerationEntry.module.css'

export function ImageGenerationEntry({ item, threadId }: { item: ConversationItem; threadId?: string }): JSX.Element {
  const t = useT()
  const remoteWorkspaceActive = useConversationStore((s) => s.remoteWorkspaceActive)
  const scope = useContext(ImageReadScopeContext) ?? undefined
  const image = generatedImage(item, !remoteWorkspaceActive, threadId, scope)
  const [resolvedSrc, setResolvedSrc] = useState<string | undefined>(image?.src)
  const { open, openMenu, overlay } = useImagePreview()

  useEffect(() => {
    if (image?.src) {
      setResolvedSrc(image.src)
      return
    }
    if (!image?.threadImageRef) {
      setResolvedSrc(undefined)
      return
    }
    let cancelled = false
    void resolveGalleryImageSrc(image).then(
      (src) => { if (!cancelled) setResolvedSrc(src) },
      () => { if (!cancelled) setResolvedSrc(undefined) }
    )
    return () => { cancelled = true }
  }, [image?.key, image?.src, image?.threadImageRef?.turnId, image?.threadImageRef?.itemId, image?.threadImageRef?.index])

  const displayImage = image && resolvedSrc ? { ...image, src: resolvedSrc } : null

  return (
    <div className={styles.entry}>
      <ImageGenerationStatus item={item} />
      {displayImage && (
        <ActionTooltip label={item.savedPath?.trim() ?? ''} multiline wrapperClassName={styles.output}>
          <button
            type="button"
            aria-label={t('conversation.generatedImage.previewAria')}
            onClick={() => open(displayImage, [displayImage])}
            onContextMenu={(event) => openMenu(event, displayImage, [displayImage])}
            className={styles.preview}
          >
            <img src={displayImage.src} alt={t('conversation.generatedImage.alt')} />
          </button>
        </ActionTooltip>
      )}
      {overlay}
    </div>
  )
}
