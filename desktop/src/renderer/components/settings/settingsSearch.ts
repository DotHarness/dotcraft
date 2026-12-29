import type { MessageKey } from '../../../shared/locales'
import type { SettingsTab } from '../../types/settings'
import type { SettingsTabDefinition } from './settingsTabs'

export interface SettingsSearchEntry {
  id: string
  tab: SettingsTab
  label: string
  panelLabel: string
  group: SettingsTabDefinition['group']
  icon: SettingsTabDefinition['icon']
  revealLabel?: string
}

type IndexedSettingsEntry = SettingsSearchEntry & { keywords: string }

interface SectionEntry {
  panel: SettingsTab
  key: MessageKey
  keywords?: string
}

const SECTION_ENTRIES: SectionEntry[] = [
  { panel: 'general', key: 'settings.language', keywords: 'locale' },
  { panel: 'general', key: 'settings.general.startScreen', keywords: 'startup launch reopen last session' },
  { panel: 'general', key: 'settings.notifications.title' },
  { panel: 'general', key: 'settings.group.composer', keywords: 'follow up interrupt' },
  { panel: 'general', key: 'settings.general.showInMenuBar', keywords: 'tray' },
  { panel: 'general', key: 'settings.general.autoInstallUpdates', keywords: 'update upgrade version' },
  { panel: 'general', key: 'settings.personalization.showThinkingContent', keywords: 'reasoning' },
  { panel: 'general', key: 'settings.general.featureTips', keywords: 'guides onboarding' },
  { panel: 'general', key: 'settings.personalization.promptSuggestions' },
  { panel: 'general', key: 'settings.general.reasoningLevels', keywords: 'effort intelligence ultra max' },
  { panel: 'general', key: 'settings.general.persistentMode', keywords: 'reasoning effort long running' },
  { panel: 'general', key: 'settings.general.tokenHud', keywords: 'usage speed cache cost readout' },
  { panel: 'general', key: 'settings.group.agent', keywords: 'permissions approval code mode skills' },
  { panel: 'general', key: 'settings.permissions.workspaceDefault.label', keywords: 'approval permissions full access' },
  { panel: 'general', key: 'settings.codeMode.label', keywords: 'tools' },
  { panel: 'general', key: 'settings.autoCompactWindow.label', keywords: 'context compaction window tokens' },
  { panel: 'general', key: 'settings.personalization.sharedSkills', keywords: 'skills' },
  { panel: 'general', key: 'autoFix.label', keywords: 'pull request pr ci review' },
  { panel: 'appearance', key: 'settings.appearance.mode.label', keywords: 'theme dark light' },
  { panel: 'appearance', key: 'settings.appearance.accent.label', keywords: 'color' },
  { panel: 'appearance', key: 'settings.appearance.contrast.label' },
  { panel: 'voice', key: 'settings.voice.microphone.title', keywords: 'microphone' },
  { panel: 'voice', key: 'settings.voice.models.title', keywords: 'whisper' },
  { panel: 'voice', key: 'settings.voice.liveTranscription.label', keywords: 'dictation transcript' },
  { panel: 'personalization', key: 'settings.personalization.group.memory' },
  { panel: 'sourceControl', key: 'settings.sourceControl.provider.label', keywords: 'git perforce' },
  { panel: 'hooks', key: 'settings.hooks.pluginTrust.title' }
]

export function buildSettingsSearchEntries(
  tabs: SettingsTabDefinition[],
  t: (key: MessageKey) => string
): IndexedSettingsEntry[] {
  const entries: IndexedSettingsEntry[] = tabs.map((tab) => ({
    id: tab.id,
    tab: tab.id,
    label: tab.label,
    panelLabel: tab.label,
    group: tab.group,
    icon: tab.icon,
    keywords: ''
  }))
  for (const section of SECTION_ENTRIES) {
    const panel = tabs.find((tab) => tab.id === section.panel)
    if (!panel) continue
    const label = t(section.key)
    entries.push({
      id: `${panel.id}:${section.key}`,
      tab: panel.id,
      label,
      panelLabel: panel.label,
      group: panel.group,
      icon: panel.icon,
      keywords: section.keywords ?? '',
      revealLabel: label
    })
  }
  return entries
}

export function filterSettingsSearchEntries<T extends { label: string; keywords: string }>(
  entries: T[],
  query: string
): T[] {
  const needle = query.trim().toLowerCase()
  if (!needle) return []
  return entries.filter((entry) => `${entry.label} ${entry.keywords}`.toLowerCase().includes(needle))
}

const REVEAL_ATTEMPTS = 60
const LANDED_MS = 2050

let clearLanded: (() => void) | null = null

function markLanded(label: HTMLElement): void {
  clearLanded?.()
  const row = label.closest<HTMLElement>('.dc-settings-row')
  label.classList.add('dc-settings-landed-label')
  row?.classList.add('dc-settings-landed-row')
  const timer = window.setTimeout(() => clearLanded?.(), LANDED_MS)
  clearLanded = () => {
    window.clearTimeout(timer)
    label.classList.remove('dc-settings-landed-label')
    row?.classList.remove('dc-settings-landed-row')
    clearLanded = null
  }
}

export function revealSettingsLabel(label: string, attempt = 0): void {
  const target = [...document.querySelectorAll<HTMLElement>('[data-settings-label]')]
    .find((element) => element.textContent === label)
  if (target) {
    target.scrollIntoView({ block: 'center' })
    window.requestAnimationFrame(() => markLanded(target))
    return
  }
  if (attempt < REVEAL_ATTEMPTS) {
    window.requestAnimationFrame(() => revealSettingsLabel(label, attempt + 1))
  }
}
