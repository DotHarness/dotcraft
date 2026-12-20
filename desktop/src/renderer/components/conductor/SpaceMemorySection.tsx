import { useCallback, useEffect, useState, type JSX, type MouseEvent } from 'react'
import { createPortal } from 'react-dom'
import { ChevronRight, Trash2 } from 'lucide-react'
import { MEMORY_INDEX_FILE, type OwnedThreadMemoryFile, type OwnedThreadRecord } from '../../../shared/ownedThreads'
import { useLocale, useT } from '../../contexts/LocaleContext'
import { addToast } from '../../stores/toastStore'
import { parseFrontmatter } from '../../utils/frontmatter'
import { formatActivityTime } from '../../utils/relativeTime'
import { useVoiceStore } from '../../voice/voiceStore'
import { ComposerSubmitButton } from '../conversation/ComposerSubmitButton'
import { MarkdownRenderer } from '../conversation/MarkdownRenderer'
import { SingleRowComposer } from '../conversation/SingleRowComposer'
import { VoiceInputControl } from '../conversation/VoiceInputControl'
import { useInlineVoice } from '../conversation/useInlineVoice'
import { SettingsBreadcrumb } from '../settings/SettingsBreadcrumb'
import { SettingsEmptyRow, SettingsGroup } from '../settings/SettingsGroup'
import { SettingsPageHeader } from '../settings/SettingsPageHeader'
import { Button } from '../ui/Button'
import { requestConfirmDialog } from '../ui/ConfirmDialog'
import { IconButton } from '../ui/IconButton'
import styles from './SpaceSettingsDialog.module.css'

interface SpaceMemory {
  fileName: string
  name: string
  description: string
  body: string
  modifiedAt: string
}

function readMemory({ fileName, text, modifiedAt }: OwnedThreadMemoryFile): SpaceMemory {
  if (fileName === MEMORY_INDEX_FILE) {
    const titles = [...text.matchAll(/^\s*[-*+]\s+\[([^\]]+)\]/gm)].map((match) => match[1])
    return { fileName, name: fileName, description: titles.join(' · '), body: text.trim(), modifiedAt }
  }
  const frontmatter = parseFrontmatter(text)
  const field = (key: string): string => {
    const value = frontmatter?.entries.find((entry) => entry.key === key)?.value
    return typeof value === 'string' ? value.trim() : ''
  }
  return {
    fileName,
    name: field('name') || fileName.replace(/\.md$/i, ''),
    description: field('description'),
    body: (frontmatter ? text.slice(frontmatter.end) : text).trim(),
    modifiedAt
  }
}

