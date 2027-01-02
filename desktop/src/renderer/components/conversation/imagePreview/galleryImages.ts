import { createContext } from 'react'
import type { AppServerConnectionSource } from '../../../../shared/appServerBoundary'
import { useConnectionStore } from '../../../stores/connectionStore'
import { useThreadStore } from '../../../stores/threadStore'
import { getThreadConnection } from '../../../stores/threadConnectionStore'
import type { ConversationItem, ConversationTurn, ThreadImageRef, UserMessageImageRef } from '../../../types/conversation'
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

const imageReads = new Map<string, Promise<string>>()

function readImage(key: string, read: () => Promise<string>): Promise<string> {
  const existing = imageReads.get(key)
  if (existing) return existing
  const request = read()
  imageReads.set(key, request)
  const release = (): void => { imageReads.delete(key) }
  void request.then((src) => {
    if (src.length <= 64 * 1024 && imageReads.size <= 16) setTimeout(release, 5000)
    else release()
  }, release)
  return request
}

function imageReadKey(scope: ImageReadScope, ...coordinates: (string | number)[]): string {
  return JSON.stringify([scope.source?.connectionKey, scope.source?.connectionId, scope.workspacePath, ...coordinates])
}

function threadImageKey(ref: ThreadImageRef & { threadId: string }, scope: ImageReadScope): string {
  return imageReadKey(scope, ref.threadId, ref.turnId, ref.itemId, ref.index)
}

export function galleryImageSourceKey(image: GalleryImage): string {
  if (image.src) return image.src
  const ref = image.threadImageRef
  const scope = image.scope ?? attachmentImageScope(ref?.threadId)
  if (ref) return threadImageKey(ref, scope)
  return image.localPath ? imageReadKey(scope, image.localPath) : image.key
}

export async function loadScopedImageDataUrl(path: string, scope: ImageReadScope): Promise<string> {
  if (!scope.source && scope.workspacePath && !isWorkspaceImagePath(path, scope.workspacePath)) {
    throw new Error('Image belongs to a different workspace.')
  }
  return readImage(imageReadKey(scope, path), async () => {
    const { dataUrl } = await window.api.workspace.readImageAsDataUrl({ path, source: scope.source, workspacePath: scope.workspacePath })
    if (!dataUrl) throw new Error('Image is unavailable.')
    return dataUrl
  })
}

export function loadThreadImageDataUrl(
  ref: ThreadImageRef & { threadId: string },
  scope = attachmentImageScope(ref.threadId)
): Promise<string> {
  return readImage(threadImageKey(ref, scope), async () => {
    const params = {
      threadId: ref.threadId,
      turnId: ref.turnId,
      itemId: ref.itemId,
      index: ref.index
    }
    const response = (scope.source
      ? await window.api.appServer.sendConnectionRequest(
        scope.source.connectionKey,
        'thread/image/read',
        params,
        undefined,
        { connectionId: scope.source.connectionId }
      )
      : await window.api.appServer.sendRequest('thread/image/read', params)) as {
      dataBase64?: string
      mediaType?: string
    }
    const dataBase64 = response?.dataBase64?.trim()
    if (!dataBase64) throw new Error('Image is unavailable.')
    return `data:${response.mediaType?.trim() || ref.mediaType || 'image/png'};base64,${dataBase64}`
  })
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
  return attachmentImages(item.id, projected?.imageDataUrls ?? item.imageDataUrls, projected?.images ?? item.images, localFiles, scope, projected?.imageRefs)
}

export function attachmentImages(
  messageId: string,
  dataUrls: string[] = [],
  refs: UserMessageImageRef[] = [],
  localFiles: boolean,
  scope?: ImageReadScope,
  threadImageRefs: ThreadImageRef[] = []
): GalleryImage[] {
  const localRefs = localFiles || scope?.source ? refs : []
  const effectiveThreadId = scope?.threadId ?? useThreadStore.getState().activeThreadId ?? undefined
  const deferredRefs = effectiveThreadId ? threadImageRefs : []
  const keys = userImageKeys(messageId, [
    ...dataUrls,
    ...deferredRefs.map((ref) => `${ref.turnId}:${ref.itemId}:${ref.index}`),
    ...localRefs.map((ref) => ref.path)
  ])
  return [
    ...dataUrls.map((url, index) => ({ key: keys[index], src: url })),
    ...deferredRefs.map((ref, index) => ({
      key: keys[dataUrls.length + index],
      threadImageRef: { ...ref, threadId: effectiveThreadId! },
      scope: scope ?? attachmentImageScope(effectiveThreadId)
    })),
    ...localRefs.map((ref, index) => ({
      key: keys[dataUrls.length + deferredRefs.length + index],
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
