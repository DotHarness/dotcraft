import { Stack, useRouter, useSegments } from 'expo-router'
import * as SplashScreen from 'expo-splash-screen'
import { StatusBar } from 'expo-status-bar'
import * as SystemUI from 'expo-system-ui'
import { useEffect, useState } from 'react'
import { Animated, Easing, Image, StyleSheet, View } from 'react-native'
import { GestureHandlerRootView } from 'react-native-gesture-handler'
import { KeyboardProvider } from 'react-native-keyboard-controller'
import { SafeAreaProvider } from 'react-native-safe-area-context'
import { createRuntime } from '../app-state/createRuntime'
import { RuntimeProvider, useMobileSelector } from '../app-state/SessionContext'
import { I18nContext, setPreferredLocale, useDeviceI18n } from '../i18n'
import { useColorScheme } from '../ui/colorScheme'
import { nativeDriver } from '../ui/parts'
import { ThemeContext, themes, useTheme } from '../ui/theme'

void SplashScreen.preventAutoHideAsync()

const LAUNCHED_AT = Date.now()
const SPLASH_MIN_MS = 500
const SPLASH_FADE_MS = 250
const SPLASH_ICON = require('../../assets/images/splash-icon.png')

const runtime = createRuntime()

function justSent(params: object | undefined): boolean {
  return (params as { sent?: string } | undefined)?.sent === '1'
}

function Splash({ ready }: { ready: boolean }) {
  const { colors } = useTheme()
  const [opacity] = useState(() => new Animated.Value(1))
  const [gone, setGone] = useState(false)

  useEffect(() => {
    if (!ready) return
    const timer = setTimeout(
      () =>
        Animated.timing(opacity, { toValue: 0, duration: SPLASH_FADE_MS, easing: Easing.out(Easing.quad), useNativeDriver: nativeDriver }).start(() =>
          setGone(true),
        ),
      Math.max(0, SPLASH_MIN_MS - (Date.now() - LAUNCHED_AT)),
    )
    return () => clearTimeout(timer)
  }, [ready, opacity])

  if (gone) return null
  return (
    <Animated.View
      pointerEvents={ready ? 'none' : 'auto'}
      importantForAccessibility="no-hide-descendants"
      style={[StyleSheet.absoluteFill, styles.splash, { backgroundColor: colors.surface, opacity }]}
    >
      <Image source={SPLASH_ICON} style={styles.splashIcon} onLoad={() => SplashScreen.hide()} onError={() => SplashScreen.hide()} />
    </Animated.View>
  )
}

function Gate() {
  const hydrated = useMobileSelector((state) => state.hydrated)
  const computerCount = useMobileSelector((state) => state.order.length)
  const router = useRouter()
  const segments = useSegments()
  const { colors } = useTheme()
  const top = segments[0] as string | undefined

  useEffect(() => {
    if (!hydrated || computerCount > 0 || top === 'pair') return
    if (router.canDismiss()) router.dismissAll()
    router.replace('/pair')
  }, [router, hydrated, computerCount, top])

  return (
    <View style={[styles.fill, { backgroundColor: colors.surface }]}>
      <Stack
        screenOptions={({ route }) => ({
          headerShown: false,
          animation: justSent(route.params) ? 'none' : 'slide_from_right',
          contentStyle: { backgroundColor: colors.surface },
        })}
        screenListeners={({ navigation, route }) => ({
          transitionEnd: () => {
            if (justSent(route.params)) navigation.setParams({ sent: undefined })
          },
        })}
      />
      <Splash ready={hydrated} />
    </View>
  )
}

function AppShell() {
  const systemScheme = useColorScheme() === 'light' ? 'light' : 'dark'
  const themePreference = useMobileSelector((state) => state.theme)
  const localePreference = useMobileSelector((state) => state.locale)
  const scheme = themePreference === 'system' ? systemScheme : themePreference
  const theme = themes[scheme]
  const override = runtime.locale ?? (localePreference === 'system' ? undefined : localePreference)
  const i18n = useDeviceI18n(override)

  useEffect(() => {
    setPreferredLocale(localePreference === 'system' ? null : localePreference)
  }, [localePreference])

  useEffect(() => {
    void SystemUI.setBackgroundColorAsync(theme.colors.surface)
  }, [theme])

  return (
    <ThemeContext.Provider value={theme}>
      <I18nContext.Provider value={i18n}>
        <Gate />
        <StatusBar style={scheme === 'dark' ? 'light' : 'dark'} />
      </I18nContext.Provider>
    </ThemeContext.Provider>
  )
}

export default function RootLayout() {
  return (
    <GestureHandlerRootView>
      <SafeAreaProvider>
        <KeyboardProvider>
          <RuntimeProvider runtime={runtime}>
            <AppShell />
          </RuntimeProvider>
        </KeyboardProvider>
      </SafeAreaProvider>
    </GestureHandlerRootView>
  )
}

const styles = StyleSheet.create({
  fill: { flex: 1 },
  splash: { alignItems: 'center', justifyContent: 'center' },
  splashIcon: { width: 88, height: 88 },
})
