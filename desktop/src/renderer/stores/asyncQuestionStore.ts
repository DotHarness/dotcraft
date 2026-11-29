import { create } from 'zustand'

/** Local UI state for async questions. Submitted replies live in the turn. */
interface AsyncQuestionState {
  drafts: Record<string, string>
  skipped: Record<string, true>
  submitted: Record<string, true>
  submitting: Record<string, true>
  setDraft: (questionId: string, draft: string) => void
  skip: (questionId: string) => void
  reopen: (questionIds: string[]) => void
  setSubmitting: (questionIds: string[], submitting: boolean) => void
  markSubmitted: (questionIds: string[]) => void
}

export const useAsyncQuestionStore = create<AsyncQuestionState>((set) => ({
  drafts: {},
  skipped: {},
  submitted: {},
  submitting: {},
  setDraft: (questionId, draft) => set((state) => ({ drafts: { ...state.drafts, [questionId]: draft } })),
  skip: (questionId) => set((state) => ({
    skipped: { ...state.skipped, [questionId]: true },
    drafts: omit(state.drafts, [questionId])
  })),
  reopen: (questionIds) => set((state) => ({ skipped: omit(state.skipped, questionIds) })),
  setSubmitting: (questionIds, submitting) => set((state) => ({
    submitting: submitting
      ? { ...state.submitting, ...Object.fromEntries(questionIds.map((id) => [id, true as const])) }
      : omit(state.submitting, questionIds)
  })),
  markSubmitted: (questionIds) => set((state) => ({
    submitted: { ...state.submitted, ...Object.fromEntries(questionIds.map((id) => [id, true as const])) },
    drafts: omit(state.drafts, questionIds)
  }))
}))

function omit<T>(record: Record<string, T>, keys: string[]): Record<string, T> {
  if (!keys.some((key) => key in record)) return record
  const next = { ...record }
  for (const key of keys) delete next[key]
  return next
}
