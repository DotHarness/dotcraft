import { useContext, useEffect, useMemo, useState, type JSX } from 'react'
import { useT } from '../../contexts/LocaleContext'
import { attachmentImageScope, ImageReadScopeContext, loadScopedImageDataUrl, type GalleryImage } from './imagePreview/galleryImages'
import { useImagePreview } from './imagePreview/useImagePreview'
import styles from './QueuedInputDock.module.css'

export function QueuedImageThumbnails({ images, threadId }: {
  images: GalleryImage[]
  threadId: string
}): JSX.Element {
  const suppliedScope = useContext(ImageReadScopeContext)
  const scope = useMemo(() => suppliedScope ?? attachmentImageScope(threadId), [suppliedScope, threadId])
  const gallery = images.map(image => image.localPath ? { ...image, scope } : image)
  const preview = useImagePreview('attachment')

  return (
    <div className={styles.thumbs}>
      {gallery.map((image, index) => (
        <QueuedImageThumbnail
          key={image.key}
          image={image}
          index={index}
          onOpen={() => preview.open(image, gallery)}
          onContextMenu={(event) => preview.openMenu(event, image, gallery)}
        />
      ))}
      {preview.overlay}
    </div>
  )
}

function QueuedImageThumbnail({ image, index, onOpen, onContextMenu }: {
  image: GalleryImage
  index: number
  onOpen: () => void
  onContextMenu: React.MouseEventHandler<HTMLButtonElement>
}): JSX.Element | null {
  const t = useT()
  const { src, localPath, scope } = image
  const [resolvedSrc, setResolvedSrc] = useState(src)

  useEffect(() => {
    setResolvedSrc(src)
    if (src || !localPath || !scope) return
    let active = true
    void loadScopedImageDataUrl(localPath, scope)
      .then((result) => { if (active) setResolvedSrc(result) })
      .catch(() => {})
    return () => { active = false }
  }, [src, localPath, scope])

  if (!resolvedSrc) return null
  return (
    <button
      type="button"
      className={styles.thumb}
      aria-label={t('conversation.viewAttachedImageAria', { index: index + 1 })}
      onClick={onOpen}
      onContextMenu={onContextMenu}
    >
      <img
        src={resolvedSrc}
        alt={t('composer.queueImagePreview')}
        draggable={false}
        onError={() => setResolvedSrc(undefined)}
      />
    </button>
  )
}
