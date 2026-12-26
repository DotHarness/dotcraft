import type { ReactNode } from 'react'
import { Animated, Modal, Pressable, StyleSheet, View } from 'react-native'
import { useSafeAreaFrame } from 'react-native-safe-area-context'
import { Icon, type IconName } from './icons'
import { Txt } from './parts'
import { metrics, useTheme } from './theme'
import { useOpenProgress } from './useOpenProgress'

export function MenuRow({
  icon,
  iconColor,
  label,
  value,
  checked,
  disabled = false,
  danger = false,
  onPress,
}: {
  icon: IconName
  iconColor?: string
  label: string
  value?: string
  checked?: boolean
  disabled?: boolean
  danger?: boolean
  onPress: () => void
}) {
  const { colors } = useTheme()
  const color = danger ? colors.errorText : colors.textPrimary
  return (
    <Pressable
      accessibilityRole="menuitem"
      accessibilityLabel={value ? `${label}: ${value}` : label}
      accessibilityState={checked === undefined ? { disabled } : { checked, disabled }}
      disabled={disabled}
      onPress={onPress}
      style={({ pressed }) => [styles.row, pressed && { backgroundColor: colors.roundFill }, disabled && styles.disabled]}
    >
      <Icon name={icon} size={20} color={iconColor ?? color} />
      <View style={styles.text}>
        <Txt numberOfLines={1} style={[styles.label, { color }]}>
          {label}
        </Txt>
        {value ? (
          <Txt variant="meta" tone="secondary" numberOfLines={1}>
            {value}
          </Txt>
        ) : null}
      </View>
      {checked ? <Icon name="check" size={18} color={colors.textPrimary} strokeWidth={2} /> : null}
      {value ? <Icon name="chevronRight" size={16} color={colors.textDimmed} /> : null}
    </Pressable>
  )
}

export function PopoverMenu({
  visible,
  label,
  title,
  anchor,
  align = 'center',
  onClose,
  children,
}: {
  visible: boolean
  label: string
  title?: string
  anchor: { top: number } | { bottom: number }
  align?: 'center' | 'end'
  onClose: () => void
  children: ReactNode
}) {
  const { colors } = useTheme()
  const frame = useSafeAreaFrame()
  const progress = useOpenProgress(visible, 180)
  const below = 'top' in anchor
  // Android first lays a Modal out without the system bars, so a bottom offset would start too high.
  const place = below ? anchor : { top: 0, height: frame.height - anchor.bottom, justifyContent: 'flex-end' as const }
  return (
    <Modal transparent visible={visible} animationType="none" onRequestClose={onClose} statusBarTranslucent navigationBarTranslucent>
      <Pressable style={StyleSheet.absoluteFill} onPress={onClose} accessible={false} />
      <View style={[styles.place, place, align === 'end' ? styles.end : below ? styles.centered : null]}>
        <Animated.View
          accessibilityRole="menu"
          accessibilityLabel={label}
          style={[
            styles.card,
            {
              borderColor: colors.borderSubtle,
              backgroundColor: colors.menuSurface,
              boxShadow: colors.menuShadow,
              opacity: progress,
              transform: [{ translateY: progress.interpolate({ inputRange: [0, 1], outputRange: [below ? -8 : 8, 0] }) }],
            },
          ]}
        >
          {title ? (
            <Txt numberOfLines={1} style={[styles.title, { color: colors.textSecondary }]}>
              {title}
            </Txt>
          ) : null}
          {children}
        </Animated.View>
      </View>
    </Modal>
  )
}

const styles = StyleSheet.create({
  place: { position: 'absolute', left: metrics.gutter, right: metrics.gutter, pointerEvents: 'box-none' },
  centered: { alignItems: 'center' },
  end: { alignItems: 'flex-end' },
  title: { paddingHorizontal: 12, paddingTop: 10, paddingBottom: 6 },
  disabled: { opacity: 0.4 },
  card: { width: 264, maxWidth: '80%', padding: 6, borderWidth: 1, borderRadius: metrics.heroRadius },
  row: { flexDirection: 'row', alignItems: 'center', gap: 14, minHeight: 50, paddingHorizontal: 12, borderRadius: metrics.rowRadius },
  text: { flex: 1, minWidth: 0 },
  label: { fontWeight: '500' },
})
