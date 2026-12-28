import { useEffect, useState, type CSSProperties, type JSX } from 'react'
import { Check, Minus, Plus } from 'lucide-react'
import { useT } from '../../../contexts/LocaleContext'
import { addToast } from '../../../stores/toastStore'
import { useUIStore } from '../../../stores/uiStore'
import { applyTheme, useDocumentThemeMode, type ThemeMode } from '../../../utils/theme'
import {
  applyThemeSeeds,
  applyCodeFontSize,
  applyComposerEffects,
  applyComposerTyping,
  applyPointerCursors,
  applyReduceMotion,
  applyTranslucentSidebar,
  applyWelcomeBackdrop
} from '../../../utils/appearance'
import {
  CODE_FONT_SIZE_MAX,
  CODE_FONT_SIZE_MIN,
  DEFAULT_APPEARANCE,
  DEFAULT_CODE_FONT_SIZE,
  UI_FONT_SIZE_MAX,
  UI_FONT_SIZE_MIN,
  interfaceZoomToUiFontPx,
  normalizeAccentHex,
  resolveAppearanceSettings,
  uiFontPxToInterfaceZoom,
  type AppearanceSettings,
  COMPOSER_TYPING_EFFECTS,
  type ComposerEffectsMode,
  type ComposerTypingEffect,
  type DiffMarkerMode,
  type ReduceMotionMode
} from '../../../../shared/appearance'
import {
  CONTRAST_MAX,
  CONTRAST_MIN,
  DEFAULT_SEEDS,
  type ThemeSeedOverrides,
  type ThemeVariant
} from '../../../../shared/themeSeed'
import { DesktopPluginSurface } from '../../desktopPlugins/DesktopPluginSurface'
import { SettingsPanelShell } from '../SettingsPanelShell'
import { SettingsGroup, SettingsRow } from '../SettingsGroup'
import { SegmentedControl } from '../ui/SegmentedControl'
import { SettingsSelect } from '../ui/SettingsSelect'
import { PillSwitch } from '../../ui/PillSwitch'
import { IconButton } from '../../ui/IconButton'
import { ActionTooltip } from '../../ui/ActionTooltip'
import { AppearancePreview } from './AppearancePreview'
import { requestColorPickerDialog } from '../../ui/ColorPickerDialog'

interface ColorPreset {
  hex: string
  name: string
}

/** Distinct alternative accents. The brand default is offered separately as "Default" (no override). */
const ACCENT_PRESETS: ColorPreset[] = [
  { hex: '#2f81f7', name: 'blue' },
  { hex: '#3e8c64', name: 'green' },
  { hex: '#c9821f', name: 'orange' },
  { hex: '#8b5cf6', name: 'purple' },
  { hex: '#e0566f', name: 'red' },
  { hex: '#5b6b86', name: 'slate' }
]

/** Backgrounds near each variant's default, so a pick reads as a tint rather than a new theme. */
const SURFACE_PRESETS: Record<ThemeVariant, ColorPreset[]> = {
  dark: [
    { hex: '#000000', name: 'black' },
    { hex: '#16191d', name: 'slate' },
    { hex: '#1a1613', name: 'cocoa' },
    { hex: '#101614', name: 'forest' }
  ],
  light: [
    { hex: '#faf8f4', name: 'ivory' },
    { hex: '#f6f8fb', name: 'mist' },
    { hex: '#f7f4ec', name: 'sand' },
    { hex: '#f4f7f4', name: 'sage' }
  ]
}

/** The contrast control moves in steps this size; the range itself is 0-100. */
const CONTRAST_STEP = 5

