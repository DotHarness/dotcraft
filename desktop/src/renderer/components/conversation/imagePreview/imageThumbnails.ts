import { useEffect, useState } from 'react'
import { galleryImageSourceKey, resolveGalleryImageSrc, type GalleryImage } from './galleryImages'
import { blobToDataUrl, imageSourceToBlob } from './imageData'

function canDownscale(src: string): boolean {
  return typeof createImageBitmap !== 'undefined' && /^data:image\/(?:png|jpeg|webp|bmp);base64,/i.test(src)
}

export async function downscaleImage(src: string, height = 160): Promise<string> {
  if (!canDownscale(src)) return src
  let bitmap: ImageBitmap | undefined
  try {
    bitmap = await createImageBitmap(await imageSourceToBlob(src))
    const scale = Math.min(4 * height / bitmap.width, height / bitmap.height)
    if (scale >= 1) return src
    const canvas = new OffscreenCanvas(
      Math.max(1, Math.round(bitmap.width * scale)),
      Math.max(1, Math.round(bitmap.height * scale))
    )
    const context = canvas.getContext('2d')
    if (!context) return src
    context.drawImage(bitmap, 0, 0, canvas.width, canvas.height)
    const blob = await canvas.convertToBlob({ type: 'image/webp', quality: 0.9 })
    return await blobToDataUrl(blob)
  } catch {
    return src
  } finally {
    bitmap?.close()
  }
}

const pending = new Map<string, Promise<string>>()
const thumbnails = new Map<string, string>()

function loadThumbnail(image: GalleryImage, source: string): Promise<string> {
  const cached = thumbnails.get(source)
  if (cached) return Promise.resolve(cached)
  const existing = pending.get(source)
  if (existing) return existing
  const request = resolveGalleryImageSrc(image).then(async original => {
    const thumbnail = await downscaleImage(original)
    if (!image.src && thumbnail !== original) {
      thumbnails.set(source, thumbnail)
      if (thumbnails.size > 32) thumbnails.delete(thumbnails.keys().next().value!)
    }
    return thumbnail
  }).finally(() => pending.delete(source))
  pending.set(source, request)
  return request
}

interface Thumbnail {
  source: string
  src: string | null
}

export function useImageThumbnails(images: GalleryImage[], enabled: boolean) {
  const [loaded, setLoaded] = useState(() => new Map<string, Thumbnail>())
  const entries = images.map(image => {
    const source = galleryImageSourceKey(image)
    const value = loaded.get(image.key)
    const src = value?.source === source ? value.src : undefined
    return { image, source, src, onError: () => update(image.key, source, null) }
  })

  function update(key: string, source: string, src: string | null): void {
    setLoaded(previous => new Map(previous).set(key, { source, src }))
  }

  useEffect(() => {
    if (!enabled) return
    let cancelled = false
    async function load(): Promise<void> {
      for (const { image, source, src } of entries) {
        if (src !== undefined) continue
        const thumbnail = image.src && !canDownscale(image.src)
          ? image.src
          : await loadThumbnail(image, source).catch(() => null)
        if (cancelled) return
        update(image.key, source, thumbnail)
      }
    }
    void load()
    return () => { cancelled = true }
  }, [images, enabled])

  return entries
}
