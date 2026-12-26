import { act, fireEvent, render, screen, waitFor, within } from '@testing-library/react'
import { afterEach, expect, it, vi } from 'vitest'
import { ViewedImagesRow } from '../components/conversation/ViewedImagesRow'
import { UserMessageBlock } from '../components/conversation/UserMessageBlock'
import {
  ImageReadScopeContext, loadScopedImageDataUrl, resolveGalleryImageSrc, toolOutputImages, type GalleryImage
} from '../components/conversation/imagePreview/galleryImages'
import { SourceIcon } from '../components/conversation/summary/SummarySources'
import { desktopSummaryServices } from '../components/conversation/summary/summaryServices'
import { LocaleProvider } from '../contexts/LocaleContext'
import { installDesktopApiMock } from './desktopApiMock'

const scope = { source: { connectionKey: 'owner', connectionId: 'first' }, workspacePath: '/project' }
const original = 'data:image/png;base64,QUJD'
const thumbnail = `data:image/webp;base64,${btoa('245x160')}`

function mockResize() {
  const close = vi.fn()
  const decode = vi.fn(async () => ({ width: 920, height: 600, close }))
  vi.stubGlobal('createImageBitmap', decode)
  vi.stubGlobal('OffscreenCanvas', class {
    constructor(readonly width: number, readonly height: number) {}
    getContext() { return { drawImage() {} } }
    async convertToBlob() { return new Blob([`${this.width}x${this.height}`], { type: 'image/webp' }) }
  })
  return { close, decode }
}

function mockViewport() {
  const observers = new Set<IntersectionObserverCallback>()
  vi.stubGlobal('IntersectionObserver', class {
    constructor(private callback: IntersectionObserverCallback) {}
    observe() { observers.add(this.callback) }
    disconnect() { observers.delete(this.callback) }
  })
  return (isIntersecting: boolean) => act(() => {
    for (const notify of observers) notify([{ isIntersecting } as IntersectionObserverEntry], {} as IntersectionObserver)
  })
}

function strip(images: GalleryImage[]) {
  return <LocaleProvider loadSettings={false}><ViewedImagesRow images={images} live /></LocaleProvider>
}

afterEach(() => { vi.unstubAllGlobals() })

it('defers reads offscreen and while folded, then opens the loaded original through its owning connection', async () => {
  const visible = mockViewport()
  const { close, decode } = mockResize()
  const original = 'ABC'.repeat(20_000)
  const dataBase64 = btoa(original)
  const sendConnectionRequest = vi.fn().mockResolvedValue({ dataBase64 })
  const saveFileAs = vi.fn().mockResolvedValue(undefined)
  installDesktopApiMock({ appServer: { sendConnectionRequest }, shell: { saveFileAs } })
  const ref = { turnId: 'turn', itemId: 'tool', index: 0, mediaType: 'image/png' }
  const item = {
    id: 'tool', type: 'toolCall' as const, createdAt: '2026-01-01T00:00:00Z',
    contentItems: [{ type: 'image', imageRef: ref }]
  }
  const images = () => toolOutputImages(item, 'thread', scope)
  const view = render(strip(images()))
  expect(sendConnectionRequest).not.toHaveBeenCalled()
  const disclosure = screen.getByRole('button')
  fireEvent.click(disclosure)
  visible(true)
  expect(sendConnectionRequest).not.toHaveBeenCalled()
  fireEvent.click(disclosure)
  view.rerender(strip(images()))
  const preview = screen.getByAltText('Tool output image 1')
  await waitFor(() => expect(preview).toHaveAttribute('src', thumbnail))
  expect(sendConnectionRequest).toHaveBeenCalledOnce()
  expect(decode).toHaveBeenCalledOnce()
  expect(close).toHaveBeenCalledOnce()
  expect(screen.queryByRole('button', { name: /Preview tool/ })).toBeNull()
  fireEvent.load(preview)
  fireEvent.click(screen.getByRole('button', { name: /Preview tool/ }))
  const full = await within(screen.getByRole('dialog')).findByRole('img')
  expect(full.getAttribute('src')).toBe(`data:image/png;base64,${dataBase64}`)
  expect(sendConnectionRequest).toHaveBeenCalledTimes(2)
  expect(sendConnectionRequest).toHaveBeenLastCalledWith('owner', 'thread/image/read',
    { threadId: 'thread', turnId: 'turn', itemId: 'tool', index: 0 }, undefined, { connectionId: 'first' })

  sendConnectionRequest.mockRejectedValue(new Error('disconnected'))
  fireEvent.click(screen.getByRole('button', { name: 'Download image' }))
  fireEvent.contextMenu(full)
  fireEvent.click(screen.getByRole('menuitem', { name: 'Download a copy' }))
  await waitFor(() => expect(saveFileAs).toHaveBeenCalledTimes(2))
  for (const [file] of saveFileAs.mock.calls) expect(new TextDecoder().decode(file.data)).toBe(original)

  view.unmount()
  render(strip(images()))
  visible(true)
  await waitFor(() => expect(screen.getByAltText('Tool output image 1')).toHaveAttribute('src', thumbnail))
  expect(sendConnectionRequest).toHaveBeenCalledTimes(2)
})

