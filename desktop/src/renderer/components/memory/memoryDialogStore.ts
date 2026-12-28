import { create } from 'zustand'

export type MemoryDialogRequest = { fileName: string } & (
  | { storeKey: string; projectKey?: string }
  | { path: string; storeId: string | null }
)

interface MemoryDialogState {
  request: MemoryDialogRequest | null
  /** Counts deletions, so open views reload. */
  deletions: number
}

export const useMemoryDialogStore = create<MemoryDialogState>(() => ({ request: null, deletions: 0 }))

export function openMemoryDialog(request: MemoryDialogRequest): void {
  useMemoryDialogStore.setState({ request })
}

export function closeMemoryDialog(): void {
  useMemoryDialogStore.setState({ request: null })
}

export function notifyMemoryDeleted(): void {
  useMemoryDialogStore.setState(({ deletions }) => ({ deletions: deletions + 1 }))
}
