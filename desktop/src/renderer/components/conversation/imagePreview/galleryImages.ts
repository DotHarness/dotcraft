import { createContext } from 'react'
import type { AppServerConnectionSource } from '../../../../shared/appServerBoundary'
import { useConnectionStore } from '../../../stores/connectionStore'
import { useThreadStore } from '../../../stores/threadStore'
import { getThreadConnection } from '../../../stores/threadConnectionStore'
import type { ConversationItem, ConversationTurn, ThreadImageRef } from '../../../types/conversation'
import { projectInputParts } from '../../../utils/inputPresentation'
import { isVisibleUserMessage } from '../../../utils/visibleUserMessage'
import { isWorkspaceImagePath, replyMessageImages } from './replyImages'

export interface ImageReadScope {
  source?: AppServerConnectionSource
  workspacePath?: string
  effectiveWorkspacePath?: string
  projectId?: string
  threadId?: string
  remoteWorkspace?: boolean
  reportSources?: readonly ReportImageSource[]
}

export interface ReportImageSource {
  roots: string[]
  workspacePath: string
  threadId: string
  projectId: string
  source: AppServerConnectionSource
}

export const ImageReadScopeContext = createContext<ImageReadScope | null>(null)

export function attachmentImageScope(threadId?: string, workspacePath?: string): ImageReadScope {
  const target = threadId ? getThreadConnection(threadId) : undefined
  const foreground = useConnectionStore.getState()
  const source = target ? { connectionKey: target.connectionKey, connectionId: target.connectionId } : (foreground.connectionKey && foreground.connectionId
    ? { connectionKey: foreground.connectionKey, connectionId: foreground.connectionId } : undefined)
  const threads = useThreadStore.getState()
  const thread = threads.activeThread?.id === threadId ? threads.activeThread : threads.threadList.find(t => t.id === threadId)
  return { source, workspacePath: thread?.workspacePath ?? workspacePath }
}

export interface GalleryImage {
  key: string
  src?: string
  localPath?: string
  threadImageRef?: ThreadImageRef & { threadId: string }
  title?: string
  revealPath?: string
  address?: string
  scope?: ImageReadScope
}

export const ConversationImagesContext = createContext<(() => GalleryImage[]) | null>(null)

const MAX_IMAGE_DATA_URL_CACHE = 64
const localImageDataUrls = new Map<string, string>()
const threadImageDataUrls = new Map<string, string>()

function getCachedLru(cache: Map<string, string>, key: string): string | undefined {
  const value = cache.get(key)
  if (value === undefined) return undefined
  cache.delete(key)
  cache.set(key, value)
  return value
}

function setCachedLru(cache: Map<string, string>, key: string, value: string): void {
  cache.delete(key)
  cache.set(key, value)
  while (cache.size > MAX_IMAGE_DATA_URL_CACHE) {
    const oldest = cache.keys().next().value
    if (oldest === undefined) break
    cache.delete(oldest)
  }
}

function imageCacheKey(path: string, scope: ImageReadScope): string {
  return JSON.stringify([scope.source?.connectionKey, scope.source?.connectionId, scope.workspacePath, path])
}

function threadImageCacheKey(ref: ThreadImageRef & { threadId: string }, scope?: ImageReadScope): string {
  return JSON.stringify([
    scope?.source?.connectionKey,
    scope?.source?.connectionId,
    ref.threadId,
    ref.turnId,
    ref.itemId,
    ref.index
  ])
}

function cachedLocalImageDataUrl(path: string, scope: ImageReadScope): string | undefined {
  return getCachedLru(localImageDataUrls, imageCacheKey(path, scope))
}

export async function loadScopedImageDataUrl(path: string, scope: ImageReadScope): Promise<string> {
  if (!scope.source && scope.workspacePath && !isWorkspaceImagePath(path, scope.workspacePath)) {
    throw new Error('Image belongs to a different workspace.')
  }
  const key = imageCacheKey(path, scope)
  const cached = getCachedLru(localImageDataUrls, key)
  if (cached) return cached
  const { dataUrl } = await window.api.workspace.readImageAsDataUrl({ path, source: scope.source, workspacePath: scope.workspacePath })
  if (!dataUrl) throw new Error('Image is unavailable.')
  setCachedLru(localImageDataUrls, key, dataUrl)
  return dataUrl
}

