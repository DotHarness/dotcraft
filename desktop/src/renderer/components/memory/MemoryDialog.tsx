import { MessageSquare, Trash2 } from 'lucide-react'
import { useEffect, useId, useMemo, useState, type JSX } from 'react'
import { useT } from '../../contexts/LocaleContext'
import { showToast } from '../../stores/toastStore'
import { MarkdownRenderer } from '../conversation/MarkdownRenderer'
import { stageChatDraft } from '../conversation/skillRequestDraft'
import { Button } from '../ui/Button'
import { requestConfirmDialog } from '../ui/ConfirmDialog'
import { DialogCloseButton } from '../ui/DialogCloseButton'
import { IconButton } from '../ui/IconButton'
import { ModalDialog, ModalFooter } from '../ui/ModalDialog'
import { Skeleton } from '../ui/Skeleton'
import { errorMessage } from './data/client'
import { deleteEntry } from './data/entrySave'
import { isWithin, joinHostPath } from './data/hostPath'
import { memoryName, parseMemoryFile, type ParsedMemoryFile } from './data/memoryFile'
import { appServerFs } from './data/memoryFs'
import { listStores, PERSONAL_STORE_ID, type MemoryStore } from './data/stores'
import { EntryDate } from './journal/EntryDate'
import { closeMemoryDialog, notifyMemoryDeleted, useMemoryDialogStore, type MemoryDialogRequest } from './memoryDialogStore'
import { connectionSignature, useMemoryProjects } from './data/memoryProjects'
import { MemoryNotes } from './MemoryNotes'
import serif from './memorySerif.module.css'
import { openProjectConnection } from '../sidebar/projectConnectionActions'
import { memoryClient } from './useMemoryData'
import styles from './MemoryDialog.module.css'

function resolveStore(stores: readonly MemoryStore[], request: MemoryDialogRequest): MemoryStore | undefined {
  if ('storeKey' in request) return stores.find((store) => store.key === request.storeKey)
  const { path, storeId } = request
  if (storeId === PERSONAL_STORE_ID) return stores.find((store) => store.kind === 'personal')
  if (storeId) return stores.find((store) => store.kind === 'attached' && store.id === storeId)
  return stores.find((store) => store.kind === 'scope' && isWithin(path, store.path))
    ?? stores.find((store) => store.kind === 'workspace')
}

export function MemoryDialogHost(): JSX.Element | null {
  const request = useMemoryDialogStore((state) => state.request)
  return request ? <MemoryDialog key={JSON.stringify(request)} request={request} onClose={closeMemoryDialog} /> : null
}