export function AppearancePanel(): JSX.Element {
  const t = useT()
  const setDiffMarkers = useUIStore((s) => s.setDiffMarkers)
  // The editor writes to the variant currently on screen, so its swatches show what a pick does.
  const variant: ThemeVariant = useDocumentThemeMode() === 'dark' ? 'dark' : 'light'
  const [appearance, setAppearance] = useState<AppearanceSettings>(DEFAULT_APPEARANCE)

  useEffect(() => {
    let cancelled = false
    void window.api.settings
      .get()
      .then((settings) => {
        if (!cancelled) setAppearance(resolveAppearanceSettings(settings))
      })
      .catch(() => {
        // Non-fatal: keep defaults.
      })
    return () => {
      cancelled = true
    }
  }, [])

  async function persist(patch: Record<string, unknown>): Promise<void> {
    try {
      await window.api.settings.set(patch)
    } catch (err) {
      addToast(
        t('settings.saveFailed', { error: err instanceof Error ? err.message : String(err) }),
        'error'
      )
    }
  }

  function handleThemeMode(mode: ThemeMode): void {
    setAppearance((prev) => ({ ...prev, themeMode: mode }))
    applyTheme(mode)
    void persist({ theme: mode })
  }

  function handleAccent(hex: string | null): void {
    const normalized = hex ? normalizeAccentHex(hex) : null
    setAppearance((prev) => ({ ...prev, accent: normalized }))
    applyThemeSeeds(normalized, appearance.themeSeeds)
    // Empty string clears the override on the main side (undefined would be dropped by JSON).
    void persist({ accent: normalized ?? '' })
  }

  /** Background and contrast belong to the variant on screen; the accent is shared by both. */
  function handleSeed(next: ThemeSeedOverrides): void {
    const seeds = { ...appearance.themeSeeds, [variant]: next }
    setAppearance((prev) => ({ ...prev, themeSeeds: seeds }))
    applyThemeSeeds(appearance.accent, seeds)
    void persist({ themeSeeds: seeds })
  }

  function handleSurface(hex: string | null): void {
    const normalized = hex ? normalizeAccentHex(hex) : null
    const { surface: _dropped, ...rest } = seed
    handleSeed(normalized ? { ...rest, surface: normalized } : rest)
  }

  async function chooseAccent(): Promise<void> {
    const request = requestColorPickerDialog({
      title: t('settings.appearance.accent.pickerTitle'),
      description: t('settings.appearance.accent.hint'),
      initialColor: appearance.accent ?? DEFAULT_SEEDS[variant].accent,
      allowReset: true,
      defaultColor: DEFAULT_SEEDS[variant].accent
    })
    const result = await request.result
    if (result.kind === 'select') handleAccent(result.color)
    else if (result.kind === 'reset') handleAccent(null)
  }

  async function chooseSurface(): Promise<void> {
    const request = requestColorPickerDialog({
      title: t('settings.appearance.surface.pickerTitle'),
      description: t('settings.appearance.surface.hint'),
      initialColor: seed.surface ?? DEFAULT_SEEDS[variant].surface,
      allowReset: true,
      defaultColor: DEFAULT_SEEDS[variant].surface
    })
    const result = await request.result
    if (result.kind === 'select') handleSurface(result.color)
    else if (result.kind === 'reset') handleSurface(null)
  }

  function handleContrast(next: number): void {
    const clamped = Math.min(CONTRAST_MAX, Math.max(CONTRAST_MIN, next))
    handleSeed({ ...seed, contrast: clamped })
  }

  function handleCodeFontSize(next: number): void {
    const clamped = Math.min(CODE_FONT_SIZE_MAX, Math.max(CODE_FONT_SIZE_MIN, next))
    setAppearance((prev) => ({ ...prev, codeFontSize: clamped }))
    applyCodeFontSize(clamped)
    void persist({ codeFontSize: clamped })
  }

  function handleDiffMarkers(mode: DiffMarkerMode): void {
    setAppearance((prev) => ({ ...prev, diffMarkers: mode }))
    setDiffMarkers(mode)
    void persist({ diffMarkers: mode })
  }

  function handleReduceMotion(mode: ReduceMotionMode): void {
    setAppearance((prev) => ({ ...prev, reduceMotion: mode }))
    applyReduceMotion(mode)
    void persist({ reduceMotion: mode })
  }

  function handleComposerEffects(mode: ComposerEffectsMode): void {
    setAppearance((prev) => ({ ...prev, composerEffects: mode }))
    applyComposerEffects(mode)
    void persist({ composerEffects: mode })
  }

  function handleComposerTyping(effect: ComposerTypingEffect): void {
    setAppearance((prev) => ({ ...prev, composerTyping: effect }))
    applyComposerTyping(effect)
    void persist({ composerTyping: effect })
  }

  function handleWelcomeBackdrop(on: boolean): void {
    setAppearance((prev) => ({ ...prev, welcomeBackdrop: on }))
    applyWelcomeBackdrop(on)
    void persist({ welcomeBackdrop: on })
  }

  function handlePointerCursors(on: boolean): void {
    setAppearance((prev) => ({ ...prev, pointerCursors: on }))
    applyPointerCursors(on)
    void persist({ pointerCursors: on })
  }

  // The control reads as a UI font size in px but is applied as a whole-interface zoom anchored on
  // the 14px base, so each px step persists as the `px / 14` zoom factor (see shared/appearance.ts).
  function handleUiFontSize(nextPx: number): void {
    const clampedPx = Math.min(UI_FONT_SIZE_MAX, Math.max(UI_FONT_SIZE_MIN, nextPx))
    const zoom = uiFontPxToInterfaceZoom(clampedPx)
    setAppearance((prev) => ({ ...prev, interfaceZoom: zoom }))
    window.api.window.setZoomFactor(zoom)
    void persist({ interfaceZoom: zoom })
  }

  function handleTranslucentSidebar(on: boolean): void {
    setAppearance((prev) => ({ ...prev, translucentSidebar: on }))
    applyTranslucentSidebar(on)
    void persist({ translucentSidebar: on })
  }

  const accentLower = appearance.accent?.toLowerCase() ?? null
  const isCustomAccent = accentLower !== null && !ACCENT_PRESETS.some((preset) => preset.hex === accentLower)
  const seed = appearance.themeSeeds[variant]
  const surfaceLower = seed.surface?.toLowerCase() ?? null
  const isCustomSurface = surfaceLower !== null && !SURFACE_PRESETS[variant].some((preset) => preset.hex === surfaceLower)
  const contrast = seed.contrast ?? DEFAULT_SEEDS[variant].contrast
  const codeSize = appearance.codeFontSize ?? DEFAULT_CODE_FONT_SIZE
  const uiFontPx = interfaceZoomToUiFontPx(appearance.interfaceZoom)

  return (
    <SettingsPanelShell title={t('settings.tab.appearance')} description={t('settings.appearance.description')}>
      <div style={themeCardsRowStyle}>
        <ThemeModeCard
          kind="system"
          label={t('settings.appearance.mode.system')}
          selected={appearance.themeMode === 'system'}
          onSelect={() => handleThemeMode('system')}
        />
        <ThemeModeCard
          kind="light"
          label={t('settings.appearance.mode.light')}
          selected={appearance.themeMode === 'light'}
          onSelect={() => handleThemeMode('light')}
        />
        <ThemeModeCard
          kind="dark"
          label={t('settings.appearance.mode.dark')}
          selected={appearance.themeMode === 'dark'}
          onSelect={() => handleThemeMode('dark')}
        />
      </div>

      <AppearancePreview accent={appearance.accent ?? DEFAULT_SEEDS[variant].accent} codeFontSize={codeSize} />

      <SettingsGroup title={t('settings.appearance.group.colors')}>
        <SettingsRow
          label={t('settings.appearance.accent.label')}
          description={t('settings.appearance.accent.hint')}
          control={
            <div role="group" aria-label={t('settings.appearance.accent.label')} style={swatchesRowStyle}>
              <ColorSwatch
                label={t('settings.appearance.accent.default')}
                color={DEFAULT_SEEDS[variant].accent}
                selected={appearance.accent === null}
                onSelect={() => handleAccent(null)}
              />
              {ACCENT_PRESETS.map((preset) => (
                <ColorSwatch
                  key={preset.hex}
                  label={t(`settings.appearance.accent.color.${preset.name}`)}
                  color={preset.hex}
                  selected={accentLower === preset.hex}
                  onSelect={() => handleAccent(preset.hex)}
                />
              ))}
              <CustomColorSwatch
                label={t('settings.appearance.accent.custom')}
                customColor={isCustomAccent ? appearance.accent : null}
                onChoose={() => void chooseAccent()}
              />
              <span style={hexLabelStyle}>{(appearance.accent ?? '').toUpperCase() || t('settings.appearance.accent.default')}</span>
            </div>
          }
        />
        <SettingsRow
          label={t('settings.appearance.surface.label')}
          description={t('settings.appearance.surface.hint')}
          control={
            <div role="group" aria-label={t('settings.appearance.surface.label')} style={swatchesRowStyle}>
              <ColorSwatch
                label={t('settings.appearance.surface.default')}
                color={DEFAULT_SEEDS[variant].surface}
                selected={seed.surface === undefined}
                onSelect={() => handleSurface(null)}
              />
              {SURFACE_PRESETS[variant].map((preset) => (
                <ColorSwatch
                  key={preset.hex}
                  label={t(`settings.appearance.surface.color.${preset.name}`)}
                  color={preset.hex}
                  selected={surfaceLower === preset.hex}
                  onSelect={() => handleSurface(preset.hex)}
                />
              ))}
              <CustomColorSwatch
                label={t('settings.appearance.surface.custom')}
                customColor={isCustomSurface ? seed.surface ?? null : null}
                onChoose={() => void chooseSurface()}
              />
              <span style={hexLabelStyle}>
                {(seed.surface ?? '').toUpperCase() || t('settings.appearance.surface.default')}
              </span>
            </div>
          }
        />
        <SettingsRow
          label={t('settings.appearance.contrast.label')}
          description={t('settings.appearance.contrast.hint')}
          control={
            <div style={stepperStyle}>
              <IconButton label={t('settings.appearance.contrast.decrease')} tooltipLabel={t('settings.appearance.contrast.decrease')} disabled={contrast <= CONTRAST_MIN} onClick={() => handleContrast(contrast - CONTRAST_STEP)} icon={<Minus size={14} aria-hidden />} />
              <span style={stepperValueStyle}>{contrast}</span>
              <IconButton label={t('settings.appearance.contrast.increase')} tooltipLabel={t('settings.appearance.contrast.increase')} disabled={contrast >= CONTRAST_MAX} onClick={() => handleContrast(contrast + CONTRAST_STEP)} icon={<Plus size={14} aria-hidden />} />
            </div>
          }
        />
      </SettingsGroup>

      <DesktopPluginSurface
        name="settings.appearance.theme"
        context={{ section: 'appearance', title: t('settings.tab.appearance') }}
      />

      <SettingsGroup title={t('settings.appearance.group.interface')}>
        <SettingsRow
          label={t('settings.appearance.interfaceZoom.label')}
          description={t('settings.appearance.interfaceZoom.hint')}
          control={
            <div style={stepperStyle}>
              <IconButton label={t('settings.appearance.interfaceZoom.decrease')} tooltipLabel={t('settings.appearance.interfaceZoom.decrease')} disabled={uiFontPx <= UI_FONT_SIZE_MIN} onClick={() => handleUiFontSize(uiFontPx - 1)} icon={<Minus size={14} aria-hidden />} />
              <span style={stepperValueStyle}>{uiFontPx}px</span>
              <IconButton label={t('settings.appearance.interfaceZoom.increase')} tooltipLabel={t('settings.appearance.interfaceZoom.increase')} disabled={uiFontPx >= UI_FONT_SIZE_MAX} onClick={() => handleUiFontSize(uiFontPx + 1)} icon={<Plus size={14} aria-hidden />} />
            </div>
          }
        />
        <SettingsRow
          label={t('settings.appearance.translucentSidebar.label')}
          description={t('settings.appearance.translucentSidebar.hint')}
          control={
            <PillSwitch
              checked={appearance.translucentSidebar}
              aria-label={t('settings.appearance.translucentSidebar.label')}
              onChange={handleTranslucentSidebar}
            />
          }
        />
      </SettingsGroup>

      <SettingsGroup title={t('settings.appearance.group.code')}>
        <SettingsRow
          label={t('settings.appearance.codeFontSize.label')}
          description={t('settings.appearance.codeFontSize.hint')}
          control={
            <div style={stepperStyle}>
            <IconButton label={t('settings.appearance.codeFontSize.decrease')} tooltipLabel={t('settings.appearance.codeFontSize.decrease')} disabled={codeSize <= CODE_FONT_SIZE_MIN} onClick={() => handleCodeFontSize(codeSize - 1)} icon={<Minus size={14} aria-hidden />} />
            <span style={stepperValueStyle}>{codeSize}px</span>
            <IconButton label={t('settings.appearance.codeFontSize.increase')} tooltipLabel={t('settings.appearance.codeFontSize.increase')} disabled={codeSize >= CODE_FONT_SIZE_MAX} onClick={() => handleCodeFontSize(codeSize + 1)} icon={<Plus size={14} aria-hidden />} />
            </div>
          }
        />
        <SettingsRow
          label={t('settings.appearance.diffMarkers.label')}
          description={t('settings.appearance.diffMarkers.hint')}
          control={
            <SegmentedControl<DiffMarkerMode>
              ariaLabel={t('settings.appearance.diffMarkers.label')}
              value={appearance.diffMarkers}
              onChange={handleDiffMarkers}
              options={[
                { value: 'color', label: t('settings.appearance.diffMarkers.color') },
                { value: 'sign', label: t('settings.appearance.diffMarkers.sign') }
              ]}
            />
          }
        />
      </SettingsGroup>

      <SettingsGroup title={t('settings.appearance.group.motion')}>
        <SettingsRow
          label={t('settings.appearance.reduceMotion.label')}
          description={t('settings.appearance.reduceMotion.hint')}
          control={
            <SegmentedControl<ReduceMotionMode>
              ariaLabel={t('settings.appearance.reduceMotion.label')}
              value={appearance.reduceMotion}
              onChange={handleReduceMotion}
              options={[
                { value: 'system', label: t('settings.appearance.reduceMotion.system') },
                { value: 'on', label: t('settings.appearance.reduceMotion.on') },
                { value: 'off', label: t('settings.appearance.reduceMotion.off') }
              ]}
            />
          }
        />
        <SettingsRow
          label={t('settings.appearance.composerEffects.label')}
          description={t('settings.appearance.composerEffects.hint')}
          control={
            <SegmentedControl<ComposerEffectsMode>
              ariaLabel={t('settings.appearance.composerEffects.label')}
              value={appearance.composerEffects}
              onChange={handleComposerEffects}
              options={[
                { value: 'colorful', label: t('settings.appearance.composerEffects.colorful') },
                { value: 'plain', label: t('settings.appearance.composerEffects.plain') }
              ]}
            />
          }
        />
        <SettingsRow
          label={t('settings.appearance.composerTyping.label')}
          description={t('settings.appearance.composerTyping.hint')}
          control={
            <SettingsSelect<ComposerTypingEffect>
              id="settings-composer-typing"
              value={appearance.composerTyping}
              disabled={appearance.composerEffects === 'plain'}
              ariaLabel={t('settings.appearance.composerTyping.label')}
              onValueChange={handleComposerTyping}
              options={COMPOSER_TYPING_EFFECTS.map((effect) => ({
                value: effect,
                label: t(`settings.appearance.composerTyping.${effect}.label`),
                description: t(`settings.appearance.composerTyping.${effect}.description`)
              }))}
            />
          }
        />
        <SettingsRow
          label={t('settings.appearance.welcomeBackdrop.label')}
          description={t('settings.appearance.welcomeBackdrop.hint')}
          control={
            <PillSwitch
              checked={appearance.welcomeBackdrop}
              aria-label={t('settings.appearance.welcomeBackdrop.label')}
              onChange={handleWelcomeBackdrop}
            />
          }
        />
        <SettingsRow
          label={t('settings.appearance.pointerCursors.label')}
          description={t('settings.appearance.pointerCursors.hint')}
          control={
            <PillSwitch
              checked={appearance.pointerCursors}
              aria-label={t('settings.appearance.pointerCursors.label')}
              onChange={handlePointerCursors}
            />
          }
        />
      </SettingsGroup>
    </SettingsPanelShell>
  )
}

