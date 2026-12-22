import { ArrowUp } from 'lucide-react'
import { useState, type JSX } from 'react'
import { useT } from '../../../contexts/LocaleContext'
import styles from './AskBar.module.css'

export function AskBar({ onAsk }: { onAsk(text: string): void }): JSX.Element {
  const t = useT()
  const [text, setText] = useState('')
  const prompt = text.trim()
  return (
    <div className={styles.dock}>
      <form
        className={styles.bar}
        onSubmit={(event) => {
          event.preventDefault()
          if (prompt) onAsk(prompt)
        }}
      >
        <input
          className={styles.input}
          value={text}
          placeholder={t('memory.journal.ask')}
          aria-label={t('memory.journal.ask')}
          onChange={(event) => setText(event.target.value)}
        />
        <button type="submit" className={styles.send} disabled={!prompt} aria-label={t('memory.journal.askSend')}>
          <ArrowUp size={16} aria-hidden />
        </button>
      </form>
    </div>
  )
}