function MemoryDialog({ request, onClose }: { request: MemoryDialogRequest; onClose(): void }): JSX.Element {
  const t = useT()
  const projects = useMemoryProjects()
  const projectKey = 'projectKey' in request ? request.projectKey : undefined
  const project = projects.find(({ key, foreground }) => projectKey ? key === projectKey : foreground)
  const connection = project ? connectionSignature(project) : ''
  const client = useMemo(() => project ? memoryClient(project.scope) : null, [connection])
  const titleId = useId()
  const { fileName } = request
  const [store, setStore] = useState<MemoryStore | null>(null)
  const [parsed, setParsed] = useState<ParsedMemoryFile | null>(null)
  const [modifiedAt, setModifiedAt] = useState(0)
  const [loaded, setLoaded] = useState(false)
  const [busy, setBusy] = useState(false)
  const [loadError, setLoadError] = useState<string | null>(null)

  useEffect(() => {
    function handleKeyDown(event: KeyboardEvent): void {
      if (event.key === 'Escape' && !event.defaultPrevented && !busy) onClose()
    }
    document.addEventListener('keydown', handleKeyDown)
    return () => document.removeEventListener('keydown', handleKeyDown)
  }, [busy, onClose])

  useEffect(() => {
    if (!client) return
    let live = true
    const load = async (): Promise<void> => {
      const resolved = resolveStore(await listStores(client), request)
      if (!live) return
      if (!resolved) {
        setLoaded(true)
        return
      }
      setStore(resolved)
      const fs = appServerFs(client)
      const path = joinHostPath(resolved.path, fileName)
      const [text, modifiedAtMs] = await Promise.all([fs.readText(path), fs.modifiedAt(path).catch(() => 0)])
      if (!live) return
      setModifiedAt(modifiedAtMs)
      setParsed(text == null ? null : parseMemoryFile(text))
      setLoaded(true)
    }
    load().catch((error: unknown) => { if (live) setLoadError(errorMessage(error)) })
    return () => { live = false }
  }, [client, fileName, request])

  const displayName = parsed?.name || memoryName(fileName)

  const editInChat = async (target: MemoryStore): Promise<void> => {
    const prompt = target.kind === 'personal'
      ? t('memory.dialog.editPersonalPrompt', { file: fileName })
      : target.kind === 'workspace'
        ? t('memory.dialog.editWorkspacePrompt', { file: fileName })
        : t('memory.dialog.editStorePrompt', { file: fileName, store: target.displayName })
    if (!project || !await openProjectConnection(project.summary)) return
    onClose()
    stageChatDraft(prompt, [{ type: 'text', value: prompt }], project.key)
  }

  const remove = async (target: MemoryStore): Promise<void> => {
    if (!client) return
    const confirmed = await requestConfirmDialog({
      title: t('memory.dialog.deleteTitle', { name: displayName }),
      message: t('memory.dialog.deleteMessage'),
      confirmLabel: t('memory.dialog.delete'),
      danger: true
    }).result
    if (!confirmed) return
    setBusy(true)
    try {
      await deleteEntry(appServerFs(client), target.path, fileName)
      notifyMemoryDeleted()
      onClose()
    } catch (error) {
      showToast({ type: 'error', message: t('memory.dialog.deleteFailed'), description: errorMessage(error) })
    } finally {
      setBusy(false)
    }
  }

  return (
    <ModalDialog
      titleId={titleId}
      width={600}
      className={serif.serif}
      onDismiss={busy ? undefined : onClose}
      bodyClassName={styles.body}
      header={(
        <div className={styles.header}>
          <span className={styles.date}>{modifiedAt ? <EntryDate date={new Date(modifiedAt)} /> : null}</span>
          {busy ? null : <DialogCloseButton label={t('common.close')} onClose={onClose} />}
        </div>
      )}
      error={loadError}
      footer={store?.writable ? (
        <ModalFooter
          leading={(
            <IconButton
              icon={<Trash2 size={16} aria-hidden />}
              label={t('memory.dialog.delete')}
              className={styles.delete}
              disabled={busy || !loaded}
              onClick={() => void remove(store)}
            />
          )}
        >
          <Button
            iconLeft={<MessageSquare size={14} aria-hidden />}
            disabled={busy || !loaded}
            onClick={() => void editInChat(store)}
          >
            {t('memory.dialog.edit')}
          </Button>
        </ModalFooter>
      ) : undefined}
    >
      {parsed?.invalidHeader ? <div className={styles.notice} role="alert">{t('memory.dialog.invalidHeader')}</div> : null}

      <div className={styles.head}>
        <h2 id={titleId} className={styles.title}>{parsed?.description || displayName}</h2>
        {loaded && store ? <MemoryNotes store={store} project={project?.summary} type={parsed?.type ?? ''} name={parsed?.description ? displayName : undefined} readOnly={!store.writable} /> : null}
      </div>

      {loaded ? (
        <div className={styles.text}>
          {parsed?.body.trim()
            ? <MarkdownRenderer content={parsed.body} linkMode="external" enableMermaid={false} containOverflow />
            : <span className={styles.empty}>{t('memory.dialog.previewEmpty')}</span>}
        </div>
      ) : loadError ? null : (
        <div className={styles.loading}><Skeleton height={14} /><Skeleton height={14} width="80%" /></div>
      )}
    </ModalDialog>
  )
}