it('defers later live arrivals offscreen and pauses following while the menu is open', async () => {
  const visible = mockViewport()
  const sendConnectionRequest = vi.fn().mockResolvedValue({ dataBase64: 'QUJD' })
  installDesktopApiMock({ appServer: { sendConnectionRequest } })
  const image = (index: number): GalleryImage => ({
    key: String(index), scope,
    threadImageRef: { threadId: 'live', turnId: 'turn', itemId: 'item', index, mediaType: 'image/png' }
  })
  const view = render(strip([image(0)]))
  visible(true)
  const first = screen.getByAltText('Tool output image 1')
  await waitFor(() => expect(first).toHaveAttribute('src', original))
  const row = first.closest('button')!.parentElement!
  const scrollTo = vi.fn()
  row.scrollTo = scrollTo
  Object.defineProperty(row, 'scrollWidth', { get: () => row.querySelectorAll('button:not([hidden])').length * 100 })
  fireEvent.load(first)
  expect(scrollTo).toHaveBeenCalledOnce()
  row.scrollLeft = row.scrollWidth
  visible(false)
  view.rerender(strip([image(0), image(1)]))
  expect(sendConnectionRequest).toHaveBeenCalledOnce()
  visible(true)
  const second = screen.getByAltText('Tool output image 2')
  await waitFor(() => expect(second).toHaveAttribute('src', original))
  fireEvent.contextMenu(first)
  fireEvent.load(second)
  expect(scrollTo).toHaveBeenCalledOnce()
})

it('keeps failed images out of the strip gallery and preserves GIF playback and original navigation', async () => {
  const { decode } = mockResize()
  installDesktopApiMock({})
  const gif = 'data:image/gif;base64,R0lGODlh'
  render(strip([{ key: 'a', src: original }, { key: 'b', src: 'data:image/gif;base64,AA==' }, { key: 'c', src: gif }]))
  const first = screen.getByAltText('Tool output image 1')
  const last = screen.getByAltText('Tool output image 3')
  await waitFor(() => expect(last).toHaveAttribute('src', gif))
  expect(decode).toHaveBeenCalledOnce()
  fireEvent.load(first)
  fireEvent.error(screen.getByAltText('Tool output image 2'))
  fireEvent.load(last)
  fireEvent.contextMenu(screen.getByRole('button', { name: 'Preview tool output image 1' }))
  fireEvent.click(screen.getByRole('menuitem', { name: 'Open image' }))
  const gallery = within(screen.getByRole('dialog'))
  expect(gallery.getByRole('img')).toHaveAttribute('src', original)
  fireEvent.click(gallery.getByRole('button', { name: 'Next image' }))
  expect(gallery.getByRole('img')).toHaveAttribute('src', gif)
})

