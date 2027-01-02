import { describe, expect, it, vi } from 'vitest'
import type { ConversationTurn } from '../types/conversation'
import { collectConversationImages, galleryForImage, loadScopedImageDataUrl, resolveGalleryImageSrc, userImageKeys } from '../components/conversation/imagePreview/galleryImages'
import {
  movedBeyondClickSlop,
  pinchImageZoom,
  stepGalleryIndex,
  wheelImageZoom
} from '../components/conversation/imagePreview/imageZoom'

describe('image zoom math', () => {
  it('zooms by wheel and pinch within 10–400%, gates backdrop clicks at 5px and stops gallery steps at both ends', () => {
    expect(wheelImageZoom(100, -100)).toBe(272)
    expect(wheelImageZoom(100, 100)).toBe(37)
    expect(wheelImageZoom(390, -100)).toBe(400)
    expect(wheelImageZoom(12, 500)).toBe(10)
    expect(pinchImageZoom(100, 80, 150)).toBe(120)
    expect(pinchImageZoom(100, 300, 1000)).toBe(400)
    expect(movedBeyondClickSlop({ x: 0, y: 0 }, { x: 3, y: 4 })).toBe(false)
    expect(movedBeyondClickSlop({ x: 0, y: 0 }, { x: 4, y: 4 })).toBe(true)
    expect(stepGalleryIndex(0, -1, 3)).toBeNull()
    expect(stepGalleryIndex(1, 1, 3)).toBe(2)
    expect(stepGalleryIndex(2, 1, 3)).toBeNull()
  })
})

