import { create } from 'zustand'
import type { FileNavigationHint, ViewerImage } from '../../shared/viewer/types'
import type { FileReveal } from './detailPanelStore'
import type { WatchedChat } from './sideChatStore'

export interface PreviewFile {
  readonly kind: 'file'
  readonly path: string
  readonly hint?: FileNavigationHint
  readonly reveal?: FileReveal
}

export interface PreviewServer {
  readonly kind: 'server'
  readonly url: string
  readonly name: string
}

export interface PreviewImage {
  readonly kind: 'image'
  readonly image: ViewerImage
}

export type PreviewPage = PreviewFile | PreviewServer | PreviewImage

export interface ConductorPreview {
  readonly parentThreadId: string
  readonly chat: WatchedChat
  readonly page: PreviewPage
}

interface ConductorPreviewState {
  preview: ConductorPreview | null
  revision: number
  pictures: Readonly<Record<string, string>>
  chatShare: number
  open(preview: ConductorPreview): void
  close(): void
  setPicture(url: string, picture: string): void
  setChatShare(chatShare: number): void
}

export const useConductorPreviewStore = create<ConductorPreviewState>((set) => ({
  preview: null,
  revision: 0,
  pictures: {},
  chatShare: 1 / 3,
  open: (preview) => set((state) => ({ preview, revision: state.revision + 1 })),
  close: () => set({ preview: null }),
  setPicture: (url, picture) => set((state) => ({ pictures: { ...state.pictures, [url]: picture } })),
  setChatShare: (chatShare) => set({ chatShare })
}))
