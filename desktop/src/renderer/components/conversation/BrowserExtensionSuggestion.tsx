import { useEffect, useState, type JSX } from 'react'
import type { BrowserFamily } from '../../../shared/chromeSetup'
import { useT } from '../../contexts/LocaleContext'
import { findPluginEntry, usePluginStore } from '../../stores/pluginStore'
import type { ConversationTurn } from '../../types/conversation'
import { BROWSER_MENTION_NAMES } from '../../utils/browserMentions'
import { computerUseBrowserFamily } from '../../utils/nodeReplToolDisplay'
import { BrowserExtensionCard } from '../browserExtension/BrowserExtensionCard'
import { useFreshBrowserSetup } from '../browserExtension/useFreshBrowserSetup'
import { useChromeSetup } from '../settings/panels/computerUse/useChromeSetup'
import styles from './BrowserExtensionSuggestion.module.css'

const DAY_MS = 24 * 60 * 60 * 1000
const SHOWN_MUTE_MS = DAY_MS
const DISMISSED_MUTE_MS = 7 * DAY_MS

/** The turn holding the current suggestion, so it survives the mute it started. */
let suggestedTurnId: string | null = null

function mute(durationMs: number): void {
  void window.api.settings.set({ browserExtensionSuggestionMutedUntil: Date.now() + durationMs }).catch(() => {})
}

export function TurnBrowserExtensionSuggestion({ turn, leadingTurns }: { turn: ConversationTurn; leadingTurns: readonly ConversationTurn[] }): JSX.Element | null {
  const family = computerUseBrowserFamily([...leadingTurns, turn].flatMap((member) => member.items))
  const pluginReady = usePluginStore((s) => {
    const plugin = findPluginEntry(s.plugins, 'browser')
    return plugin?.installed === true && plugin.enabled
  })
  return family && pluginReady ? <Suggestion key={turn.id} turnId={turn.id} family={family} /> : null
}

function Suggestion({ turnId, family }: { turnId: string; family: BrowserFamily }): JSX.Element | null {
  const setup = useChromeSetup()
  const [allowed, setAllowed] = useState(suggestedTurnId === turnId)
  const status = useFreshBrowserSetup(allowed)?.[family]

  useEffect(() => {
    if (suggestedTurnId === turnId) return
    let current = true
    void window.api.settings.get().then((settings) => {
      if (current && Date.now() >= (settings.browserExtensionSuggestionMutedUntil ?? 0)) setAllowed(true)
    }).catch(() => {})
    return () => { current = false }
  }, [turnId])

  const visible = status?.installed.ok === true && status.extension.code === 'extensionMissing'
  useEffect(() => {
    if (!visible || suggestedTurnId === turnId) return
    suggestedTurnId = turnId
    mute(SHOWN_MUTE_MS)
  }, [turnId, visible])

  if (!visible) return null
  const close = (): void => {
    suggestedTurnId = null
    setAllowed(false)
  }
  return (
    <BrowserExtensionSuggestionCard
      family={family}
      busy={setup.busy !== null}
      onInstall={() => { void setup.installExtension(family).then((opened) => { if (opened) close() }) }}
      onDismiss={() => {
        mute(DISMISSED_MUTE_MS)
        close()
      }}
    />
  )
}

export function BrowserExtensionSuggestionCard({ family, busy, onInstall, onDismiss }: {
  family: BrowserFamily
  busy?: boolean
  onInstall: () => void
  onDismiss: () => void
}): JSX.Element {
  const t = useT()
  return (
    <BrowserExtensionCard
      className={styles.card}
      family={family}
      title={t('browserExtensionSuggestion.title', { browser: BROWSER_MENTION_NAMES[family] })}
      description={t('browserExtensionSuggestion.description')}
      busy={busy}
      onInstall={onInstall}
      onDismiss={onDismiss}
    />
  )
}
