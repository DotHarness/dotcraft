import { useState, type FocusEvent, type JSX, type KeyboardEvent } from 'react'
import { useT } from '../../../../contexts/LocaleContext'
import { useConfigSetting } from '../../../../stores/configStore'
import { SecretInput } from '../../../channels/FormShared'
import { SettingsRow } from '../../SettingsGroup'
import { isSecretStored } from './webSearchModel'
import styles from './WebSearchSettingsGroup.module.css'

interface Props {
  provider: 'Exa' | 'DeepSeek' | 'Keenable' | 'TinySearch' | 'Automatio'
  optional?: boolean
}

export function WebSearchApiKeyRow({ provider, optional = false }: Props): JSX.Element {
  const t = useT()
  const setting = useConfigSetting(`Tools.Web.${provider}ApiKey`, (error) =>
    t('settings.llm.webSearch.saveFailed', { error })
  )
  const stored = isSecretStored(setting.value)
  const [draft, setDraft] = useState('')
  const id = `settings-web-search-${provider.toLowerCase()}-key`
  const commit = (): void => {
    const key = draft.trim()
    setDraft('')
    if (key) void setting.set(key)
  }
  const blur = (event: FocusEvent<HTMLDivElement>): void => {
    if (!event.currentTarget.contains(event.relatedTarget as Node | null))
      commit()
  }
  const keyDown = (event: KeyboardEvent<HTMLDivElement>): void => {
    if (event.key === 'Enter') commit()
    else if (event.key === 'Escape') setDraft('')
  }
  return (
    <SettingsRow
      label={
        provider === 'Exa'
          ? t('settings.llm.webSearch.exaKey')
          : provider === 'Keenable'
            ? t('settings.llm.webSearch.keenableKey')
            : provider === 'TinySearch'
              ? t('settings.llm.webSearch.tinySearchKey')
              : provider === 'Automatio'
                ? t('settings.llm.webSearch.automatioKey')
                : t('settings.llm.webSearch.deepSeekKey')
      }
      description={
        provider === 'DeepSeek'
          ? t('settings.llm.webSearch.deepSeekKeyHint')
          : provider === 'Keenable'
            ? stored ? undefined : t('settings.llm.webSearch.keenableKeyHint')
            : provider === 'TinySearch'
              ? t('settings.llm.webSearch.tinySearchKeyHint')
              : provider === 'Automatio'
                ? t('settings.llm.webSearch.automatioKeyHint')
                : optional
                  ? t('settings.llm.webSearch.exaKeyAutoHint')
                  : stored ? undefined : t('settings.llm.webSearch.exaKeyHint')
      }
      htmlFor={id}
      control={
        <div className={styles.control} onBlur={blur} onKeyDown={keyDown}>
          <SecretInput
            id={id}
            value={draft}
            saved={stored}
            onClear={() => void setting.set(null)}
            placeholder={t('settings.llm.webSearch.exaKeyPlaceholder')}
            disabled={setting.pending}
            onChange={setDraft}
            mono
          />
        </div>
      }
    />
  )
}
