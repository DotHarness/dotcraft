import type { ModelCatalogItem } from '@dotcraft/sdk/contracts'
import { useEffect, useState, type ReactNode } from 'react'
import { Pressable, StyleSheet, Text, View } from 'react-native'
import Animated, { Easing, useAnimatedStyle, useSharedValue, withTiming } from 'react-native-reanimated'
import { useComputerLink } from '../../app-state/SessionContext'
import type { ProjectModels } from '../../core/state'
import { effectiveSpeed, supportedSpeeds, type ApprovalPolicy, type ChatControls, type ReasoningValue, type Speed } from '../../core/threadConfig'
import { useI18n, type I18n } from '../../i18n'
import type { MessageId } from '../../i18n/messages/en'
import { Icon, UltrafastGlyph } from '../icons'
import { Spinner, Txt } from '../parts'
import { SheetHeader, SheetLayer } from '../Sheet'
import { type, useTheme } from '../theme'
import { EffortRow } from './EffortRow'
import { SpeedRow } from './SpeedRow'

export type ControlChange =
  | { kind: 'provider'; providerId: string }
  | { kind: 'model'; providerId: string | null; model: string }
  | { kind: 'reasoning'; value: ReasoningValue }
  | { kind: 'speed'; speed: Speed }
  | { kind: 'approval'; policy: ApprovalPolicy }

const EFFORT_LABEL: Record<string, MessageId> = {
  off: 'reasoning.off',
  low: 'reasoning.low',
  medium: 'reasoning.medium',
  high: 'reasoning.high',
  extraHigh: 'reasoning.extraHigh',
  max: 'reasoning.max',
  ultra: 'reasoning.ultra',
}

function effortLabel(t: I18n['t'], value: string, fallback?: string): string {
  const id = EFFORT_LABEL[value]
  return id ? t(id) : (fallback ?? value)
}

export function catalogItem(models: ProjectModels | undefined, providerId: string | null, model: string | null): ModelCatalogItem | undefined {
  if (!models || !providerId || !model) return undefined
  return models.catalogs[providerId]?.find((item) => item.id === model)
}

export function defaultModel(models: ProjectModels | undefined, providerId: string | null): string | null {
  if (!models || !providerId) return null
  return models.catalogs[providerId]?.find((item) => item.isDefault)?.id ?? null
}

export function OptionRow({
  icon,
  label,
  description,
  selected,
  disabled,
  onPress,
}: {
  icon?: ReactNode
  label: string
  description?: string
  selected: boolean
  disabled?: boolean
  onPress: () => void
}) {
  const { colors } = useTheme()
  return (
    <Pressable
      accessibilityRole="radio"
      aria-checked={selected}
      aria-disabled={disabled}
      disabled={disabled}
      onPress={onPress}
      style={({ pressed }) => [styles.option, pressed && { backgroundColor: colors.bgTertiary }, disabled && styles.disabled]}
    >
      {icon ? <View style={styles.optionIcon}>{icon}</View> : null}
      <View style={styles.optionText}>
        <Txt numberOfLines={1} style={styles.optionLabel}>
          {label}
        </Txt>
        {description ? (
          <Txt variant="meta" tone="secondary">
            {description}
          </Txt>
        ) : null}
      </View>
      <View style={{ opacity: selected ? 1 : 0 }}>
        <Icon name="check" size={18} color={colors.textPrimary} strokeWidth={2} />
      </View>
    </Pressable>
  )
}

type Section = 'provider' | 'model'

const REVEAL = { duration: 280, easing: Easing.bezier(0.23, 1, 0.32, 1) }

function ExpandRow({
  label,
  value,
  expanded,
  onPress,
  children,
}: {
  label: string
  value: string
  expanded: boolean
  onPress: () => void
  children: ReactNode
}) {
  const { colors } = useTheme()
  return (
    <View>
      <Pressable
        accessibilityRole="button"
        accessibilityLabel={label}
        accessibilityValue={{ text: value }}
        aria-expanded={expanded}
        onPress={onPress}
        style={({ pressed }) => [styles.option, pressed && { backgroundColor: colors.bgTertiary }]}
      >
        <Txt style={[styles.optionLabel, styles.rowLabel]}>{label}</Txt>
        <Txt numberOfLines={1} tone="secondary" style={styles.rowValue}>
          {value}
        </Txt>
        <View style={{ transform: [{ rotate: expanded ? '90deg' : '0deg' }] }}>
          <Icon name="chevronRight" size={16} color={colors.textDimmed} />
        </View>
      </Pressable>
      {expanded ? (
        <View accessibilityRole="radiogroup" style={[styles.choices, { borderLeftColor: colors.borderDefault }]}>
          {children}
        </View>
      ) : null}
    </View>
  )
}

