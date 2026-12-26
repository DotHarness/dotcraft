import { useState } from 'react'
import { StyleSheet, View } from 'react-native'
import Svg, { Defs, LinearGradient, Rect, Stop } from 'react-native-svg'
import { useAppUpdate } from '../app-state/SessionContext'
import type { AppUpdater, AppUpdateState } from '../core/appUpdate'
import { useI18n, type I18n } from '../i18n'
import { appVersion } from '../platform/device'
import { Icon } from './icons'
import { PhoneButton, Txt } from './parts'
import { Row } from './rows'
import { ConfirmSheet } from './Sheet'
import { metrics, useTheme } from './theme'

export const UPDATE_DOCK_HEIGHT = 42

export function hasUpdateDock(state: AppUpdateState): state is Extract<AppUpdateState, { version: string }> {
  switch (state.phase) {
    case 'available':
    case 'ready':
    case 'installing':
      return true
    case 'downloading':
    case 'failed':
      return state.requested
    default:
      return false
  }
}

function UpdateButton({ updater, state, height }: { updater: AppUpdater; state: AppUpdateState; height?: number }) {
  const { t } = useI18n()
  const [confirming, setConfirming] = useState(false)
  switch (state.phase) {
    case 'downloading':
      return null
    case 'available':
      return (
        <PhoneButton compact height={height} onPress={() => void updater.download()}>
          {t('update.download')}
        </PhoneButton>
      )
    case 'failed':
      return (
        <PhoneButton variant="outline" compact height={height} onPress={() => void updater.download()}>
          {t('pair.tryAgain')}
        </PhoneButton>
      )
    case 'ready':
    case 'installing':
      return (
        <>
          <PhoneButton compact height={height} loading={state.phase === 'installing'} onPress={() => setConfirming(true)}>
            {t('update.update')}
          </PhoneButton>
          <ConfirmSheet
            visible={confirming}
            title={t('update.installTitle', { version: state.version })}
            text={t('update.installText')}
            confirmLabel={t('update.update')}
            danger={false}
            onCancel={() => setConfirming(false)}
            onConfirm={() => {
              setConfirming(false)
              void updater.install()
            }}
          />
        </>
      )
    default:
      return (
        <PhoneButton variant="outline" compact height={height} loading={state.phase === 'checking'} onPress={() => void updater.check()}>
          {t(state.phase === 'checkFailed' ? 'pair.tryAgain' : 'update.check')}
        </PhoneButton>
      )
  }
}

export function UpdateDock() {
  const { t } = useI18n()
  const { colors } = useTheme()
  const { updater, state } = useAppUpdate()
  if (!updater || !hasUpdateDock(state)) return null
  const name = t('settings.appVersion', { version: state.version })
  return (
    <View style={styles.bar}>
      <View pointerEvents="none" style={styles.fade}>
        <Svg width="100%" height="100%" preserveAspectRatio="none" viewBox="0 0 1 1">
          <Defs>
            <LinearGradient id="updateDockFade" x1="0" y1="0" x2="0" y2="1">
              <Stop offset="0" stopColor={colors.surfaceBottom} stopOpacity={0} />
              <Stop offset="1" stopColor={colors.surfaceBottom} stopOpacity={1} />
            </LinearGradient>
          </Defs>
          <Rect x="0" y="0" width="1" height="1" fill="url(#updateDockFade)" />
        </Svg>
      </View>
      <View style={[styles.dock, { backgroundColor: colors.bgSecondary, borderColor: colors.composerInputBorder }]}>
        <Icon name="download" size={16} color={colors.textSecondary} strokeWidth={1.8} />
        <Txt variant="meta" tone="secondary" numberOfLines={1} style={styles.label}>
          {state.phase === 'downloading' ? `${name} · ${state.percent}%` : name}
        </Txt>
        <UpdateButton updater={updater} state={state} height={30} />
      </View>
    </View>
  )
}

function stateText({ t }: I18n, state: AppUpdateState): string | undefined {
  switch (state.phase) {
    case 'latest':
      return t('update.latest')
    case 'checkFailed':
      return t('update.checkFailed')
    case 'available':
      return t('update.available', { version: state.version })
    case 'downloading':
      return t('update.downloading', { version: state.version, percent: state.percent })
    case 'ready':
    case 'installing':
      return t('update.ready', { version: state.version })
    case 'failed':
      return t('update.failed', { version: state.version })
    default:
      return undefined
  }
}

export function VersionRow() {
  const i18n = useI18n()
  const { updater, state } = useAppUpdate()
  return (
    <Row
      title={i18n.t('settings.appVersion', { version: appVersion })}
      meta={stateText(i18n, state)}
      trail={updater ? <UpdateButton updater={updater} state={state} /> : undefined}
    />
  )
}

const styles = StyleSheet.create({
  bar: { height: UPDATE_DOCK_HEIGHT, marginTop: -UPDATE_DOCK_HEIGHT, paddingHorizontal: metrics.gutter + 26 },
  fade: { position: 'absolute', left: 0, right: 0, bottom: 0, height: 72 },
  dock: {
    flex: 1,
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
    paddingLeft: 12,
    paddingRight: 6,
    borderWidth: 1,
    borderBottomWidth: 0,
    borderTopLeftRadius: metrics.heroRadius,
    borderTopRightRadius: metrics.heroRadius,
  },
  label: { flex: 1, minWidth: 0 },
})
