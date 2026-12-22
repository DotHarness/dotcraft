import { useEffect, useMemo, useState, type JSX } from 'react'
import { useT } from '../../../contexts/LocaleContext'
import { computeDiffHunks } from '../../../utils/diffHunks'
import { InlineDiffView } from '../../conversation/InlineDiffView'
import { Button } from '../../ui/Button'
import { Textarea } from '../../ui/Input'
import { SplitButton } from '../../ui/SplitButton'
import type { MemoryClient } from '../data/client'
import {
  settingEdit,
  settingEquals,
  validateSetting,
  type PolicyLayerKind,
  type PolicySetting,
  type PolicyState,
  type PolicyValues
} from './policy'
import { TypesEditor } from './TypesEditor'
import { usePolicyWrite } from './usePolicyWrite'
import styles from './policy.module.css'

function displayValue(setting: PolicySetting, values: PolicyValues, personal: string): string {
  if (setting === 'types') {
    return values.types.map((type) => `${type.name}${type.personal ? ` (${personal})` : ''}: ${type.description}`).join('\n')
  }
  return values[setting].replace(/\r\n/g, '\n').trim()
}

export function PolicySettingEditor({ client, state, setting, onClose, onChanged }: {
  client: MemoryClient
  state: PolicyState
  setting: PolicySetting
  onClose(): void
  onChanged(): void
}): JSX.Element {
  const t = useT()
  const { busy, write } = usePolicyWrite(client, onChanged)
  const [draft, setDraft] = useState<PolicyValues>(state.effective)
  // Edits and layer versions stay relative to what the page opened with, so a change saved elsewhere meanwhile
  // fails as a version conflict instead of being overwritten. After a conflict the reloaded state becomes the base.
  const [base, setBase] = useState<PolicyState>(state)
  const [rebase, setRebase] = useState(false)
  const [comparing, setComparing] = useState(false)
  useEffect(() => {
    if (!rebase || state === base) return
    setBase(state)
    setRebase(false)
  }, [rebase, state, base])

  const issue = useMemo(() => validateSetting(setting, draft[setting]), [draft, setting])
  const changed = !settingEquals(setting, draft[setting], base.effective[setting])
  const origin = state.origins[setting]
  const differsFromDefault = !settingEquals(setting, draft[setting], state.defaults[setting])
  const comparison = useMemo(() => {
    if (!comparing || !differsFromDefault) return null
    const personal = t('memory.policy.typePersonal')
    const before = displayValue(setting, state.defaults, personal)
    const after = displayValue(setting, draft, personal)
    const { hunks, additions, deletions } = computeDiffHunks(before, after)
    return {
      filePath: t('memory.policy.defaultVsDraft'), additions, deletions, diffHunks: hunks,
      status: 'written' as const, isNewFile: false, originalContent: before, currentContent: after
    }
  }, [comparing, differsFromDefault, draft, setting, state.defaults, t])

  const update = <S extends PolicySetting>(key: S, value: PolicyValues[S]): void => setDraft((previous) => ({ ...previous, [key]: value }))

  const save = async (layer: PolicyLayerKind): Promise<void> => {
    const outcome = await write(base.layers[layer], [settingEdit(setting, draft[setting])])
    if (outcome === 'saved') onClose()
    else if (outcome === 'conflict') setRebase(true)
  }
  const canSave = !busy && changed && issue == null

  const restore = async (): Promise<void> => {
    if (origin === 'default' || await write(state.layers[origin], [settingEdit(setting, null)]) === 'saved') onClose()
  }

  return (
    <>
      <div className={styles.editor}>
        {setting === 'types' ? (
          <TypesEditor types={draft.types} disabled={busy} onChange={(types) => update('types', types)} />
        ) : (
          <Textarea
            aria-label={t(`memory.policy.setting.${setting}` as const)}
            rows={14}
            disabled={busy}
            value={draft[setting]}
            onChange={(event) => update(setting, event.target.value)}
          />
        )}
        {issue ? <div className={styles.issue}>{t(`memory.policy.issue.${issue}` as const)}</div> : null}
      </div>

      {comparison ? <InlineDiffView diff={comparison} variant="embedded" presentation="body-only" /> : null}

      <div className={styles.footer}>
        {differsFromDefault ? (
          <Button variant="ghost" onClick={() => setComparing((value) => !value)}>
            {comparing ? t('memory.policy.hideComparison') : t('memory.policy.compare')}
          </Button>
        ) : null}
        {origin !== 'default' ? <Button variant="ghost" disabled={busy} onClick={() => void restore()}>{t('memory.policy.restore')}</Button> : null}
        <span className={styles.spacer} />
        <Button variant="ghost" disabled={busy} onClick={onClose}>{t('common.cancel')}</Button>
        {state.layers.workspace ? (
          <SplitButton
            label={t('memory.policy.save')}
            menuLabel={t('memory.policy.saveOptions')}
            disabled={!canSave}
            onClick={() => void save('user')}
            items={[{ key: 'workspace', label: t('memory.policy.saveToWorkspace'), onClick: () => void save('workspace') }]}
          />
        ) : (
          <Button variant="primary" loading={busy} disabled={!canSave} onClick={() => void save('user')}>{t('memory.policy.save')}</Button>
        )}
      </div>
    </>
  )
}
