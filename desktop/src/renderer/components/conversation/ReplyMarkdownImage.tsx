import { useContext, useState } from 'react'
import { useT } from '../../contexts/LocaleContext'
import { useConversationStore } from '../../stores/conversationStore'
import { ImageReadScopeContext } from './imagePreview/galleryImages'
import { markReplyImageFailed, resolveReplyImage, type ReplyImage } from './imagePreview/replyImages'
import { useImagePreview } from './imagePreview/useImagePreview'

interface ImageProps {
  src?: string
  alt?: string
  title?: string
}

export function ReplyMarkdownImage({ src, alt = '', title }: ImageProps): JSX.Element | string | null {
  const scope = useContext(ImageReadScopeContext)
  const remoteWorkspace = useConversationStore((state) => state.remoteWorkspaceActive)
  if (!src) return alt || null
  const resolved = resolveReplyImage(src, alt, { scope, remoteWorkspace })
  return resolved
    ? <PreviewableImage key={resolved.image.key} resolved={resolved} alt={alt} title={title} />
    : alt || null
}

function PreviewableImage({ resolved, alt, title }: { resolved: ReplyImage; alt: string; title?: string }): JSX.Element | string | null {
  const t = useT()
  const [failed, setFailed] = useState(false)
  const { open, openMenu, overlay } = useImagePreview()
  const { image, displaySrc } = resolved
  if (failed) return alt || null
  return (
    <>
      {/* A button would shrink to its content and collapse images without an intrinsic width. */}
      <span
        role="button"
        tabIndex={0}
        className="dc-reply-markdown-image-button"
        aria-label={alt ? undefined : t('conversation.image.open')}
        onClick={() => open(image, [image])}
        onKeyDown={(event) => {
          if (event.key !== 'Enter' && event.key !== ' ') return
          event.preventDefault()
          open(image, [image])
        }}
        onContextMenu={(event) => openMenu(event, image, [image])}
      >
        <img className="dc-reply-markdown-image" src={displaySrc} alt={alt} title={title} loading="lazy" onError={() => { markReplyImageFailed(image.key); setFailed(true) }} />
      </span>
      {overlay}
    </>
  )
}