export function useApply<T>(onChange: (change: T) => Promise<void>) {
  const [busy, setBusy] = useState(false)
  const [failed, setFailed] = useState(false)
  const apply = async (change: T) => {
    setBusy(true)
    setFailed(false)
    try {
      await onChange(change)
      return true
    } catch {
      setFailed(true)
      return false
    } finally {
      setBusy(false)
    }
  }
  return { busy, failed, apply }
}

function ModelSheet({
  visible,
  projectId,
  controls,
  models,
  onClose,
  onChange,
}: {
  visible: boolean
  projectId: string
  controls: ChatControls
  models: ProjectModels
  onClose: () => void
  onChange: (change: ControlChange) => Promise<void>
}) {
  const { t } = useI18n()
  const session = useComputerLink()
  const [picked, setPicked] = useState<string | null>(null)
  const [open, setOpen] = useState<Section | null>(null)
  const [tuning, setTuning] = useState(false)
  const reveal = useSharedValue(0)
  const rest = useAnimatedStyle(() => ({ opacity: 1 - reveal.get() }))
  const viewing = picked ?? controls.providerId
  const { busy, failed, apply } = useApply(onChange)
  const catalog = viewing ? models.catalogs[viewing] : undefined
  const current = catalogItem(models, controls.providerId, controls.model)
  const reasoning = current?.reasoning
  const speeds = supportedSpeeds(current)
  const speed = effectiveSpeed(controls.speed, speeds)

  useEffect(() => {
    if (visible && viewing && !models.catalogs[viewing]) void session.loadModels(projectId, viewing).catch(() => undefined)
  }, [visible, viewing, models.catalogs, projectId, session])

  useEffect(() => {
    reveal.set(withTiming(tuning ? 1 : 0, REVEAL))
  }, [reveal, tuning])

  const close = () => {
    setTuning(false)
    setPicked(null)
    setOpen(null)
    onClose()
  }
  const toggle = (section: Section) => setOpen((value) => (value === section ? null : section))
  const choose = async (change: ControlChange) => {
    if (await apply(change)) setOpen(null)
  }
  const ids = (catalog ?? []).flatMap((item) => (item.id ? [item.id] : []))
  const sameProvider = viewing === controls.providerId
  if (sameProvider && controls.model && catalog && !ids.includes(controls.model)) ids.unshift(controls.model)
  const efforts = [...(reasoning?.supportsDisable ? [{ effort: 'off', label: undefined }] : []), ...(reasoning?.supportedEfforts ?? [])].map(
    ({ effort, label }) => ({ value: effort ?? '', label: effortLabel(t, effort ?? '', label) }),
  )
  const effective = controls.reasoning === 'default' ? reasoning?.defaultEffort : controls.reasoning
  const provider = models.providers.find((entry) => entry.id === viewing)

  return (
    <SheetLayer visible={visible} onClose={close}>
      <View style={styles.sheet}>
        <Animated.View style={rest}>
          <SheetHeader title={t('model.title')} />
        </Animated.View>
        {failed ? <Txt tone="error">{t('controls.failed')}</Txt> : null}
        {tuning ? <Pressable accessibilityLabel={t('common.close')} onPress={() => setTuning(false)} style={styles.cover} /> : null}
        <View style={styles.options}>
          <Animated.View style={[rest, tuning && styles.inert]}>
            {models.providers.length > (provider ? 1 : 0) ? (
              <ExpandRow label={t('model.provider')} value={provider ? [provider.name, provider.service].filter(Boolean).join(' ') : (viewing ?? '')} expanded={open === 'provider'} onPress={() => toggle('provider')}>
                {models.providers.map((entry) => (
                  <OptionRow
                    key={entry.id}
                    label={entry.name}
                    description={entry.service ?? (entry.name === entry.id ? undefined : entry.id)}
                    selected={entry.id === viewing}
                    onPress={() => {
                      setPicked(entry.id)
                      if (entry.id === controls.providerId) return setOpen(null)
                      setOpen('model')
                      void onChange({ kind: 'provider', providerId: entry.id })
                    }}
                  />
                ))}
              </ExpandRow>
            ) : null}
            <ExpandRow label={t('model.title')} value={sameProvider ? (controls.model ?? '') : ''} expanded={open === 'model'} onPress={() => toggle('model')}>
              {catalog ? (
                <>
                  {ids.length === 0 ? <Txt tone="secondary">{t('model.none')}</Txt> : null}
                  {ids.map((id) => (
                    <OptionRow
                      key={id}
                      label={id}
                      selected={sameProvider && id === controls.model}
                      disabled={busy}
                      onPress={() => void choose({ kind: 'model', providerId: viewing, model: id })}
                    />
                  ))}
                </>
              ) : (
                <View style={styles.loading}>
                  <Spinner size={18} />
                </View>
              )}
            </ExpandRow>
          </Animated.View>
          {efforts.length > 1 ? (
            <EffortRow
              label={t('reasoning.heading')}
              stops={efforts}
              value={effective}
              valueLabel={effective ? effortLabel(t, effective) : ''}
              fast={speed !== 'standard'}
              disabled={busy}
              open={tuning}
              reveal={reveal}
              onOpenChange={setTuning}
              onChange={(value) => apply({ kind: 'reasoning', value })}
            />
          ) : null}
          <Animated.View style={[rest, tuning && styles.inert]}>
            {speeds.length > 1 ? (
              <SpeedRow
                label={t('speed.heading')}
                options={speeds.map((option) => ({ value: option, label: t(`speed.${option}`) }))}
                value={speed}
                disabled={busy}
                onChange={(value) => apply({ kind: 'speed', speed: value })}
              />
            ) : null}
          </Animated.View>
        </View>
      </View>
    </SheetLayer>
  )
}