export async function loadThreadImageDataUrl(
  ref: ThreadImageRef & { threadId: string },
  scope?: ImageReadScope
): Promise<string> {
  const effectiveScope = scope ?? attachmentImageScope(ref.threadId)
  const key = threadImageCacheKey(ref, effectiveScope)
  const cached = getCachedLru(threadImageDataUrls, key)
  if (cached) return cached
  const params = {
    threadId: ref.threadId,
    turnId: ref.turnId,
    itemId: ref.itemId,
    index: ref.index
  }
  const response = (effectiveScope.source
    ? await window.api.appServer.sendConnectionRequest(
      effectiveScope.source.connectionKey,
      'thread/image/read',
      params,
      undefined,
      { connectionId: effectiveScope.source.connectionId }
    )
    : await window.api.appServer.sendRequest('thread/image/read', params)) as {
    dataBase64?: string
    mediaType?: string
  }
  const dataBase64 = response?.dataBase64?.trim()
  if (!dataBase64) throw new Error('Image is unavailable.')
  const dataUrl = `data:${response.mediaType?.trim() || ref.mediaType || 'image/png'};base64,${dataBase64}`
  setCachedLru(threadImageDataUrls, key, dataUrl)
  return dataUrl
}

export function loadLocalImageDataUrl(path: string, threadId?: string, workspacePath?: string): Promise<string> {
  return loadScopedImageDataUrl(path, attachmentImageScope(threadId, workspacePath))
}

export function resolveGalleryImageSrc(image: GalleryImage): Promise<string> {
  if (image.src) return Promise.resolve(image.src)
  if (image.threadImageRef) return loadThreadImageDataUrl(image.threadImageRef, image.scope)
  if (image.localPath) return image.scope ? loadScopedImageDataUrl(image.localPath, image.scope) : loadLocalImageDataUrl(image.localPath)
  return Promise.reject(new Error('Image is unavailable.'))
}

function toolOutputImageKey(itemId: string, contentIndex: number): string {
  return `${itemId}-image-${contentIndex}`
}

export function userImageKeys(messageId: string, sources: string[]): string[] {
  const seen = new Map<string, number>()
  return sources.map((source) => {
    const occurrence = seen.get(source) ?? 0
    seen.set(source, occurrence + 1)
    return `${messageId}-attachment-${occurrence}-${source}`
  })
}

export function collectConversationImages(
  turns: ConversationTurn[],
  options: { localFiles: boolean; scope?: ImageReadScope }
): GalleryImage[] {
  const images: GalleryImage[] = []
  for (const turn of turns) {
    const visibleUsers = turn.items.filter(isVisibleUserMessage)
    for (const item of visibleUsers) images.push(...userMessageImages(item, options.localFiles, options.scope))
    for (const item of turn.items) {
      if (isVisibleUserMessage(item)) continue
      if (item.type === 'userMessage') {
        images.push(...userMessageImages(item, options.localFiles, options.scope))
        continue
      }
      if (item.type === 'agentMessage') {
        images.push(...replyMessageImages(item.text ?? '', { scope: options.scope ?? null, remoteWorkspace: !options.localFiles }))
        continue
      }
      if (item.type === 'imageGeneration') {
        const image = generatedImage(item, options.localFiles, turn.threadId, options.scope)
        if (image) images.push(image)
        continue
      }
      images.push(...toolOutputImages(item, turn.threadId, options.scope))
    }
  }
  return images
}

