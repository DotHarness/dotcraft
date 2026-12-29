import { useRouter } from 'expo-router'
import { useState } from 'react'
import { Pressable, StyleSheet, View } from 'react-native'
import { useMobileState, useSession } from '../../app-state/SessionContext'
import { computerStatus, THEME_PREFERENCES, type ComputerState, type ThemePreference } from '../../core/state'
import { chosenTranscriber, computerTranscribers } from '../../core/transcribers'
import { LOCALE_NAMES, SUPPORTED_LOCALES, useI18n } from '../../i18n'
import type { MessageId } from '../../i18n/messages/en'
import { VersionRow } from '../AppUpdate'
import { TranscriberSheet } from '../chat/TranscriberSheet'
import { Icon } from '../icons'
import { Hero, Screen, ScrollArea, TopBar } from '../layout'
import { BackButton, PhoneButton, RowChevron, Section, Txt, useStatusLabel } from '../parts'
import { Row } from '../rows'
import { ConfirmSheet, SheetHeader, SheetLayer } from '../Sheet'
import { metrics, type, useTheme } from '../theme'

export function useAddComputer(): () => void {
  const session = useSession()
  const router = useRouter()
  return () => {
    session.resetPairing()
    router.push('/pair')
  }
}

function ComputerRow({ computer, onRemove }: { computer: ComputerState; onRemove: () => void }) {
  const { t, ago, date } = useI18n()
  const { colors } = useTheme()
  const statusLabel = useStatusLabel()
  const record = computer.computer
  const status = computerStatus(computer)
  const meta =
    status === 'access-off'
      ? statusLabel(status)
      : record.version
        ? t('settings.computerVersion', { version: record.version })
        : computer.syncedAt
          ? ago(computer.syncedAt)
          : t('settings.paired', { date: date(record.pairedAt) })
  return (
    <Row
      lead={
        <View accessible accessibilityLabel={statusLabel(status)}>
          <Icon name="monitor" size={20} color={colors.textSecondary} strokeWidth={1.7} />
          {status === 'online' ? <View style={[styles.dot, { backgroundColor: colors.success, borderColor: colors.surface }]} /> : null}
        </View>
      }
      title={record.name}
      meta={meta}
      trail={
        <PhoneButton variant="danger" compact onPress={onRemove}>
          {t('settings.remove')}
        </PhoneButton>
      }
    />
  )
}

const THEME_LABEL: Record<ThemePreference, MessageId> = {
  system: 'settings.theme.system',
  light: 'settings.theme.light',
  dark: 'settings.theme.dark',
}

function ChoiceRow({ label, selected, onPress }: { label: string; selected: boolean; onPress: () => void }) {
  const { colors } = useTheme()
  return (
    <Pressable
      accessibilityRole="radio"
      aria-checked={selected}
      onPress={onPress}
      style={({ pressed }) => [styles.choice, pressed && { backgroundColor: colors.bgTertiary }]}
    >
      <Txt numberOfLines={1} style={styles.grow}>
        {label}
      </Txt>
      {selected ? <Icon name="check" size={18} color={colors.textPrimary} strokeWidth={2} /> : null}
    </Pressable>
  )
}