export function ComposerControls({
  projectId,
  controls,
  models,
  onChange,
}: {
  projectId: string
  controls: ChatControls
  models: ProjectModels | undefined
  onChange: (change: ControlChange) => Promise<void>
}) {
  const { t } = useI18n()
  const { colors } = useTheme()
  const [open, setOpen] = useState(false)
  if (!models?.canConfigure || !models.canListModels) return null
  const current = catalogItem(models, controls.providerId, controls.model)
  const speed = effectiveSpeed(controls.speed, supportedSpeeds(current))
  const effort = controls.reasoning === 'default' ? current?.reasoning?.defaultEffort : controls.reasoning
  const modelLabel = controls.model ?? t('model.title')
  const modelAccessibilityLabel = controls.model ? `${t('model.title')}: ${controls.model}` : modelLabel
  return (
    <>
      <Pressable
        accessibilityRole="button"
        accessibilityLabel={speed === 'standard' ? modelAccessibilityLabel : `${modelAccessibilityLabel}, ${t(`speed.${speed}`)}`}
        onPress={() => setOpen(true)}
        style={({ pressed }) => [styles.chip, pressed && { backgroundColor: colors.roundFill }]}
      >
        {speed === 'fast' ? <Icon name="zap" size={14} color={colors.textPrimary} fill={colors.textPrimary} strokeWidth={1.5} /> : null}
        {speed === 'ultrafast' ? <UltrafastGlyph size={14} color={colors.textPrimary} strokeWidth={1.5} /> : null}
        <Text numberOfLines={1} style={[type.body, styles.chipModel, { color: colors.textPrimary }]}>
          {modelLabel}
        </Text>
        {effort && current?.reasoning ? (
          <Text style={[type.body, { color: colors.textSecondary }]}>{effortLabel(t, effort)}</Text>
        ) : null}
      </Pressable>
      <ModelSheet
        visible={open}
        projectId={projectId}
        controls={controls}
        models={models}
        onClose={() => setOpen(false)}
        onChange={onChange}
      />
    </>
  )
}

const styles = StyleSheet.create({
  chip: {
    marginLeft: 'auto',
    flexShrink: 1,
    minWidth: 0,
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
    height: 36,
    paddingHorizontal: 10,
    borderRadius: 18,
  },
  chipModel: { flexShrink: 1, fontWeight: '500' },
  sheet: { gap: 12 },
  options: { marginHorizontal: -8, pointerEvents: 'box-none' },
  option: { flexDirection: 'row', alignItems: 'center', gap: 12, minHeight: 48, paddingVertical: 8, paddingHorizontal: 8, borderRadius: 10 },
  optionIcon: { width: 24, alignItems: 'center' },
  optionText: { flex: 1, minWidth: 0, gap: 1 },
  optionLabel: { fontWeight: '500' },
  loading: { paddingVertical: 14, alignItems: 'center' },
  rowLabel: { flexShrink: 0 },
  rowValue: { flex: 1, minWidth: 0, textAlign: 'right' },
  cover: StyleSheet.absoluteFill,
  inert: { pointerEvents: 'none' },
  choices: { marginLeft: 8, paddingLeft: 4, borderLeftWidth: 1 },
  disabled: { opacity: 0.45 },
})