function ThemeModeCard({
  kind,
  label,
  selected,
  onSelect
}: {
  kind: 'system' | 'light' | 'dark'
  label: string
  selected: boolean
  onSelect: () => void
}): JSX.Element {
  return (
    <button type="button" aria-pressed={selected} onClick={onSelect} style={themeCardStyle}>
      <span aria-hidden style={themeThumbStyle}>
        <span style={themeArtStyle}>
          {kind === 'system' ? (
            <>
              <ThemeMock tone="light" half />
              <ThemeMock tone="dark" half />
            </>
          ) : (
            <ThemeMock tone={kind} />
          )}
        </span>
        <span style={themeRingStyle(selected)} />
      </span>
      <span style={themeCapStyle(selected)}>{label}</span>
    </button>
  )
}

const THEME_MOCK_COLORS = {
  light: { desk: '#f4f4f4', window: '#ffffff', side: '#f7f7f7', line: 'rgba(0, 0, 0, 0.1)' },
  dark: { desk: '#262626', window: '#0d0d0d', side: '#3a3a3a', line: 'rgba(255, 255, 255, 0.2)' }
}

function ThemeMock({ tone, half = false }: { tone: 'light' | 'dark'; half?: boolean }): JSX.Element {
  const colors = THEME_MOCK_COLORS[tone]
  const bar = (width: string, color: string, alignSelf = 'flex-start'): JSX.Element => (
    <span style={{ width, height: 4, borderRadius: 2, background: color, alignSelf }} />
  )
  return (
    <span style={{ position: 'relative', flex: 1, overflow: 'hidden', background: colors.desk }}>
      <span style={{ ...themeMockWindowStyle, right: half ? 'calc(-100% + 14px)' : 14, background: colors.window, borderColor: colors.line }}>
        <span style={{ width: '22%', background: colors.side }} />
        <span style={themeMockChatStyle}>
          {bar('46%', 'var(--accent)', 'flex-end')}
          {bar('62%', colors.line)}
          {bar('40%', colors.line)}
          <span style={{ height: 11, marginTop: 'auto', borderRadius: 6, border: `1px solid ${colors.line}` }} />
        </span>
      </span>
    </span>
  )
}