it('copies and saves the original bytes of a sent attachment, never the compact preview', async () => {
  mockResize()
  const visible = mockViewport()
  const write = vi.fn().mockResolvedValue(undefined)
  vi.stubGlobal('navigator', { clipboard: { write } })
  vi.stubGlobal('ClipboardItem', class {
    constructor(readonly data: Record<string, Blob>) {}
  })
  const readImageAsDataUrl = vi.fn().mockResolvedValue({ dataUrl: original })
  const saveFileAs = vi.fn().mockResolvedValue(undefined)
  installDesktopApiMock({ workspace: { readImageAsDataUrl }, shell: { saveFileAs } })
  const path = '/project/attachment.png'
  render(<LocaleProvider loadSettings={false}>
    <ImageReadScopeContext.Provider value={scope}>
      <UserMessageBlock messageId="message" text="" images={[{ path }]} />
    </ImageReadScopeContext.Provider>
  </LocaleProvider>)
  expect(readImageAsDataUrl).not.toHaveBeenCalled()
  visible(true)
  const button = await screen.findByRole('button', { name: 'View attached image 1' })
  expect(button.querySelector('img')).toHaveAttribute('src', thumbnail)
  fireEvent.contextMenu(button)
  fireEvent.click(screen.getByRole('menuitem', { name: 'Copy image' }))
  await waitFor(() => expect(write).toHaveBeenCalledOnce())
  const blob = write.mock.calls[0][0][0].data['image/png']
  expect(new Uint8Array(await blob.arrayBuffer())).toEqual(new Uint8Array([65, 66, 67]))
  fireEvent.contextMenu(button)
  fireEvent.click(screen.getByRole('menuitem', { name: 'Download a copy' }))
  await waitFor(() => expect(saveFileAs).toHaveBeenCalledWith(expect.objectContaining({ data: new Uint8Array([65, 66, 67]) })))
  expect(readImageAsDataUrl).toHaveBeenCalledExactlyOnceWith({ path, ...scope })
})

it('shares pending reads only within a connection lifetime and releases failures and old originals', async () => {
  vi.useFakeTimers()
  const path = '/project/repeated.png'
  const readImageAsDataUrl = vi.fn().mockRejectedValueOnce(new Error('offline'))
    .mockResolvedValueOnce({ dataUrl: original }).mockResolvedValueOnce({ dataUrl: thumbnail })
  installDesktopApiMock({ workspace: { readImageAsDataUrl } })
  const read = () => resolveGalleryImageSrc({ key: 'repeat', localPath: path, scope })
  const other = { ...scope, source: { ...scope.source, connectionId: 'second' } }
  const results = await Promise.allSettled([read(), read(), loadScopedImageDataUrl(path, other)])
  expect(results.map(r => r.status)).toEqual(['rejected', 'rejected', 'fulfilled'])
  expect(readImageAsDataUrl).toHaveBeenCalledTimes(2)
  expect(await read()).toBe(thumbnail)
  vi.advanceTimersByTime(6000)
  readImageAsDataUrl.mockResolvedValueOnce({ dataUrl: original })
  expect(await read()).toBe(original)
})

it('reads only a visible source icon and falls back when the image fails', async () => {
  const visible = mockViewport()
  mockResize()
  installDesktopApiMock({})
  const readImageAttachment = vi.fn().mockResolvedValue(original)
  const services = { ...desktopSummaryServices, workspaces: { ...desktopSummaryServices.workspaces, readImageAttachment } }
  const source = { id: 'icon', kind: 'file' as const, target: '/project/icon.png', title: 'icon', image: true }
  const view = render(<SourceIcon services={services} source={source} threadId="summary" />)
  expect(readImageAttachment).not.toHaveBeenCalled()
  visible(true)
  await waitFor(() => expect(view.container.querySelector('img')).toHaveAttribute('src', `data:image/webp;base64,${btoa('49x32')}`))
  fireEvent.error(view.container.querySelector('img')!)
  expect(view.container.querySelector('img')).toBeNull()
  expect(readImageAttachment).toHaveBeenCalledExactlyOnceWith(source.target)
})
