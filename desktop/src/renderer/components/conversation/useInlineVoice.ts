import { useEffect, useId, useRef } from 'react'
import { registerComposerVoiceTarget } from '../../voice/composerDraftBridge'
import { isVoiceProcessingForThread, useVoiceStore } from '../../voice/voiceStore'
import { useComposerDraftStore } from '../../stores/composerDraftStore'

interface InlineVoiceTarget {
  getText: () => string
  setText: (text: string) => void
  /** Runs after a dictation that ended with send has written its text. */
  onSubmit?: () => void
}

export function useInlineVoice(target: InlineVoiceTarget, prefix = 'comment') {
  const id = useId()
  const origin = `${prefix}-${id}`
  const current = useRef(target)
  current.current = target
  const recording = useVoiceStore((state) => state.recording?.threadId === origin)
  const processing = useVoiceStore((state) => isVoiceProcessingForThread(state.snapshot, state.finalizing?.threadId, origin))
  useEffect(() => {
    const unregister = registerComposerVoiceTarget(origin, {
      capture: () => {
        const text = current.current.getText()
        return { text, segments: [{ type: 'text', value: text }], images: [], files: [] }
      },
      apply: (draft) => current.current.setText(draft.text),
      submit: async (draft) => {
        current.current.setText(draft.text)
        // Let the owner render the dictated text before its submit reads it.
        await new Promise((resolve) => window.setTimeout(resolve, 0))
        current.current.onSubmit?.()
      },
    })
    return () => {
      unregister()
      void useVoiceStore.getState().discardOrigin(origin)
      useComposerDraftStore.getState().clearDraft(origin)
    }
  }, [origin])
  return { origin, busy: recording || processing, recording }
}
