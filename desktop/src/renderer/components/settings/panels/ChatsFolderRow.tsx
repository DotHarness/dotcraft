import { useEffect, useLayoutEffect, useRef, useState, type JSX } from 'react'
import type { ChatsFolderInfo } from '../../../../shared/chatFolders'
import { useT } from '../../../contexts/LocaleContext'
import { addToast } from '../../../stores/toastStore'
import { ActionTooltip } from '../../ui/ActionTooltip'
import { Button } from '../../ui/Button'
import { SettingsRow } from '../SettingsGroup'
import styles from './ChatsFolderRow.module.css'

export function splitPathForMiddleEllipsis(fullPath: string): { prefix: string; tail: string } {
  const sep = fullPath.includes('\\') ? '\\' : '/'
  const trimmed = fullPath.length > 1 && fullPath.endsWith(sep) ? fullPath.slice(0, -1) : fullPath
  const parts = trimmed.split(sep).filter((part, idx) => part.length > 0 || idx === 0)
  if (parts.length <= 2) {
    return { prefix: '', tail: fullPath }
  }
  const tailSegments = parts.slice(-2)
  const tail = sep + tailSegments.join(sep) + (trimmed.length < fullPath.length ? sep : '')
  const prefix = fullPath.slice(0, fullPath.length - tail.length)
  return { prefix, tail }
}

function ChatsFolderPath({ path }: { path: string }): JSX.Element {
  const prefixRef = useRef<HTMLSpanElement | null>(null)
  const tailRef = useRef<HTMLSpanElement | null>(null)
  const [truncated, setTruncated] = useState(false)
  const { prefix, tail } = splitPathForMiddleEllipsis(path)

  useLayoutEffect(() => {
    const check = (): void => {
      const prefixEl = prefixRef.current
      const tailEl = tailRef.current
      const overflow =
        (prefixEl !== null && prefixEl.scrollWidth > prefixEl.clientWidth) ||
        (tailEl !== null && tailEl.scrollWidth > tailEl.clientWidth)
      setTruncated(overflow)
    }

    check()
    const observer = new ResizeObserver(check)
    if (prefixRef.current) observer.observe(prefixRef.current)
    if (tailRef.current) observer.observe(tailRef.current)
    return () => { observer.disconnect() }
  }, [path])

  return (
    <ActionTooltip
      label={truncated ? path : ''}
      placement="top"
      multiline
      wrapperClassName={styles.pathTooltip}
    >
      <span className={styles.path}>
        {prefix && <span ref={prefixRef} className={styles.pathPrefix}>{prefix}</span>}
        <span ref={tailRef} className={styles.pathTail}>{tail}</span>
      </span>
    </ActionTooltip>
  )
}

export function ChatsFolderRow(): JSX.Element {
  const t = useT()
  const [folder, setFolder] = useState<ChatsFolderInfo | null>(null)
  const [saving, setSaving] = useState(false)

  useEffect(() => {
    let cancelled = false
    void window.api.workspace.getChatsFolder().then((info) => {
      if (!cancelled) setFolder(info)
    })
    return () => { cancelled = true }
  }, [])

  async function save(chatsFolder: string): Promise<void> {
    setSaving(true)
    try {
      await window.api.settings.set({ chatsFolder })
      setFolder(await window.api.workspace.getChatsFolder())
    } catch (error) {
      addToast(t('settings.chatsFolder.saveFailed', {
        error: error instanceof Error ? error.message : String(error)
      }), 'error')
    } finally {
      setSaving(false)
    }
  }

  async function change(): Promise<void> {
    const picked = await window.api.workspace.pickFolder({ title: t('settings.chatsFolder.pickTitle') })
    if (picked) await save(picked)
  }

  return (
    <SettingsRow
      label={t('settings.chatsFolder.label')}
      description={t('settings.chatsFolder.description')}
      control={(
        <div className={styles.actions}>
          {folder && <ChatsFolderPath path={folder.path} />}
          <div className={styles.buttons}>
            {folder?.customized && (
              <Button variant="ghost" disabled={saving} onClick={() => { void save('') }}>
                {t('settings.chatsFolder.reset')}
              </Button>
            )}
            <Button variant="secondary" loading={saving} onClick={() => { void change() }}>
              {t('settings.chatsFolder.change')}
            </Button>
          </div>
        </div>
      )}
    />
  )
}
