import { useEffect, useId, useState, type JSX, type ReactNode } from 'react'
import { ExternalLink } from 'lucide-react'
import type { ProviderAuthLoginState } from '@dotcraft/sdk/contracts'
import { useT } from '../../../contexts/LocaleContext'
import { formatPlanName } from '../../../utils/chatgptPlan'
import { Button } from '../../ui/Button'
import { CopyButton } from '../../ui/CopyButton'
import { Input } from '../../ui/Input'
import { Select } from '../../ui/Select'
import { SettingsGroup, SettingsRow } from '../SettingsGroup'
import type { ProviderSignIn } from './useProviderSignIn'
import editorStyles from './ProviderEditor.module.css'
import styles from './ProviderSignIn.module.css'

export function ProviderAccountRow({ signIn, unavailable = false, disabled = false }: {
  signIn: ProviderSignIn
  unavailable?: boolean
  disabled?: boolean
}): JSX.Element {
  const t = useT()
  const { status, checking, busy } = signIn
  const signedIn = status?.isAuthenticated === true
  const account = status?.email?.trim() || status?.displayName?.trim() || t('settings.llm.signIn.signedIn')
  const plan = formatPlanName(status?.planType)
  return (
    <SettingsRow
      label={t('settings.llm.signIn.account')}
      description={
        <span role="status" aria-live="polite" className={styles.account}>
          {signedIn
            ? <><span>{account}</span>{plan && <span className={styles.plan}>{plan}</span>}</>
            : checking ? null : t(unavailable ? 'settings.llm.signIn.hintUnavailable' : 'settings.llm.providerNotSignedIn')}
        </span>
      }
      control={signedIn ? (
        <Button onClick={() => void signIn.signOut()} loading={busy} disabled={disabled}>
          {t('settings.llm.signIn.signOut')}
        </Button>
      ) : (
        <Button onClick={() => void signIn.signIn()} loading={busy || checking} disabled={disabled || unavailable}>
          {t('settings.llm.signIn.signIn')}
        </Button>
      )}
    />
  )
}

export function ProviderSignInStep({ signIn, name, mark }: {
  signIn: ProviderSignIn
  name: string
  mark: ReactNode
}): JSX.Element {
  const t = useT()
  const inputId = useId()
  const { login, page, answered, busy, error } = signIn
  const prompt = !answered && login?.promptId ? login.prompt ?? null : null
  const [value, setValue] = useState('')
  const answer = value || (prompt?.kind === 'select' ? prompt.choices?.[0]?.id ?? '' : '')
  const message = login?.event?.kind === 'info' || login?.event?.kind === 'progress' ? login.event.message : null
  const hint = answered || !page
    ? t('settings.llm.signIn.signingIn')
    : t(page.userCode
        ? 'settings.llm.signIn.hintDevice'
        : prompt?.kind === 'manual_code' ? 'settings.llm.signIn.hintCode' : 'settings.llm.signIn.hintPending')

  useEffect(() => setValue(''), [login?.promptId])

  return (
    <form
      className={editorStyles.editor}
      onSubmit={(event) => {
        event.preventDefault()
        if (prompt && answer && !busy) void signIn.answer(answer)
      }}
    >
      <SettingsGroup>
        <SettingsRow
          label={<span className={styles.title}>{mark}{t('settings.llm.signIn.title', { name })}</span>}
          description={<span role="status" aria-live="polite">{message || hint}</span>}
          control={page && !answered ? (
            <Button
              iconLeft={<ExternalLink size={14} aria-hidden="true" />}
              onClick={() => void window.api.shell.openExternal(page.url).catch(() => undefined)}
            >
              {t('settings.llm.signIn.openPage')}
            </Button>
          ) : undefined}
        />
        {page?.userCode && !answered && (
          <SettingsRow
            label={t('settings.llm.signIn.code')}
            control={
              <span className={styles.code}>
                <code className={styles.codeValue}>{page.userCode}</code>
                <CopyButton
                  getText={() => page.userCode ?? ''}
                  label={t('settings.llm.signIn.copyCode')}
                  copiedLabel={t('settings.llm.signIn.codeCopied')}
                />
              </span>
            }
          />
        )}
        {prompt && (
          <PromptRow id={inputId} prompt={prompt} value={answer} error={error} onChange={setValue} />
        )}
      </SettingsGroup>
      <div className={editorStyles.footer}>
        <div className={editorStyles.footerStart} />
        <div className={editorStyles.footerActions}>
          <Button onClick={() => void signIn.cancel()} disabled={login == null}>{t('common.cancel')}</Button>
          {prompt && (
            <Button type="submit" variant="primary" disabled={!answer} loading={busy}>
              {t('settings.llm.signIn.continue')}
            </Button>
          )}
        </div>
      </div>
    </form>
  )
}

function PromptRow({ id, prompt, value, error, onChange }: {
  id: string
  prompt: NonNullable<ProviderAuthLoginState['prompt']>
  value: string
  error: string | null
  onChange: (value: string) => void
}): JSX.Element {
  const t = useT()
  const code = prompt.kind === 'manual_code'
  return (
    <SettingsRow
      orientation="block"
      label={code ? undefined : prompt.message}
      htmlFor={id}
      control={
        <>
          {prompt.kind === 'select' ? (
            <Select
              id={id}
              value={value}
              ariaLabel={prompt.message}
              options={(prompt.choices ?? []).map((choice) => ({ value: choice.id, label: choice.label }))}
              onValueChange={onChange}
            />
          ) : (
            <Input
              id={id}
              autoFocus
              type={prompt.kind === 'secret' ? 'password' : 'text'}
              value={value}
              mono={code}
              autoComplete="off"
              aria-label={code ? t('settings.llm.signIn.codePlaceholder') : undefined}
              placeholder={code ? t('settings.llm.signIn.codePlaceholder') : undefined}
              onChange={(change) => onChange(change.target.value)}
            />
          )}
          {error && <span className={editorStyles.fieldError} role="alert">{error}</span>}
        </>
      }
    />
  )
}
