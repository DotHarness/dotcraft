import { Database, MessageSquare, Tag, Trash2 } from 'lucide-react'
import { useEffect, useId, useState, type JSX } from 'react'
import { useT } from '../../contexts/LocaleContext'
import { showToast } from '../../stores/toastStore'
import { MarkdownRenderer } from '../conversation/MarkdownRenderer'
import { stageChatDraft } from '../conversation/skillRequestDraft'
import { Button } from '../ui/Button'
import { requestConfirmDialog } from '../ui/ConfirmDialog'
import { ModalDialog, ModalFooter } from '../ui/ModalDialog'
import { ModalHeader } from '../ui/ModalHeader'
import { errorMessage } from './data/client'
import { deleteEntry } from './data/entrySave'
import { isWithin, joinHostPath } from './data/hostPath'
import { memoryName, parseMemoryFile, type ParsedMemoryFile } from './data/memoryFile'
import { appServerFs } from './data/memoryFs'
import { listStores, PERSONAL_STORE_ID, type MemoryStore } from './data/stores'
import { closeMemoryDialog, notifyMemoryDeleted, useMemoryDialogStore, type MemoryDialogRequest } from './memoryDialogStore'
import { MemoryIcon } from './MemoryIcon'
import { useMemoryClient } from './useMemoryData'
import { useStoreLabel } from './useStoreLabel'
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
  const client = useMemoryClient(true)
  const label = useStoreLabel()
  const titleId = useId()
  const { fileName } = request
  const [store, setStore] = useState<MemoryStore | null>(null)
  const [parsed, setParsed] = useState<ParsedMemoryFile | null>(null)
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
      if (!live || !resolved) return
      setStore(resolved)
      const text = await appServerFs(client).readText(joinHostPath(resolved.path, fileName))
      if (!live) return
      setParsed(text == null ? null : parseMemoryFile(text))
      setLoaded(true)
    }
    load().catch((error: unknown) => { if (live) setLoadError(errorMessage(error)) })
    return () => { live = false }
  }, [client, fileName, request])

  const displayName = parsed?.name || memoryName(fileName)

  const editInChat = (target: MemoryStore): void => {
    const prompt = target.kind === 'personal'
      ? t('memory.dialog.editPersonalPrompt', { file: fileName })
      : target.kind === 'workspace'
        ? t('memory.dialog.editWorkspacePrompt', { file: fileName })
        : t('memory.dialog.editStorePrompt', { file: fileName, store: label(target) })
    onClose()
    stageChatDraft(prompt, [{ type: 'text', value: prompt }])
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
      onDismiss={busy ? undefined : onClose}
      bodyClassName={styles.body}
      header={(
        <ModalHeader
          icon={<MemoryIcon size={18} />}
          title={t('memory.dialog.title')}
          titleId={titleId}
          onClose={busy ? undefined : onClose}
          closeLabel={t('common.close')}
        />
      )}
      error={loadError}
      footer={store?.writable ? (
        <ModalFooter
          leading={(
            <button
              type="button"
              className={styles.deleteButton}
              disabled={busy || !loaded}
              onClick={() => void remove(store)}
            >
              <Trash2 size={14} aria-hidden />
              <span>{t('memory.dialog.delete')}</span>
            </button>
          )}
        >
          <Button
            variant="primary"
            iconLeft={<MessageSquare size={14} aria-hidden />}
            disabled={busy || !loaded}
            onClick={() => editInChat(store)}
          >
            {t('memory.dialog.edit')}
          </Button>
        </ModalFooter>
      ) : undefined}
    >
      {store && !store.writable ? <div className={styles.notice} role="status">{t('memory.dialog.readOnly', { name: label(store) })}</div> : null}
      {parsed?.invalidHeader ? <div className={styles.notice} data-tone="error" role="alert">{t('memory.dialog.invalidHeader')}</div> : null}

      <div className={styles.pills}>
        <span className={`${styles.pill} ${styles.pillTinted}`}>
          <Tag size={13} aria-hidden />
          <span>{parsed?.type || t('memory.untyped')}</span>
        </span>
        {store ? (
          <span className={styles.pill}>
            <Database size={13} aria-hidden />
            <span className={styles.pillText}>{label(store)}</span>
          </span>
        ) : null}
      </div>

      <div className={styles.head}>
        <h2 className={styles.title}>{displayName}</h2>
        {parsed?.description ? <p className={styles.description}>{parsed.description}</p> : null}
      </div>

      <div className={styles.bodySurface}>
        <div className={styles.previewBox}>
          {parsed?.body.trim()
            ? <MarkdownRenderer content={parsed.body} linkMode="external" enableMermaid={false} containOverflow />
            : <span className={styles.previewEmpty}>{t('memory.dialog.previewEmpty')}</span>}
        </div>
      </div>
    </ModalDialog>
  )
}