function ColorSwatch({
  label,
  color,
  selected,
  onSelect
}: {
  label: string
  color: string
  selected: boolean
  onSelect: () => void
}): JSX.Element {
  return (
    <ActionTooltip label={label}>
      <button
        type="button"
        aria-label={label}
        aria-pressed={selected}
        onClick={onSelect}
        style={swatchStyle(color, selected)}
      />
    </ActionTooltip>
  )
}

function CustomColorSwatch({
  label,
  customColor,
  onChoose
}: {
  label: string
  customColor: string | null
  onChoose: () => void
}): JSX.Element {
  return (
    <ActionTooltip label={label}>
      <button type="button" aria-label={label} onClick={onChoose} style={customSwatchStyle(customColor)}>
        {customColor ? <Check size={13} strokeWidth={3} color="#fff" aria-hidden /> : <Plus size={13} strokeWidth={2} aria-hidden />}
      </button>
    </ActionTooltip>
  )
}

const themeCardsRowStyle: CSSProperties = { display: 'flex', gap: 12, width: '100%' }

const themeCardStyle: CSSProperties = {
  flex: 1,
  display: 'flex',
  flexDirection: 'column',
  gap: 8,
  padding: 0,
  border: 'none',
  background: 'transparent'
}

const themeThumbStyle: CSSProperties = { position: 'relative', height: 96 }

