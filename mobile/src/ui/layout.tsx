import type { ReactNode } from 'react'
import { ScrollView, StyleSheet, View, type ScrollViewProps, type StyleProp, type ViewStyle } from 'react-native'
import { useSafeAreaInsets } from 'react-native-safe-area-context'
import { RefreshScrollView, type MascotPerch } from './RefreshScrollView'
import { camera, metrics, useTheme } from './theme'

export function Screen({ children, tone = 'default', style }: { children: ReactNode; tone?: 'default' | 'camera'; style?: StyleProp<ViewStyle> }) {
  const { colors } = useTheme()
  const insets = useSafeAreaInsets()
  return (
    <View
      style={[
        styles.screen,
        { paddingTop: insets.top, backgroundColor: tone === 'camera' ? camera.background : colors.surface },
        style,
      ]}
    >
      {children}
    </View>
  )
}

export function TopBar({ children }: { children?: ReactNode }) {
  return <View style={styles.topBar}>{children}</View>
}

export function ScrollArea({
  children,
  last = false,
  covered = 0,
  onScroll,
  refreshable = false,
  perch,
}: {
  children: ReactNode
  last?: boolean
  covered?: number
  onScroll?: ScrollViewProps['onScroll']
  refreshable?: boolean
  perch?: MascotPerch
}) {
  const insets = useSafeAreaInsets()
  const scroll: ScrollViewProps = {
    style: styles.scroll,
    contentContainerStyle: [styles.scrollContent, { paddingBottom: (last ? insets.bottom : 0) + covered + 24 }],
    keyboardShouldPersistTaps: 'handled',
    showsVerticalScrollIndicator: false,
    onScroll,
    scrollEventThrottle: onScroll ? 16 : undefined,
  }
  return refreshable ? (
    <RefreshScrollView {...scroll} perch={perch}>
      {children}
    </RefreshScrollView>
  ) : (
    <ScrollView {...scroll}>{children}</ScrollView>
  )
}

export function BottomBar({ children }: { children: ReactNode }) {
  const { colors } = useTheme()
  const insets = useSafeAreaInsets()
  return <View style={[styles.bottomBar, { paddingBottom: insets.bottom + 6, backgroundColor: colors.surface }]}>{children}</View>
}

export function Hero({ children }: { children: ReactNode }) {
  return <View style={styles.hero}>{children}</View>
}

const styles = StyleSheet.create({
  screen: { flex: 1 },
  topBar: { alignSelf: 'stretch', flexDirection: 'row', alignItems: 'center', minHeight: 52, paddingVertical: 4, paddingHorizontal: 12 },
  scroll: { flex: 1 },
  scrollContent: { flexGrow: 1, paddingHorizontal: metrics.gutter },
  bottomBar: { flexDirection: 'row', gap: 10, paddingTop: 10, paddingHorizontal: metrics.gutter },
  hero: { paddingTop: 2, paddingBottom: 4 },
})