export function SpaceMemorySection({ record, footer }: { record: OwnedThreadRecord; footer: HTMLElement | null }): JSX.Element {
  const t = useT()
  const { threadId } = record
  const [memories, setMemories] = useState<SpaceMemory[] | null>(null)
  const [failed, setFailed] = useState(false)
  const [openFile, setOpenFile] = useState<string | null>(null)
  const load = useCallback(async () => {
    try {
      setMemories((await window.api.threadTasks.listOwnedMemory(threadId)).map(readMemory))
      setFailed(false)
    } catch {
      setFailed(true)
    }
  }, [threadId])
  useEffect(() => {
    void load()
    window.addEventListener('focus', load)
    return () => window.removeEventListener('focus', load)
  }, [load])

  async function remove(memory: SpaceMemory): Promise<void> {
    const confirmed = await requestConfirmDialog({
      title: t('conductor.space.memory.deleteTitle', { name: memory.name }),
      message: t('conductor.space.memory.deleteMessage'),
      confirmLabel: t('conductor.deleteConfirmAction'),
      cancelLabel: t('common.cancel'),
      danger: true
    }).result
    if (!confirmed) return
    try {
      await window.api.threadTasks.deleteOwnedMemoryFile(threadId, memory.fileName)
      setOpenFile(null)
      await load()
    } catch (error) {
      addToast(t('conductor.actionFailed', { error: error instanceof Error ? error.message : String(error) }), 'error')
    }
  }

  function followLink(event: MouseEvent<HTMLElement>): void {
    const href = (event.target as HTMLElement).closest('a')?.getAttribute('href')
    const linked = memories?.find((memory) => href === memory.fileName || href === `./${memory.fileName}`)
    if (!linked) return
    event.preventDefault()
    event.stopPropagation()
    setOpenFile(linked.fileName)
  }

  const index = memories?.find((memory) => memory.fileName === MEMORY_INDEX_FILE)
  const files = memories?.filter((memory) => memory !== index) ?? []
  const open = memories?.find((memory) => memory.fileName === openFile)
  return (
    <>
      {open ? (
        <>
          <SettingsPageHeader
            title={open.name}
            breadcrumb={<SettingsBreadcrumb parentLabel={t('conductor.space.memory')} currentLabel={open.name} onBack={() => setOpenFile(null)} />}
            action={open !== index && (
              <IconButton
                icon={<Trash2 size={14} aria-hidden />}
                label={t('conductor.space.memory.delete')}
                tooltipLabel={t('conductor.space.memory.delete')}
                size={28}
                radius={6}
                onClick={() => void remove(open)}
              />
            )}
          />
          <div className={styles.memoryBody} onClickCapture={followLink}>
            <MarkdownRenderer content={open.body} linkMode="external" />
          </div>
        </>
      ) : (
        <>
          <SettingsPageHeader title={t('conductor.space.memory')} />
          {failed ? (
            <SettingsGroup>
              <SettingsEmptyRow tone="error" action={<Button size="sm" onClick={() => void load()}>{t('common.retry')}</Button>}>
                {t('conductor.space.memory.loadError')}
              </SettingsEmptyRow>
            </SettingsGroup>
          ) : memories?.length === 0 ? (
            <SettingsGroup><SettingsEmptyRow>{t('conductor.space.memory.empty')}</SettingsEmptyRow></SettingsGroup>
          ) : memories && (
            <>
              {index && (
                <SettingsGroup title={t('conductor.space.memory.everyChat')}>
                  <MemoryRow memory={index} onOpen={setOpenFile} />
                </SettingsGroup>
              )}
              {files.length > 0 && (
                <SettingsGroup title={t('conductor.space.memory.files')}>
                  {files.map((memory) => <MemoryRow key={memory.fileName} memory={memory} onOpen={setOpenFile} />)}
                </SettingsGroup>
              )}
            </>
          )}
        </>
      )}
      {memories && footer && createPortal(<MemoryComposer key={openFile ?? ''} record={record} file={open?.fileName} />, footer)}
    </>
  )
}

function MemoryRow({ memory, onOpen }: { memory: SpaceMemory; onOpen: (fileName: string) => void }): JSX.Element {
  const locale = useLocale()
  return (
    <button type="button" className={`dc-settings-row ${styles.memoryRow}`} onClick={() => onOpen(memory.fileName)}>
      <span className={styles.memoryText}>
        <span className={styles.memoryName}>{memory.name}</span>
        {memory.description && <span className={styles.memoryDescription}>{memory.description}</span>}
      </span>
      <time className={styles.memoryTime} dateTime={memory.modifiedAt}>{formatActivityTime(memory.modifiedAt, Date.now(), locale)}</time>
      <ChevronRight size={14} className={styles.memoryChevron} aria-hidden />
    </button>
  )
}

function MemoryComposer({ record: { threadId, paused }, file }: { record: OwnedThreadRecord; file?: string }): JSX.Element {
  const t = useT()
  const [change, setChange] = useState('')
  const [sending, setSending] = useState(false)
  const voice = useInlineVoice({ getText: () => change, setText: setChange, onSubmit: () => void send() }, 'space-memory')
  if (paused) return <p className={styles.memoryPaused}>{t('conductor.space.memory.paused')}</p>

  function submit(): void {
    if (voice.recording) void useVoiceStore.getState().stopRecording('send')
    else if (!voice.busy) void send()
  }

  async function send(): Promise<void> {
    if (!change.trim()) return
    setSending(true)
    try {
      const text = file
        ? t('conductor.space.memory.changeFileRequest', { file, change: change.trim() })
        : t('conductor.space.memory.changeRequest', { change: change.trim() })
      await window.api.threadTasks.sendOwned({ threadId, input: [{ type: 'text', text }] })
      setChange('')
      addToast(t('conductor.followSent'), 'success')
    } catch (error) {
      addToast(t('conductor.followFailed', { error: error instanceof Error ? error.message : String(error) }), 'error')
    } finally {
      setSending(false)
    }
  }

  return (
    <SingleRowComposer
      text={change}
      placeholder={t('conductor.space.memory.change')}
      disabled={sending}
      onChange={setChange}
      onSubmit={submit}
      action={(
        <>
          <VoiceInputControl threadId={voice.origin} enableShortcut={false} compact />
          <ComposerSubmitButton
            mode="send"
            disabled={sending || (!voice.recording && (voice.busy || !change.trim()))}
            onClick={submit}
          />
        </>
      )}
    />
  )
}
