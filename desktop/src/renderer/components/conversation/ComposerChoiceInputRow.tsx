import {
  forwardRef,
  useEffect,
  useId,
  useImperativeHandle,
  useRef,
  type KeyboardEvent as ReactKeyboardEvent
} from 'react'
import { RichInputArea, type RichInputAreaHandle } from './RichInputArea'
import { VoiceInputControl } from './VoiceInputControl'
import { useInlineVoice } from './useInlineVoice'
import { useVoiceStore } from '../../voice/voiceStore'
import {
  ComposerChoiceArrowHints,
  composerChoiceNumberStyle
} from './ComposerChoiceRow'
import css from './ComposerChoiceInputRow.module.css'

interface ComposerChoiceInputProps {
  placeholder: string
  /** Controlled editor text. Omit to leave the editor uncontrolled. */
  value?: string
  disabled?: boolean
  voiceScope: string
  onChange?: (text: string) => void
  onSubmit: () => void
  onFocusChange?: (focused: boolean) => void
  onVoiceActivate?: () => void
}

const ANSWER_VOICE_PREFIX = 'answer'

export function useAnswerVoiceScope(): string {
  const id = useId()
  return `${ANSWER_VOICE_PREFIX}-${id}`
}

function matchesVoiceScope(threadId: string | undefined, scope: string): boolean {
  return Boolean(threadId && (threadId === scope || threadId.startsWith(`${scope}-`)))
}

function isAnswerVoiceProcessing(state: ReturnType<typeof useVoiceStore.getState>, scope: string): boolean {
  if (matchesVoiceScope(state.finalizing?.threadId, scope)) return true
  return state.snapshot.sessions.some((session) => (
    matchesVoiceScope(session.threadId, scope)
    && (session.phase === 'queued' || session.phase === 'transcribing')
  ))
}

/** Ends an answer dictation for this composer and submits its text, or blocks submission while transcription is processing. */
export function finishAnswerDictation(scope: string): boolean {
  const voice = useVoiceStore.getState()
  if (isAnswerVoiceProcessing(voice, scope)) return true
  if (!matchesVoiceScope(voice.recording?.threadId, scope)) return false
  void voice.stopRecording('send')
  return true
}

export function useAnswerDictating(scope: string): boolean {
  return useVoiceStore((state) => matchesVoiceScope(state.recording?.threadId, scope))
}

export function useAnswerDictationProcessing(scope: string): boolean {
  return useVoiceStore((state) => isAnswerVoiceProcessing(state, scope))
}

export const ComposerChoiceInput = forwardRef<RichInputAreaHandle | null, ComposerChoiceInputProps>(function ComposerChoiceInput({
  placeholder,
  value,
  disabled = false,
  voiceScope,
  onChange,
  onSubmit,
  onFocusChange,
  onVoiceActivate
}, ref) {
  const editorRef = useRef<RichInputAreaHandle | null>(null)
  const syncingRef = useRef(false)
  useImperativeHandle<RichInputAreaHandle | null, RichInputAreaHandle | null>(ref, () => editorRef.current, [])

  const voice = useInlineVoice({
    getText: () => editorRef.current?.getText() ?? '',
    setText: (text) => {
      onVoiceActivate?.()
      syncingRef.current = true
      try {
        editorRef.current?.setPlainText(text)
      } finally {
        syncingRef.current = false
      }
      onChange?.(text)
    },
    onSubmit
  }, voiceScope)

  useEffect(() => {
    const editor = editorRef.current
    if (value !== undefined && editor && editor.getText() !== value) {
      syncingRef.current = true
      try {
        editor.setPlainText(value)
      } finally {
        syncingRef.current = false
      }
    }
  }, [value])

  return (
    <div className={css.input}>
      <RichInputArea
        ref={editorRef}
        chrome="inline"
        disabled={disabled}
        placeholder={placeholder}
        onSubmit={() => {
          if (voice.recording) void useVoiceStore.getState().stopRecording('send')
          else if (!voice.busy) onSubmit()
        }}
        onAtQuery={() => {}}
        onSlashQuery={() => {}}
        onContentChange={() => {
          if (!syncingRef.current) onChange?.(editorRef.current?.getText() ?? '')
        }}
        onFocusChange={onFocusChange}
      />
      {!disabled && (
        <span
          className={css.voice}
          onClick={(event) => {
            event.stopPropagation()
            onVoiceActivate?.()
          }}
          onPointerDown={() => onVoiceActivate?.()}
          onKeyDown={(event) => {
            if (event.key === 'Enter') event.stopPropagation()
          }}
        >
          <VoiceInputControl threadId={voice.origin} enableShortcut={false} compact />
        </span>
      )}
    </div>
  )
})

interface ComposerChoiceInputRowProps extends Omit<ComposerChoiceInputProps, 'onVoiceActivate'> {
  index: number
  selected: boolean
  canMoveUp: boolean
  onSelect: () => void
}

export const ComposerChoiceInputRow = forwardRef<RichInputAreaHandle | null, ComposerChoiceInputRowProps>(function ComposerChoiceInputRow({
  index,
  selected,
  canMoveUp,
  onSelect,
  onFocusChange,
  disabled = false,
  ...inputProps
}, ref) {
  const inputRef = useRef<RichInputAreaHandle | null>(null)
  useImperativeHandle<RichInputAreaHandle | null, RichInputAreaHandle | null>(ref, () => inputRef.current, [])

  return (
    <div
      role="button"
      tabIndex={selected || disabled ? -1 : 0}
      aria-pressed={selected}
      aria-label={`${index + 1}. ${inputProps.placeholder}`}
      data-selected={selected ? 'true' : undefined}
      data-disabled={disabled ? 'true' : undefined}
      onClick={(event) => {
        if (disabled) return
        if (!selected) onSelect()
        if (!(event.target instanceof Element && event.target.closest('[contenteditable="true"]'))) inputRef.current?.focus()
      }}
      onKeyDown={(event: ReactKeyboardEvent<HTMLDivElement>) => {
        if (!disabled && !selected && event.target === event.currentTarget && (event.key === 'Enter' || event.key === ' ')) {
          event.preventDefault()
          onSelect()
        }
      }}
      className={css.row}
    >
      <span style={composerChoiceNumberStyle('decision')}>{index + 1}.</span>
      <div className={css.field}>
        <ComposerChoiceInput
          ref={inputRef}
          disabled={disabled}
          onFocusChange={(focus) => {
            if (focus && !selected) onSelect()
            onFocusChange?.(focus)
          }}
          onVoiceActivate={() => {
            if (!disabled && !selected) onSelect()
          }}
          {...inputProps}
        />
      </div>
      {selected && <ComposerChoiceArrowHints canMoveUp={canMoveUp} canMoveDown={false} />}
    </div>
  )
})