// Ends under the middle of the ring, so no light edge shows around the rounded corners.
const themeArtStyle: CSSProperties = {
  position: 'absolute',
  inset: 1,
  display: 'flex',
  borderRadius: 9,
  overflow: 'hidden'
}

function themeRingStyle(selected: boolean): CSSProperties {
  return {
    position: 'absolute',
    inset: 0,
    borderRadius: 10,
    border: `2px solid ${selected ? 'var(--accent)' : 'var(--border-default)'}`,
    transition: 'border-color 140ms ease'
  }
}

const themeMockWindowStyle: CSSProperties = {
  position: 'absolute',
  inset: 14,
  display: 'flex',
  borderRadius: 6,
  borderWidth: 1,
  borderStyle: 'solid',
  overflow: 'hidden',
  boxShadow: '0 4px 10px rgba(0, 0, 0, 0.08)'
}

const themeMockChatStyle: CSSProperties = {
  flex: 1,
  display: 'flex',
  flexDirection: 'column',
  gap: 5,
  padding: 8
}

function themeCapStyle(selected: boolean): CSSProperties {
  return {
    display: 'flex',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 5,
    fontSize: 12.5,
    fontWeight: selected ? 600 : 400,
    color: selected ? 'var(--text-primary)' : 'var(--text-secondary)'
  }
}