describe('conversation image gallery', () => {
  const turns: ConversationTurn[] = [{
    id: 'turn-1',
    threadId: 'thread-1',
    status: 'completed',
    startedAt: '2026-10-01T00:00:00.000Z',
    items: [
      {
        id: 'gen-1',
        type: 'imageGeneration',
        status: 'completed',
        imageGenerationStatus: 'completed',
        result: 'R0VO',
        mediaType: 'image/png',
        savedPath: 'C:/images/gen-1.png',
        createdAt: '2026-10-01T00:00:02.000Z'
      },
      {
        id: 'user-1',
        type: 'userMessage',
        status: 'completed',
        text: 'look',
        imageDataUrls: ['data:image/png;base64,VVNFUg=='],
        createdAt: '2026-10-01T00:00:01.000Z'
      },
      {
        id: 'remote-gen',
        type: 'imageGeneration',
        status: 'completed',
        imageGenerationStatus: 'completed',
        result: 'UkVN',
        savedPath: '/home/me/remote.png',
        savedHostId: 'ssh-host',
        createdAt: '2026-10-01T00:00:03.000Z'
      }
    ]
  }]

  it('orders user attachments before the turn output and reveals only local saved images', () => {
    const images = collectConversationImages(turns, { localFiles: true })
    expect(images.map((image) => image.key)).toEqual([
      'user-1-attachment-0-data:image/png;base64,VVNFUg==',
      'gen-1-image-0',
      'remote-gen-image-0'
    ])
    expect(images[1].revealPath).toBe('C:/images/gen-1.png')
    expect(images[2].revealPath).toBeUndefined()
    expect(collectConversationImages(turns, { localFiles: false })[1].revealPath).toBeUndefined()
  })

  it('keeps repeated attachments at their own gallery positions', () => {
    const url = 'data:image/png;base64,QQ=='
    const repeated: ConversationTurn[] = [{
      ...turns[0],
      items: [{ id: 'user-2', type: 'userMessage', text: 'again', imageDataUrls: [url, url], createdAt: '2026-10-01T00:00:00.000Z' }]
    }]
    const conversation = collectConversationImages(repeated, { localFiles: true })
    const [, second] = userImageKeys('user-2', [url, url])
    expect(galleryForImage({ key: second, src: url }, [], () => conversation).index).toBe(1)
  })

  it('reads remote image references through their captured host and isolates equal paths between connections', async () => {
    const readImageAsDataUrl = vi.fn()
      .mockResolvedValueOnce({ dataUrl: 'data:image/png;base64,QQ==' })
      .mockResolvedValueOnce({ dataUrl: 'data:image/png;base64,Qg==' })
    vi.stubGlobal('window', { api: { workspace: { readImageAsDataUrl } } })
    try {
      const path = '/project/.craft/attachments/images/scoped.png'
      const first = { source: { connectionKey: 'host-a', connectionId: 'a' }, workspacePath: '/project' }
      const second = { source: { connectionKey: 'host-b', connectionId: 'b' }, workspacePath: '/project' }
      const history: ConversationTurn[] = [{ ...turns[0], items: [{ id: 'remote-user', type: 'userMessage',
        nativeInputParts: [{ type: 'localImage', path, fileName: 'scoped.png' }], createdAt: turns[0].startedAt }] }]
      const gallery = collectConversationImages(history, { localFiles: false, scope: first })
      expect(gallery).toHaveLength(1)
      expect(gallery[0].revealPath).toBeUndefined()
      expect(await resolveGalleryImageSrc(gallery[0])).toBe('data:image/png;base64,QQ==')
      expect(await loadScopedImageDataUrl(path, {
        ...second, threadId: 'worker', projectId: 'project', effectiveWorkspacePath: '/checkout', remoteWorkspace: true
      })).toBe('data:image/png;base64,Qg==')
      expect(await loadScopedImageDataUrl(path, first)).toBe('data:image/png;base64,QQ==')
      expect(readImageAsDataUrl.mock.calls).toEqual([[{ path, ...first }], [{ path, ...second }]])
    } finally { vi.unstubAllGlobals() }
  })

  it('loads deferred thread image references on demand through thread/image/read and caches them', async () => {
    const sendConnectionRequest = vi.fn().mockResolvedValue({ dataBase64: 'REVGRVI=', mediaType: 'image/webp' })
    vi.stubGlobal('window', { api: { appServer: { sendConnectionRequest } } })
    try {
      const scope = { threadId: 'thread-d', source: { connectionKey: 'ws-a', connectionId: 'conn-1' }, workspacePath: '/ws' }
      const deferredTurns: ConversationTurn[] = [{
        id: 'turn-d',
        threadId: 'thread-d',
        status: 'completed',
        startedAt: '2026-10-01T00:00:00.000Z',
        items: [
          {
            id: 'user-d',
            type: 'userMessage',
            status: 'completed',
            text: 'see screenshot',
            nativeInputParts: [
              { type: 'text', text: 'see screenshot' },
              { type: 'image', imageRef: { turnId: 'turn-d', itemId: 'user-d', index: 1, mediaType: 'image/webp' } }
            ],
            createdAt: '2026-10-01T00:00:00.500Z'
          },
          {
            id: 'gen-d',
            type: 'imageGeneration',
            status: 'completed',
            imageGenerationStatus: 'completed',
            imageRef: { turnId: 'turn-d', itemId: 'gen-d', index: 0, mediaType: 'image/webp' },
            createdAt: '2026-10-01T00:00:01.000Z'
          },
          {
            id: 'tool-d',
            type: 'toolResult',
            status: 'completed',
            contentItems: [{
              type: 'image',
              mediaType: 'image/webp',
              imageRef: { turnId: 'turn-d', itemId: 'tool-d', index: 0, mediaType: 'image/webp' }
            }],
            createdAt: '2026-10-01T00:00:02.000Z'
          }
        ]
      }]
      const gallery = collectConversationImages(deferredTurns, { localFiles: true, scope })
      expect(gallery).toHaveLength(3)
      expect(gallery[0].src).toBeUndefined()
      expect(gallery[1].src).toBeUndefined()
      expect(await resolveGalleryImageSrc(gallery[0])).toBe('data:image/webp;base64,REVGRVI=')
      expect(await resolveGalleryImageSrc(gallery[1])).toBe('data:image/webp;base64,REVGRVI=')
      expect(await resolveGalleryImageSrc(gallery[1])).toBe('data:image/webp;base64,REVGRVI=')
      expect(sendConnectionRequest).toHaveBeenCalledTimes(2)
      expect(sendConnectionRequest).toHaveBeenNthCalledWith(
        1,
        'ws-a',
        'thread/image/read',
        { threadId: 'thread-d', turnId: 'turn-d', itemId: 'user-d', index: 1 },
        undefined,
        { connectionId: 'conn-1' }
      )
      expect(sendConnectionRequest).toHaveBeenNthCalledWith(
        2,
        'ws-a',
        'thread/image/read',
        { threadId: 'thread-d', turnId: 'turn-d', itemId: 'gen-d', index: 0 },
        undefined,
        { connectionId: 'conn-1' }
      )
    } finally { vi.unstubAllGlobals() }
  })

  it('opens the clicked image inside the conversation gallery, else its local group', () => {
    const conversation = collectConversationImages(turns, { localFiles: true })
    expect(galleryForImage({ key: 'gen-1-image-0' }, [], () => conversation).index).toBe(1)
    const stray = { key: 'stray', src: 'data:image/png;base64,AA==' }
    expect(galleryForImage(stray, [conversation[0], stray], () => conversation)).toEqual({
      images: [conversation[0], stray],
      index: 1
    })
  })

  it('pages through images shown in assistant replies, local ones only from this workspace', () => {
    const scope = { workspacePath: '/workspace/project' }
    const reply: ConversationTurn[] = [{
      id: 'turn-r',
      threadId: 'thread-1',
      status: 'completed',
      startedAt: '2026-10-01T00:00:00.000Z',
      items: [{
        id: 'reply-1',
        type: 'agentMessage',
        status: 'completed',
        text: '![Chart](docs/chart.png)\n\n`![Not an image](x.png)`\n\n![Web](https://example.com/a.png)\n\n![Outside](../other/b.png)'
      }]
    } as ConversationTurn]
    expect(collectConversationImages(reply, { localFiles: true, scope })).toEqual([
      expect.objectContaining({
        key: 'reply-image:/workspace/project/docs/chart.png',
        src: 'dotcraft-viewer://workspace/workspace/project/docs/chart.png?workspaceImage=%2Fworkspace%2Fproject',
        revealPath: '/workspace/project/docs/chart.png',
        title: 'Chart'
      }),
      expect.objectContaining({ key: 'reply-image:https://example.com/a.png', src: 'https://example.com/a.png', address: 'https://example.com/a.png' })
    ])
    expect(collectConversationImages(reply, { localFiles: false, scope }).map((image) => image.key)).toEqual(['reply-image:https://example.com/a.png'])
  })
})
