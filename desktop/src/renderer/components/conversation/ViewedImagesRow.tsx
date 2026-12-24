import { useEffect, useLayoutEffect, useRef, useState } from 'react'
import { Image as ImageIcon } from 'lucide-react'
import { useT } from '../../contexts/LocaleContext'
import { resolveGalleryImageSrc, type GalleryImage } from './imagePreview/galleryImages'
import { useImagePreview } from './imagePreview/useImagePreview'
import { ToolDisclosure } from './ToolDisclosure'
import styles from './ViewedImagesRow.module.css'

type ThumbnailState = 'ready' | 'entering' | 'failed'

function atEnd(strip: HTMLElement): boolean {
  return strip.scrollWidth - strip.clientWidth - Math.abs(strip.scrollLeft) <= 1
}

export function ViewedImagesRow({ images, live }: { images: GalleryImage[]; live: boolean }): JSX.Element {
  const t = useT()
  const { open, openMenu, overlay, active } = useImagePreview()
  const [expanded, setExpanded] = useState(true)
  const [states, setStates] = useState<Map<string, ThumbnailState>>(() => new Map())
  const [resolvedSrcs, setResolvedSrcs] = useState<Map<string, string>>(() => new Map())
  const stripRef = useRef<HTMLDivElement>(null)
  const [following, setFollowing] = useState(false)
  const resolvedImages = images.map((image) => {
    const src = image.src ?? resolvedSrcs.get(image.key)
    return src && src !== image.src ? { ...image, src } : image
  })
  const ready = resolvedImages.filter(({ key }) => states.has(key) && states.get(key) !== 'failed')
  const paused = !expanded || active

  useEffect(() => {
    if (!expanded) return
    const pending = images.filter((image) => !image.src && !resolvedSrcs.has(image.key) && image.threadImageRef)
    if (pending.length === 0) return
    let cancelled = false
    for (const image of pending) {
      void resolveGalleryImageSrc(image).then(
        (src) => {
          if (!cancelled) setResolvedSrcs((prev) => new Map(prev).set(image.key, src))
        },
        () => {
          if (!cancelled) setStates((prev) => new Map(prev).set(image.key, 'failed'))
        }
      )
    }
    return () => { cancelled = true }
  }, [expanded, images])

  function stopFollowing(): void {
    const strip = stripRef.current
    if (following && strip && !atEnd(strip)) {
      strip.scrollTo({ left: strip.scrollLeft, behavior: 'instant' })
    }
    setFollowing(false)
  }

  function onReady(key: string): void {
    const strip = stripRef.current
    const follow = live && !paused && !!strip && !strip.querySelector(':focus-visible')
      && (following || atEnd(strip))
    setFollowing(follow)
    setStates((prev) => new Map(prev).set(key, follow ? 'entering' : 'ready'))
  }

  useLayoutEffect(() => {
    const strip = stripRef.current
    if (!strip || !following) return
    if (paused || atEnd(strip)) {
      stopFollowing()
      return
    }
    const end = strip.scrollWidth - strip.clientWidth
    strip.scrollTo({ left: getComputedStyle(strip).direction === 'rtl' ? -end : end })
  }, [following, paused, ready.length])

  return (
    <>
      <ToolDisclosure
        expanded={expanded}
        expandable={!images.every(({ key }) => states.get(key) === 'failed')}
        onToggle={() => setExpanded((value) => !value)}
        icon={{ icon: ImageIcon }}
        title={images.length === 1
          ? t('toolCall.activity.viewedImages.one')
          : t('toolCall.activity.viewedImages.other', { count: images.length })}
      >
        <div
          ref={stripRef}
          className={styles.strip}
          data-following={following || undefined}
          onWheel={(event) => { if (event.deltaX || event.shiftKey) stopFollowing() }}
          onPointerDown={stopFollowing}
          onFocusCapture={stopFollowing}
          onScrollEnd={(event) => { if (atEnd(event.currentTarget)) setFollowing(false) }}
        >
          {resolvedImages.map((image, index) => {
            const state = states.get(image.key)
            return (
              <button
                key={image.key}
                type="button"
                className={styles.thumbnail}
                hidden={!state || state === 'failed'}
                data-enter={state === 'entering'}
                aria-label={t('conversation.toolOutputImage.previewAria', { index: index + 1 })}
                onClick={() => open(image, ready)}
                onContextMenu={(event) => openMenu(event, image, ready)}
              >
                {image.src && (
                  <img
                    src={image.src}
                    alt={t('conversation.toolOutputImage.alt', { index: index + 1 })}
                    onLoad={() => onReady(image.key)}
                    onError={() => setStates((prev) => new Map(prev).set(image.key, 'failed'))}
                  />
                )}
              </button>
            )
          })}
        </div>
      </ToolDisclosure>
      {overlay}
    </>
  )
}