const swatchesRowStyle: CSSProperties = {
  position: 'relative',
  display: 'flex',
  alignItems: 'center',
  gap: 9,
  flexWrap: 'wrap'
}

function swatchStyle(color: string, selected: boolean): CSSProperties {
  return {
    position: 'relative',
    width: 24,
    height: 24,
    borderRadius: 999,
    padding: 0,
    background: color,
    border: '2px solid transparent',
    boxShadow: selected
      ? '0 0 0 2px var(--bg-secondary), 0 0 0 3.5px var(--accent)'
      : 'inset 0 0 0 1px color-mix(in srgb, #000 14%, transparent)'
  }
}

function customSwatchStyle(customColor: string | null): CSSProperties {
  return {
    display: 'inline-flex',
    alignItems: 'center',
    justifyContent: 'center',
    width: 24,
    height: 24,
    borderRadius: 999,
    padding: 0,
    background: customColor ?? 'var(--bg-tertiary)',
    color: 'var(--text-secondary)',
    border: '2px solid transparent',
    boxShadow: customColor
      ? '0 0 0 2px var(--bg-secondary), 0 0 0 3.5px var(--accent)'
      : 'inset 0 0 0 1px var(--border-default)'
  }
}

const hexLabelStyle: CSSProperties = {
  fontFamily: 'var(--font-mono)',
  fontSize: 11.5,
  color: 'var(--text-secondary)',
  padding: '4px 8px',
  borderRadius: 6,
  background: 'var(--bg-tertiary)',
  border: '1px solid var(--border-default)'
}

const stepperStyle: CSSProperties = {
  display: 'inline-flex',
  alignItems: 'center',
  gap: 2
}

const stepperValueStyle: CSSProperties = {
  minWidth: 52,
  textAlign: 'center',
  fontSize: 13,
  fontFamily: 'var(--font-mono)',
  color: 'var(--text-primary)'
}
