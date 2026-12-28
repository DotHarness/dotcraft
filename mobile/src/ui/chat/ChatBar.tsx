import type { ReactNode } from 'react'
import { Pressable, StyleSheet, Text, View, type StyleProp, type ViewStyle } from 'react-native'
import Svg, { Defs, LinearGradient, Rect, Stop } from 'react-native-svg'
import type { ComputerStatus } from '../../core/state'
import { Icon, type IconName } from '../icons'
import { BackButton, Spinner, Txt, useStatusLabel } from '../parts'
import { metrics, type, useTheme } from '../theme'

export const BAR_HEIGHT = 48

function Pill({ children, style }: { children: ReactNode; style?: StyleProp<ViewStyle> }) {
  const { colors } = useTheme()
  return (
    <View style={[styles.pill, { backgroundColor: colors.bgElevated, borderColor: colors.borderDefault, boxShadow: colors.shadow1 }, style]}>
      {children}
    </View>
  )
}

export function BarButton({ icon, label, disabled = false, onPress }: { icon: IconName; label: string; disabled?: boolean; onPress: () => void }) {
  const { colors } = useTheme()
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={label}
      accessibilityState={{ disabled }}
      disabled={disabled}
      onPress={onPress}
      hitSlop={4}
      style={({ pressed }) => [styles.button, pressed && { backgroundColor: colors.roundFillPressed }, disabled && styles.disabled]}
    >
      <Icon name={icon} size={20} color={colors.textPrimary} />
    </Pressable>
  )
}

function StatusDot({ status }: { status: ComputerStatus }) {
  const { colors } = useTheme()
  if (status === 'connecting') return <Spinner size={10} />
  return <View style={[styles.dot, { backgroundColor: status === 'online' ? colors.success : colors.textDimmed }]} />
}

export function ChatBar({
  title,
  place,
  status,
  details,
  trailing,
  onBack,
}: {
  title: string
  place: string
  status: ComputerStatus
  details?: { label: string; onPress: () => void }
  trailing?: ReactNode
  onBack: () => void
}) {
  const { colors } = useTheme()
  const statusLabel = useStatusLabel()(status)
  const heading = (
    <>
      <Txt accessibilityRole={details ? undefined : 'header'} numberOfLines={1} style={styles.title}>
        {title}
      </Txt>
      <View style={styles.metaRow}>
        <View accessible={!details} accessibilityLabel={statusLabel}>
          <StatusDot status={status} />
        </View>
        <Text numberOfLines={1} style={[type.caption, styles.meta, { color: colors.textSecondary }]}>
          {place}
        </Text>
      </View>
    </>
  )
  return (
    <View style={styles.bar} pointerEvents="box-none">
      <Svg style={StyleSheet.absoluteFill} width="100%" height="100%" pointerEvents="none" preserveAspectRatio="none" viewBox="0 0 1 1">
        <Defs>
          <LinearGradient id="fade" x1="0" y1="0" x2="0" y2="1">
            <Stop offset="0" stopColor={colors.surface} stopOpacity={1} />
            <Stop offset="0.6" stopColor={colors.surface} stopOpacity={0.85} />
            <Stop offset="1" stopColor={colors.surface} stopOpacity={0} />
          </LinearGradient>
        </Defs>
        <Rect x="0" y="0" width="1" height="1" fill="url(#fade)" />
      </Svg>
      <BackButton onPress={onBack} />
      <Pill style={styles.titlePill}>
        {details ? (
          <Pressable
            accessibilityRole="button"
            accessibilityLabel={`${title}, ${place}, ${statusLabel}`}
            accessibilityHint={details.label}
            onPress={details.onPress}
            style={({ pressed }) => [styles.heading, pressed && { backgroundColor: colors.roundFillPressed }]}
          >
            {heading}
          </Pressable>
        ) : (
          <View style={styles.heading}>{heading}</View>
        )}
      </Pill>
      {trailing ? <Pill style={styles.trailing}>{trailing}</Pill> : null}
    </View>
  )
}

const styles = StyleSheet.create({
  bar: {
    position: 'absolute',
    top: 0,
    left: 0,
    right: 0,
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
    paddingTop: 4,
    paddingHorizontal: 12,
    paddingBottom: 20,
  },
  pill: { height: BAR_HEIGHT, borderWidth: 1, borderRadius: metrics.pill, justifyContent: 'center' },
  button: { width: 40, height: 40, borderRadius: 20, alignItems: 'center', justifyContent: 'center' },
  disabled: { opacity: 0.4 },
  titlePill: { flex: 1, minWidth: 0, overflow: 'hidden' },
  heading: { flex: 1, justifyContent: 'center', paddingHorizontal: 16 },
  title: { fontWeight: '600', lineHeight: 19 },
  metaRow: { flexDirection: 'row', alignItems: 'center', gap: 6, minWidth: 0 },
  meta: { flexShrink: 1 },
  dot: { width: 6, height: 6, borderRadius: 3 },
  trailing: { flexDirection: 'row', alignItems: 'center', gap: 2, paddingHorizontal: 4 },
})
