import { create } from 'zustand'
import type { ComposerContextRecord, DiffAnnotationContext, FileAnnotationContext, LineCommentContext } from '../../shared/composerContext'
import { sameFilePath } from '../../shared/workspaceProjectKey'

const EMPTY: LineCommentContext[] = []

interface LineCommentDraftStore {
  byThread: Record<string, LineCommentContext[]>
  getDrafts(threadId: string): LineCommentContext[]
  open(threadId: string, draft: LineCommentContext): void
  update(threadId: string, id: string, comment: string): void
  close(threadId: string, id: string): void
}

export const useLineCommentDraftStore = create<LineCommentDraftStore>((set, get) => ({
  byThread: {},
  getDrafts: (threadId) => get().byThread[threadId] ?? EMPTY,
  open: (threadId, draft) => set((state) => ({
    byThread: { ...state.byThread, [threadId]: [...(state.byThread[threadId] ?? EMPTY), draft] }
  })),
  update: (threadId, id, comment) => set((state) => ({
    byThread: {
      ...state.byThread,
      [threadId]: (state.byThread[threadId] ?? EMPTY).map((draft) => (draft.id === id ? { ...draft, comment } : draft))
    }
  })),
  close: (threadId, id) => set((state) => ({
    byThread: { ...state.byThread, [threadId]: (state.byThread[threadId] ?? EMPTY).filter((draft) => draft.id !== id) }
  }))
}))

export function lineHasComment(
  threadId: string,
  saved: readonly DiffAnnotationContext[],
  path: string,
  side: DiffAnnotationContext['side'],
  endLine: number
): boolean {
  const matches = (entry: LineCommentContext) =>
    entry.kind === 'diffAnnotation' && sameFilePath(entry.path, path) && entry.side === side && entry.endLine === endLine
  return saved.some(matches) || useLineCommentDraftStore.getState().getDrafts(threadId).some(matches)
}

export function findFileComment(
  threadId: string,
  saved: readonly ComposerContextRecord[],
  path: string,
  { target, location: { x, y } }: Pick<FileAnnotationContext, 'target' | 'location'>
): FileAnnotationContext | undefined {
  return [...saved, ...useLineCommentDraftStore.getState().getDrafts(threadId)].find((entry): entry is FileAnnotationContext =>
    entry.kind === 'fileAnnotation' && sameFilePath(entry.path, path) && entry.target === target
      && entry.location.x === x && entry.location.y === y)
}
