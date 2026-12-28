import { useState, type JSX } from 'react'
import { useT } from '../../../contexts/LocaleContext'
import { showToast } from '../../../stores/toastStore'
import { startChatInProject, startChatWithMessage } from '../../../utils/startChatWithMessage'
import { useVoiceStore } from '../../../voice/voiceStore'
import { ComposerSubmitButton } from '../../conversation/ComposerSubmitButton'
import { SingleRowComposer } from '../../conversation/SingleRowComposer'
import { useInlineVoice } from '../../conversation/useInlineVoice'
import { VoiceInputControl } from '../../conversation/VoiceInputControl'
import { errorMessage } from '../data/client'
import type { MemoryProject } from '../data/memoryProjects'
import styles from './AskBar.module.css'

export function AskBar({ project, workspacePath }: { project?: MemoryProject; workspacePath: string }): JSX.Element {
  const t = useT()
  const [text, setText] = useState('')
  const [sending, setSending] = useState(false)
  const voice = useInlineVoice({ getText: () => text, setText, onSubmit: () => void send() }, 'memory-journal')

  function submit(): void {
    if (voice.recording) void useVoiceStore.getState().stopRecording('send')
    else if (!voice.busy) void send()
  }

  async function send(): Promise<void> {
    const message = text.trim()
    if (!message || sending) return
    setSending(true)
    try {
      const request = t('memory.journal.askRequest', { text: message })
      if (project && !project.foreground) await startChatInProject(project.summary, project.scope, request, message)
      else await startChatWithMessage(workspacePath, request, message)
    } catch (error) {
      showToast({ type: 'error', message: t('memory.journal.askFailed'), description: errorMessage(error) })
    } finally {
      setSending(false)
    }
  }

  return (
    <div className={styles.dock}>
      <div className={styles.bar}>
        <SingleRowComposer
          text={text}
          placeholder={t('memory.journal.ask')}
          disabled={sending}
          onChange={setText}
          onSubmit={submit}
          action={(
            <>
              <VoiceInputControl threadId={voice.origin} enableShortcut={false} compact />
              <ComposerSubmitButton
                mode="send"
                disabled={sending || (!voice.recording && (voice.busy || !text.trim()))}
                onClick={submit}
              />
            </>
          )}
        />
      </div>
    </div>
  )
}
