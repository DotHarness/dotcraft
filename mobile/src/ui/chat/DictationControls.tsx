import type { ReactNode } from 'react'
import { Pressable, StyleSheet, Text, View } from 'react-native'
import { LEVEL_COUNT, type DictationState } from '../../core/dictation'
import { useI18n } from '../../i18n'
import { Icon } from '../icons'
import { Spinner } from '../parts'
import { type, useTheme } from '../theme'

const QUIET_BAR = 3
const LOUD_BAR = 22

function barHeight(level: number): number {
  return QUIET_BAR + (LOUD_BAR - QUIET_BAR) * Math.min(1, Math.sqrt(level) * 1.8)
}

function SoundLevels({ levels }: { levels: number[] }) {
  const { colors } = useTheme()
  const bars = [...Array<number>(LEVEL_COUNT - levels.length).fill(0), ...levels]
  return (
    <View accessible={false} style={styles.levels}>
      {bars.map((level, index) => (
        <View key={index} style={[styles.level, { height: barHeight(level), backgroundColor: level > 0 ? colors.textSecondary : colors.borderActive }]} />
      ))}
    </View>
  )
}

export function DictationControls({
  speech,
  send,
  onCancel,
  onFinish,
}: {
  speech: DictationState
  send: ReactNode
  onCancel: () => void
  onFinish: () => void
}) {
  const { t } = useI18n()
  const { colors } = useTheme()
  const transcribing = speech.phase === 'transcribing'
  const time = `${Math.floor(speech.seconds / 60)}:${String(speech.seconds % 60).padStart(2, '0')}`
  return (
    <View style={styles.bar}>
      <Pressable
        accessibilityRole="button"
        accessibilityLabel={t('dictation.cancel')}
        onPress={onCancel}
        hitSlop={4}
        style={({ pressed }) => [styles.round, pressed && { backgroundColor: colors.roundFill }]}
      >
        <Icon name="x" size={20} color={colors.textPrimary} />
      </Pressable>
      <SoundLevels levels={speech.levels} />
      <Text style={[type.body, styles.time, { color: colors.textSecondary }]}>{time}</Text>
      <Pressable
        accessibilityRole="button"
        accessibilityLabel={t('dictation.finish')}
        accessibilityState={{ disabled: transcribing, busy: transcribing && !speech.send }}
        disabled={transcribing}
        onPress={onFinish}
        hitSlop={4}
        style={({ pressed }) => [styles.round, { backgroundColor: pressed ? colors.roundFillPressed : colors.roundFill }]}
      >
        {transcribing && !speech.send ? (
          <Spinner size={18} color={colors.textPrimary} />
        ) : (
          <Icon name="check" size={20} color={transcribing ? colors.textDimmed : colors.textPrimary} strokeWidth={2} />
        )}
      </Pressable>
      {send}
    </View>
  )
}

const styles = StyleSheet.create({
  bar: { flexDirection: 'row', alignItems: 'center', gap: 6 },
  round: { width: 36, height: 36, borderRadius: 18, alignItems: 'center', justifyContent: 'center' },
  levels: { flex: 1, minWidth: 0, height: 36, flexDirection: 'row', alignItems: 'center', justifyContent: 'flex-end', gap: 2, overflow: 'hidden' },
  level: { width: 3, borderRadius: 1.5 },
  time: { minWidth: 34, textAlign: 'right', fontVariant: ['tabular-nums'] },
})
