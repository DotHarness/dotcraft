import { createContext, useContext } from 'react'
import { Pressable, StyleSheet, View, type StyleProp, type ViewStyle } from 'react-native'
import type { NextStep } from '../../core/nextStep'
import { useI18n } from '../../i18n'
import { Icon } from '../icons'
import { PhoneButton, Txt } from '../parts'
import { useTheme } from '../theme'

export interface NextStepReply {
  callId: string
  failed: boolean
}

export interface NextStepActions {
  ready: boolean
  replied: NextStepReply | null
  reply: (step: NextStep, label: string) => void
  close: (step: NextStep) => void
}

export const NextStepContext = createContext<NextStepActions | null>(null)

export function NextStepBox({ step, style }: { step: NextStep; style?: StyleProp<ViewStyle> }) {
  const { t } = useI18n()
  const { colors } = useTheme()
  const actions = useContext(NextStepContext)
  const replied = actions?.replied?.callId === step.callId ? actions.replied : null
  if (!actions || (replied && !replied.failed)) return null
  const [primary, ...others] = step.actions
  return (
    <View style={style}>
      <View style={[styles.card, { borderColor: colors.borderDefault, backgroundColor: colors.bgSecondary }]}>
        <View style={styles.header}>
          <View style={styles.text}>
            <Txt tone="secondary">{step.recap}</Txt>
            <Txt style={styles.ask}>{step.ask}</Txt>
          </View>
          {step.blocked ? null : (
            <Pressable
              accessibilityRole="button"
              accessibilityLabel={t('common.close')}
              hitSlop={10}
              onPress={() => actions.close(step)}
              style={({ pressed }) => [styles.close, pressed && { backgroundColor: colors.roundFillPressed }]}
            >
              <Icon name="x" size={16} color={colors.textSecondary} />
            </Pressable>
          )}
        </View>
        {replied ? (
          <Txt variant="meta" tone="error" accessibilityLiveRegion="polite">
            {t('decision.failed')}
          </Txt>
        ) : null}
        <View style={styles.buttons}>
          {others.map((label, index) => (
            <PhoneButton key={index} compact variant="ghost" disabled={!actions.ready} style={styles.button} onPress={() => actions.reply(step, label)}>
              {label}
            </PhoneButton>
          ))}
          <PhoneButton compact disabled={!actions.ready} style={styles.button} onPress={() => actions.reply(step, primary)}>
            {primary}
          </PhoneButton>
        </View>
      </View>
    </View>
  )
}

const styles = StyleSheet.create({
  card: { gap: 12, padding: 12, borderWidth: 1, borderRadius: 8 },
  header: { flexDirection: 'row', alignItems: 'flex-start', gap: 8 },
  text: { flex: 1, minWidth: 0, gap: 4 },
  ask: { fontWeight: '500' },
  close: { width: 24, height: 24, borderRadius: 12, alignItems: 'center', justifyContent: 'center' },
  buttons: { flexDirection: 'row', flexWrap: 'wrap', justifyContent: 'flex-end', gap: 8 },
  button: { maxWidth: '100%' },
})
