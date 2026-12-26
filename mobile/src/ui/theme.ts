import { createContext, useContext } from 'react'
import { Platform, type TextStyle } from 'react-native'

const dark = {
  bgPrimary: '#141515',
  /** Desktop's conversation surface: a vertical gradient between these two. */
  surfaceTop: '#151616',
  surfaceBottom: '#101111',
  /** A control floating over the transcript, reading as the background. */
  floatingSurface: 'rgba(16, 17, 17, 0.7)',
  bgSecondary: '#202020',
  bgTertiary: '#2a2a2a',
  bgElevated: '#242524',
  menuSurface: '#202020',
  textPrimary: '#eeeeec',
  textSecondary: '#adadac',
  textDimmed: '#818281',
  composerPlaceholder: '#9b9c9a',
  borderSubtle: 'rgba(238, 238, 236, 0.05)',
  borderDefault: 'rgba(238, 238, 236, 0.1)',
  borderActive: 'rgba(238, 238, 236, 0.18)',
  accent: '#5c80f2',
  effortTop: '#b17cff',
  effortUltraStart: '#2f6df6',
  effortUltra: '#9b5cff',
  effortPersistentStart: '#2f1958',
  effortPersistent: '#5b2ea6',
  effortPersistentText: '#d6bcfa',
  refBase: '#b5ccfc',
  refSkill: '#d3c2f5',
  success: '#22c55e',
  warning: '#eab308',
  error: '#ef4444',
  successText: '#22c55e',
  warningText: '#eab308',
  errorText: '#f87171',
  warningBg: 'rgba(234, 179, 8, 0.18)',
  userMessageBg: 'rgba(238, 238, 236, 0.05)',
  composerInputBackground: '#2b2b2b',
  composerInputBorder: 'rgba(238, 238, 236, 0.1)',
  overlayScrim: 'rgba(0, 0, 0, 0.5)',
  roundFill: 'rgba(238, 238, 236, 0.06)',
  roundFillPressed: 'rgba(238, 238, 236, 0.11)',
  controlHover: 'rgba(238, 238, 236, 0.08)',
  controlActive: 'rgba(238, 238, 236, 0.13)',
  primaryPressed: '#d4d4d2',
  dangerFill: 'rgba(239, 68, 68, 0.1)',
  dangerFillPressed: 'rgba(239, 68, 68, 0.18)',
  sendDisabled: 'rgba(238, 238, 236, 0.14)',
  failureBorder: 'rgba(239, 92, 92, 0.442)',
  failureFill: 'rgba(239, 68, 68, 0.08)',
  shadow1: '0px 1px 3px rgba(0, 0, 0, 0.22)',
  menuShadow: '0px 4px 12px rgba(0, 0, 0, 0.42)',
  shadow3: '0px 18px 48px rgba(0, 0, 0, 0.32)',
  shimmerBase: '#818180',
  shimmerPeak: '#c2cbe6',
}

const light: typeof dark = {
  bgPrimary: '#f9f9f9',
  surfaceTop: '#ffffff',
  surfaceBottom: '#ffffff',
  floatingSurface: 'rgba(255, 255, 255, 0.7)',
  bgSecondary: '#ffffff',
  bgTertiary: '#ededed',
  bgElevated: '#ffffff',
  menuSurface: '#f8f8f9',
  textPrimary: '#1a1c1f',
  textSecondary: '#5d5e60',
  textDimmed: '#8a8b8c',
  composerPlaceholder: '#6f7072',
  borderSubtle: 'rgba(26, 28, 31, 0.04)',
  borderDefault: 'rgba(26, 28, 31, 0.08)',
  borderActive: 'rgba(26, 28, 31, 0.12)',
  accent: '#3b62e0',
  effortTop: '#9657ff',
  effortUltraStart: '#2563eb',
  effortUltra: '#8b3dff',
  effortPersistentStart: '#2d1854',
  effortPersistent: '#532d8d',
  effortPersistentText: '#4c248c',
  refBase: '#4a6fc9',
  refSkill: '#835dbc',
  success: '#16a34a',
  warning: '#c9a227',
  error: '#dc2626',
  successText: '#15803d',
  warningText: '#8a6a10',
  errorText: '#b91c1c',
  warningBg: 'rgba(201, 162, 39, 0.14)',
  userMessageBg: 'rgba(26, 28, 31, 0.05)',
  composerInputBackground: '#ffffff',
  composerInputBorder: 'rgba(26, 28, 31, 0.08)',
  overlayScrim: 'rgba(0, 0, 0, 0.35)',
  roundFill: 'rgba(26, 28, 31, 0.06)',
  roundFillPressed: 'rgba(26, 28, 31, 0.11)',
  controlHover: 'rgba(26, 28, 31, 0.08)',
  controlActive: 'rgba(26, 28, 31, 0.13)',
  primaryPressed: '#353739',
  dangerFill: 'rgba(220, 38, 38, 0.1)',
  dangerFillPressed: 'rgba(220, 38, 38, 0.18)',
  sendDisabled: 'rgba(26, 28, 31, 0.14)',
  failureBorder: 'rgba(198, 37, 37, 0.4296)',
  failureFill: 'rgba(220, 38, 38, 0.08)',
  shadow1: '0px 1px 2px rgba(0, 0, 0, 0.06)',
  menuShadow: '0px 4px 12px rgba(0, 0, 0, 0.08)',
  shadow3: '0px 8px 16px -4px rgba(0, 0, 0, 0.12)',
  shimmerBase: '#3e3f42',
  shimmerPeak: '#adb5d1',
}

export const themes = {
  dark: { colors: dark },
  light: { colors: light },
}

export const camera = {
  background: '#0b0c0d',
  text: '#ffffff',
  textMuted: 'rgba(255, 255, 255, 0.72)',
  textHint: 'rgba(255, 255, 255, 0.6)',
  roundFill: 'rgba(255, 255, 255, 0.14)',
  noticeBorder: 'rgba(255, 255, 255, 0.14)',
  noticeFill: 'rgba(255, 255, 255, 0.08)',
  noticeText: 'rgba(255, 255, 255, 0.86)',
}

const mono = Platform.select({
  android: 'monospace',
  ios: 'Menlo',
  default: 'ui-monospace, SFMono-Regular, "SF Mono", Menlo, Consolas, "Liberation Mono", monospace',
})

export const type = {
  text: { fontSize: 15, lineHeight: 20 },
  meta: { fontSize: 13, lineHeight: 18 },
  caption: { fontSize: 12, lineHeight: 16 },
  body: { fontSize: 14, lineHeight: 21 },
  title: { fontSize: 28, lineHeight: 34, fontWeight: '700' },
  detailTitle: { fontSize: 20, lineHeight: 27, fontWeight: '600' },
  sheetTitle: { fontSize: 18, lineHeight: 23, fontWeight: '600' },
  code: { fontSize: 13, fontFamily: mono },
} satisfies Record<string, TextStyle>

export const metrics = {
  gutter: 16,
  touch: 44,
  rowRadius: 10,
  listRadius: 8,
  heroRadius: 16,
  noticeRadius: 12,
  pill: 999,
}

export const ThemeContext = createContext(themes.dark)

export function useTheme() {
  return useContext(ThemeContext)
}
