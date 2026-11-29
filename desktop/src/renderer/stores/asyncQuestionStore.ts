import { create } from 'zustand'

export interface AsyncQuestionDraft {
  selectedOption: string | null
  text: string
}

/** Local UI state for async questions, keyed by thread and turn-scoped question id. */
interface AsyncQuestionState {
  drafts: Record<string, AsyncQuestionDraft>
  skipped: Record<string, true>
  submitted: Record<string, true>
  submitting: Record<string, true>
  setDraft: (questionKey: string, draft: AsyncQuestionDraft) => void
  skip: (questionKey: string) => void
  reopen: (questionKeys: string[]) => void
  setSubmitting: (questionKeys: string[], submitting: boolean) => void
  markSubmitted: (questionKeys: string[]) => void
  unmarkSubmitted: (questionKeys: string[]) => void
}

export const useAsyncQuestionStore = create<AsyncQuestionState>((set) => ({
  drafts: {},
  skipped: {},
  submitted: {},
  submitting: {},
  setDraft: (questionKey, draft) => set((state) => ({ drafts: { ...state.drafts, [questionKey]: draft } })),
  skip: (questionKey) => set((state) => ({
    skipped: { ...state.skipped, [questionKey]: true },
    drafts: omit(state.drafts, [questionKey])
  })),
  reopen: (questionKeys) => set((state) => ({ skipped: omit(state.skipped, questionKeys) })),
  setSubmitting: (questionKeys, submitting) => set((state) => ({
    submitting: submitting
      ? { ...state.submitting, ...Object.fromEntries(questionKeys.map((key) => [key, true as const])) }
      : omit(state.submitting, questionKeys)
  })),
  markSubmitted: (questionKeys) => set((state) => ({
    submitted: { ...state.submitted, ...Object.fromEntries(questionKeys.map((key) => [key, true as const])) },
    drafts: omit(state.drafts, questionKeys)
  })),
  unmarkSubmitted: (questionKeys) => set((state) => ({
    submitted: omit(state.submitted, questionKeys)
  }))
}))

function omit<T>(record: Record<string, T>, keys: string[]): Record<string, T> {
  if (!keys.some((key) => key in record)) return record
  const next = { ...record }
  for (const key of keys) delete next[key]
  return next
}