export function toolOutputImages(
  item: ConversationItem,
  threadId?: string,
  scope?: ImageReadScope
): GalleryImage[] {
  const effectiveThreadId = threadId ?? scope?.threadId ?? useThreadStore.getState().activeThreadId ?? undefined
  return (item.contentItems ?? []).flatMap<GalleryImage>((content, index) => {
    if (content.type !== 'image') return []
    const data = content.dataBase64?.trim()
    if (data) {
      return [{
        key: toolOutputImageKey(item.id, index),
        src: `data:${content.mediaType?.trim() || 'image/png'};base64,${data}`
      }]
    }
    if (content.imageRef && effectiveThreadId) {
      const ref = { ...content.imageRef, threadId: effectiveThreadId }
      const effectiveScope = scope ?? attachmentImageScope(effectiveThreadId)
      return [{
        key: toolOutputImageKey(item.id, index),
        src: getCachedLru(threadImageDataUrls, threadImageCacheKey(ref, effectiveScope)),
        threadImageRef: ref,
        scope: effectiveScope
      }]
    }
    return []
  })
}

export function generatedImage(
  item: ConversationItem,
  localFiles: boolean,
  threadId?: string,
  scope?: ImageReadScope
): GalleryImage | null {
  const status = item.imageGenerationStatus ?? (item.status === 'completed' ? 'completed' : 'inProgress')
  if (status !== 'completed') return null
  const data = item.result?.trim()
  if (data) {
    return {
      key: toolOutputImageKey(item.id, 0),
      src: `data:${item.mediaType?.trim() || 'image/png'};base64,${data}`,
      revealPath: generatedImageLocalPath(item, localFiles)
    }
  }
  const effectiveThreadId = threadId ?? scope?.threadId ?? useThreadStore.getState().activeThreadId ?? undefined
  if (item.imageRef && effectiveThreadId) {
    const ref = { ...item.imageRef, threadId: effectiveThreadId }
    const effectiveScope = scope ?? attachmentImageScope(effectiveThreadId)
    return {
      key: toolOutputImageKey(item.id, 0),
      src: getCachedLru(threadImageDataUrls, threadImageCacheKey(ref, effectiveScope)),
      threadImageRef: ref,
      scope: effectiveScope,
      revealPath: generatedImageLocalPath(item, localFiles)
    }
  }
  return null
}

function generatedImageLocalPath(item: ConversationItem, localFiles: boolean): string | undefined {
  const path = item.savedPath?.trim()
  return localFiles && path && !item.savedHostId ? path : undefined
}

function userMessageImages(item: ConversationItem, localFiles: boolean, scope?: ImageReadScope): GalleryImage[] {
  const projected = item.nativeInputParts ? projectInputParts(item.nativeInputParts) : null
  const dataUrls = projected?.imageDataUrls ?? item.imageDataUrls ?? []
  const refs = projected?.images ?? item.images ?? []
  const localRefs = localFiles || scope?.source ? refs : []
  const keys = userImageKeys(item.id, [...dataUrls, ...localRefs.map((ref) => ref.path)])
  return [
    ...dataUrls.map((url, index) => ({ key: keys[index], src: url })),
    ...localRefs.map((ref, index) => ({
      key: keys[dataUrls.length + index],
      src: cachedLocalImageDataUrl(ref.path, scope ?? attachmentImageScope()),
      localPath: ref.path,
      title: ref.fileName,
      revealPath: localFiles ? ref.path : undefined,
      scope: scope ?? attachmentImageScope()
    }))
  ]
}

export function galleryForImage(
  image: GalleryImage,
  local: GalleryImage[],
  getConversationImages: (() => GalleryImage[]) | null
): { images: GalleryImage[]; index: number } {
  const conversation = getConversationImages?.() ?? []
  const conversationIndex = conversation.findIndex((entry) => entry.key === image.key)
  if (conversationIndex >= 0) {
    const images = [...conversation]
    images[conversationIndex] = { ...conversation[conversationIndex], ...image }
    return { images, index: conversationIndex }
  }
  const localIndex = local.findIndex((entry) => entry.key === image.key)
  return localIndex >= 0 ? { images: local, index: localIndex } : { images: [image], index: 0 }
}
