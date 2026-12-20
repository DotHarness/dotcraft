import { useLayoutEffect, useRef, useState, type JSX, type ReactNode } from 'react'
import { ComposerShell } from './ComposerShell'
import { RichInputArea, type RichInputAreaHandle } from './RichInputArea'
import { useComposerProvider } from './useComposerProvider'
import styles from './SingleRowComposer.module.css'

/** The composer card in one row, for a message typed outside the chat it goes to. */
export function SingleRowComposer({ text, placeholder, disabled = false, action, onChange, onSubmit }: {
  text: string
  placeholder: string
  disabled?: boolean
  action: ReactNode
  onChange: (text: string) => void
  onSubmit: () => void
}): JSX.Element {
  const editor = useRef<RichInputAreaHandle>(null)
  const [focused, setFocused] = useState(false)
  const provider = useComposerProvider()
  useLayoutEffect(() => {
    if (editor.current?.getText() !== text) editor.current?.setPlainText(text)
  }, [text])
  return (
    <div className={styles.composer}>
      <ComposerShell
        dragOver={false}
        dropLabel=""
        focused={focused}
        desktopPluginSurfaceContext={{ workspacePath: '', threadId: null, mode: 'agent', busy: disabled, awaitingApproval: false, variant: 'default', minimalChrome: true, provider }}
        onDragOver={(event) => event.preventDefault()}
        onDragLeave={() => {}}
        onDrop={(event) => event.preventDefault()}
        editor={(
          <div className={styles.row}>
            <RichInputArea
              ref={editor}
              chrome="inline"
              placeholder={placeholder}
              disabled={disabled}
              onContentChange={() => {
                const value = editor.current?.getText() ?? ''
                if (value !== text) onChange(value)
              }}
              onSubmit={() => {
                if (!disabled && editor.current?.getText().trim()) onSubmit()
              }}
              onFocusChange={setFocused}
            />
            <div className={styles.actions}>{action}</div>
          </div>
        )}
        footerLeading={null}
        footerAction={null}
      />
    </div>
  )
}
