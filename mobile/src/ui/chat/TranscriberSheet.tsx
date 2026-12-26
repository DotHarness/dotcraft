import { View } from 'react-native'
import type { Transcriber } from '../../core/transcribers'
import { useI18n } from '../../i18n'
import { SheetHeader, SheetLayer } from '../Sheet'
import { OptionRow } from './ComposerControls'

export function TranscriberSheet({
  visible,
  transcribers,
  selected,
  onClose,
  onChoose,
}: {
  visible: boolean
  transcribers: Transcriber[]
  selected: Transcriber | null
  onClose: () => void
  onChoose: (transcriber: Transcriber) => void
}) {
  const { t } = useI18n()
  return (
    <SheetLayer visible={visible} onClose={onClose}>
      <SheetHeader title={t('voice.service')} />
      <View accessibilityRole="radiogroup">
        {transcribers.map((transcriber) => (
          <OptionRow
            key={transcriber.id}
            label={transcriber.name}
            description={t(transcriber.chatGpt ? 'voice.subscription' : 'voice.apiKey')}
            selected={transcriber.id === selected?.id}
            onPress={() => onChoose(transcriber)}
          />
        ))}
      </View>
    </SheetLayer>
  )
}
