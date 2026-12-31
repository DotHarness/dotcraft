import { sameFilePath } from '../../../../shared/workspaceProjectKey'
import { prefersReducedMotion } from '../../../utils/appearance'
import styles from './imageHandoff.module.css'

const NAMES = {
  scrim: 'image-preview-scrim',
  image: 'image-preview-image',
  composer: 'image-preview-composer'
}
const IMAGE_WAIT_MS = 800
const POLL_MS = 8

type Parts = Partial<Record<keyof typeof NAMES, HTMLElement | null>>

function name(parts: Parts): () => void {
  const entries = Object.entries(parts) as [keyof typeof NAMES, HTMLElement | null][]
  for (const [part, element] of entries) element?.style.setProperty('view-transition-name', NAMES[part])
  return () => { for (const [, element] of entries) element?.style.removeProperty('view-transition-name') }
}

type ShownImage = { path: string } | { src: string }

function shownImage(target: ShownImage): HTMLElement | null {
  for (const image of document.querySelectorAll<HTMLImageElement>('img[data-viewer-image]')) {
    const matches = 'path' in target
      ? sameFilePath(image.dataset.viewerImage!, target.path)
      : image.getAttribute('src') === target.src
    if (matches && image.complete && image.naturalWidth > 0 &&
      image.checkVisibility({ visibilityProperty: true })) return image
  }
  return null
}

// Frames are paused while a view transition captures, so this cannot wait on requestAnimationFrame.
async function waitForImage(target: ShownImage): Promise<HTMLElement | null> {
  const deadline = performance.now() + IMAGE_WAIT_MS
  for (;;) {
    const image = shownImage(target)
    if (image || performance.now() > deadline) return image
    await new Promise((resolve) => setTimeout(resolve, POLL_MS))
  }
}

export async function handOffImage({ target, from, open, close }: {
  target: ShownImage
  from: Required<Parts>
  open: () => Promise<boolean>
  close: () => void
}): Promise<void> {
  const root = document.documentElement
  if (root.classList.contains(styles.active)) return
  if (!document.startViewTransition || prefersReducedMotion()) {
    if (await open()) close()
    return
  }
  root.classList.add(styles.active)
  const release = [name(from)]
  const transition = document.startViewTransition(async () => {
    if (!await open()) {
      transition.skipTransition()
      return
    }
    const image = await waitForImage(target)
    close()
    release.push(name({ image }))
  })
  try {
    await transition.finished
  } finally {
    for (const undo of release) undo()
    root.classList.remove(styles.active)
  }
}
