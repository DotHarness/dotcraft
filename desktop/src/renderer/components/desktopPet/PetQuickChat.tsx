import { SingleRowComposer } from '../conversation/SingleRowComposer'
import { useT } from '../../contexts/LocaleContext'
import type { PetFollowUpMode, PetStatusInfo, PetVoice, PetVoiceAction } from '../../../shared/desktopPet'
import { PetSubmitControl } from './PetSubmitControl'

export function PetQuickChat({ text, busy = false, status, followUpMode, voice, onChange, onSubmit, onStop, onVoice }: {
  text: string
  busy?: boolean
  status: PetStatusInfo | undefined
  followUpMode: PetFollowUpMode
  voice?: PetVoice
  onChange: (text: string) => void
  onSubmit: () => void
  onStop: () => void
  onVoice: (action: PetVoiceAction) => void
}): JSX.Element {
  const t = useT()
  const submit = (): void => { if (!busy && voice !== 'recording' && voice !== 'processing') onSubmit() }
  return <SingleRowComposer text={text} placeholder={t('composer.placeholder.ask')} disabled={busy} onChange={onChange} onSubmit={submit}
    action={<PetSubmitControl status={status} followUpMode={followUpMode} hasDraft={text.trim().length > 0} busy={busy} voice={voice}
      onSubmit={submit} onStop={onStop} onVoice={onVoice} />} />
}