export function SettingsScreen() {
  const state = useMobileState()
  const session = useSession()
  const router = useRouter()
  const { t } = useI18n()
  const { colors } = useTheme()
  const addComputer = useAddComputer()
  const [removing, setRemoving] = useState<string | null>(null)
  const [picking, setPicking] = useState<'theme' | 'language' | null>(null)
  const [voiceComputer, setVoiceComputer] = useState<string | null>(null)
  const voices = state.order.flatMap((id) => {
    const { computer, models } = state.computers[id]
    const transcribers = computerTranscribers(models)
    return transcribers.length > 1 ? [{ id, name: computer.name, transcribers, chosen: chosenTranscriber(transcribers, computer.transcriberId) }] : []
  })
  const target = removing ? state.computers[removing]?.computer : undefined

  return (
    <Screen>
      <TopBar>
        <BackButton onPress={() => router.back()} />
      </TopBar>
      <ScrollArea last>
        <Hero>
          <Txt accessibilityRole="header" style={type.title}>
            {t('settings.title')}
          </Txt>
        </Hero>
        <Section title={t('settings.computers')}>
          {state.order.map((id) => (
            <ComputerRow key={id} computer={state.computers[id]} onRemove={() => setRemoving(id)} />
          ))}
          <Row
            single
            onPress={addComputer}
            lead={<Icon name="plus" size={20} color={colors.textSecondary} strokeWidth={1.7} />}
            title={t('settings.addComputer')}
            trail={<RowChevron />}
          />
        </Section>
        <Section title={t('settings.appearance')}>
          <Row
            onPress={() => setPicking('theme')}
            lead={<Icon name="sunMoon" size={20} color={colors.textSecondary} strokeWidth={1.7} />}
            title={t('settings.theme')}
            meta={t(THEME_LABEL[state.theme])}
            trail={<RowChevron />}
          />
          <Row
            onPress={() => setPicking('language')}
            lead={<Icon name="globe" size={20} color={colors.textSecondary} strokeWidth={1.7} />}
            title={t('settings.language')}
            meta={state.locale === 'system' ? t('settings.theme.system') : LOCALE_NAMES[state.locale]}
            trail={<RowChevron />}
          />
        </Section>
        {voices.length > 0 ? (
          <Section title={t('voice.title')}>
            {voices.map(({ id, name, chosen }) => (
              <Row
                key={id}
                onPress={() => setVoiceComputer(id)}
                lead={<Icon name="mic" size={20} color={colors.textSecondary} strokeWidth={1.7} />}
                title={t('voice.service')}
                meta={[state.order.length > 1 ? name : null, chosen?.name ?? t('voice.unset')].filter(Boolean).join(' · ')}
                trail={<RowChevron />}
              />
            ))}
          </Section>
        ) : null}
        <Section title={t('settings.about')}>
          <VersionRow />
        </Section>
      </ScrollArea>
      <SheetLayer visible={picking === 'theme'} onClose={() => setPicking(null)}>
        <SheetHeader title={t('settings.theme')} />
        <View accessibilityRole="radiogroup" style={styles.choices}>
          {THEME_PREFERENCES.map((option) => (
            <ChoiceRow
              key={option}
              label={t(THEME_LABEL[option])}
              selected={state.theme === option}
              onPress={() => {
                session.setTheme(option)
                setPicking(null)
              }}
            />
          ))}
        </View>
      </SheetLayer>
      <SheetLayer visible={picking === 'language'} onClose={() => setPicking(null)}>
        <SheetHeader title={t('settings.language')} />
        <View accessibilityRole="radiogroup" style={styles.choices}>
          <ChoiceRow
            label={t('settings.theme.system')}
            selected={state.locale === 'system'}
            onPress={() => {
              session.setLocale('system')
              setPicking(null)
            }}
          />
          {SUPPORTED_LOCALES.map((option) => (
            <ChoiceRow
              key={option}
              label={LOCALE_NAMES[option]}
              selected={state.locale === option}
              onPress={() => {
                session.setLocale(option)
                setPicking(null)
              }}
            />
          ))}
        </View>
      </SheetLayer>
      {voices.map(({ id, transcribers, chosen }) => (
        <TranscriberSheet
          key={id}
          visible={voiceComputer === id}
          transcribers={transcribers}
          selected={chosen}
          onClose={() => setVoiceComputer(null)}
          onChoose={(transcriber) => {
            session.computer(id)?.chooseTranscriber(transcriber.id)
            setVoiceComputer(null)
          }}
        />
      ))}
      <ConfirmSheet
        visible={Boolean(target)}
        title={t('remove.title', { computer: target?.name ?? '' })}
        text={t('remove.text', { computer: target?.name ?? '' })}
        confirmLabel={t('remove.confirm')}
        danger
        onCancel={() => setRemoving(null)}
        onConfirm={() => {
          setRemoving(null)
          if (removing) void session.removeComputer(removing)
        }}
      />
    </Screen>
  )
}

const styles = StyleSheet.create({
  dot: { position: 'absolute', right: -3, bottom: -2, width: 9, height: 9, borderWidth: 1.5, borderRadius: 5 },
  grow: { flex: 1 },
  choices: { gap: 2 },
  choice: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 12,
    minHeight: 48,
    marginHorizontal: -8,
    paddingHorizontal: 10,
    borderRadius: metrics.rowRadius,
  },
})
