import {
  Button,
  Markdown,
  ModalDialog,
  ModalFooter,
  ModalHeader,
  type DesktopPluginHost,
  type DesktopPluginSurfaceComponent
} from '@dotcraft/plugin'
import { Database, MessageSquare, Tag, Trash2 } from 'lucide-react'
import { useEffect, useId, useMemo, useState, type JSX } from 'react'
import { MemoryIcon } from '../MemoryIcon'
import { deleteEntry } from '../data/entrySave'
import { isWithin, joinHostPath } from '../data/hostPath'
import { memoryName, parseMemoryFile, type ParsedMemoryFile } from '../data/memoryFile'
import { errorMessage, isUnsupported } from '../data/rpc'
import { listStores, PERSONAL_STORE_ID, type MemoryStore } from '../data/stores'
import { useMemoryFs, useWorkspaceName } from '../hooks/useMemoryData'
import { useT } from '../i18n'
import { Notice } from '../shared/ui'
import { closeMemoryDialog, notifyMemoryChanged, useMemoryDialogRequest, type MemoryDialogRequest } from '../state/memoryDialog'
import { useStoreLabel } from './EntriesTab'
import styles from './MemoryEntryDialog.module.css'

function resolveStore(stores: readonly MemoryStore[], request: MemoryDialogRequest): MemoryStore | null {
  if (request.storeKey) {
    const exact = stores.find((store) => store.key === request.storeKey)
    if (exact) return exact
  }
  if (request.storeId === PERSONAL_STORE_ID) return stores.find((store) => store.kind === 'personal') ?? null
  if (request.storeId) return stores.find((store) => store.kind === 'attached' && store.id === request.storeId) ?? null
  if (request.path) {
    const matched = stores
      .filter((store) => store.kind !== 'attached' && store.kind !== 'personal' && isWithin(request.path!, store.path, request.workspacePath ?? null))
      .sort((a, b) => b.path.length - a.path.length)[0]
    if (matched) return matched
  }
  return stores.find((store) => store.kind === 'workspace') ?? stores[0] ?? null
}

export const MemoryEntryOverlay: DesktopPluginSurfaceComponent<'app.overlay'> = ({ host }) => {
  const request = useMemoryDialogRequest()
  if (!request) return null
  return <MemoryEntryDialog key={request.id} host={host} request={request} onClose={closeMemoryDialog} />
}

export function MemoryEntryDialog({ host, request, onClose }: {
  host: DesktopPluginHost
  request: MemoryDialogRequest
  onClose(): void
}): JSX.Element {
  const t = useT()
  const fs = useMemoryFs(host)
  const label = useStoreLabel(useWorkspaceName(host))
  const titleId = useId()

  const [stores, setStores] = useState<MemoryStore[] | null>(null)
  const [parsed, setParsed] = useState<ParsedMemoryFile | null>(null)
  const [loaded, setLoaded] = useState(false)
  const [busy, setBusy] = useState(false)
  const [loadError, setLoadError] = useState<string | null>(null)
  const [unsupported, setUnsupported] = useState(false)

  const store = useMemo(() => (stores ? resolveStore(stores, request) : null), [stores, request])
  const readOnly = store != null && !store.writable

  useEffect(() => {
    function handleKeyDown(event: KeyboardEvent): void {
      if (event.key === 'Escape' && !event.defaultPrevented && !busy) onClose()
    }
    document.addEventListener('keydown', handleKeyDown)
    return () => document.removeEventListener('keydown', handleKeyDown)
  }, [busy, onClose])

  useEffect(() => {
    let cancelled = false
    setStores(null)
    setLoadError(null)
    setUnsupported(false)
    listStores(host.appServer).then(
      (listed) => { if (!cancelled) setStores(listed) },
      (error) => {
        if (cancelled) return
        if (isUnsupported(error)) setUnsupported(true)
        else setLoadError(errorMessage(error))
      }
    )
    return () => { cancelled = true }
  }, [host.appServer])

  useEffect(() => {
    if (!store) return
    let cancelled = false
    setLoaded(false)
    setParsed(null)
    setLoadError(null)
    fs.readText(joinHostPath(store.path, request.fileName)).then(
      (text) => {
        if (cancelled) return
        setParsed(text == null ? null : parseMemoryFile(text))
        setLoaded(true)
      },
      (error) => {
        if (cancelled) return
        if (isUnsupported(error)) setUnsupported(true)
        else setLoadError(errorMessage(error))
      }
    )
    return () => { cancelled = true }
  }, [fs, store, request.fileName])

  const displayName = parsed?.name || memoryName(request.fileName)

  const editInChat = (): void => {
    if (!store) return
    const prompt = store.kind === 'personal'
      ? t('chat.editPersonalPrompt', { file: request.fileName })
      : store.kind === 'workspace'
        ? t('chat.editWorkspacePrompt', { file: request.fileName })
        : t('chat.editStorePrompt', { file: request.fileName, store: label(store) })
    onClose()
    void host.navigation.startChat({ prompt })
  }

  const remove = async (): Promise<void> => {
    if (!store) return
    const confirmed = await host.ui.confirm({
      title: t('editor.deleteTitle', { name: displayName }),
      message: t('editor.deleteMessage'),
      confirmLabel: t('editor.delete'),
      danger: true
    })
    if (!confirmed) return
    setBusy(true)
    try {
      await deleteEntry(fs, store.path, request.fileName)
      notifyMemoryChanged()
      onClose()
    } catch (error) {
      host.ui.showToast({ tone: 'error', message: t('editor.deleteFailed'), description: errorMessage(error) })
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
          title={t('view.title')}
          titleId={titleId}
          onClose={busy ? undefined : onClose}
          closeLabel={t('editor.close')}
        />
      )}
      error={loadError}
      footer={!readOnly && store ? (
        <ModalFooter
          leading={(
            <button
              type="button"
              className={styles.deleteButton}
              disabled={busy || !loaded}
              onClick={() => void remove()}
            >
              <Trash2 size={14} aria-hidden />
              <span>{t('editor.delete')}</span>
            </button>
          )}
        >
          <Button
            variant="primary"
            iconLeft={<MessageSquare size={14} aria-hidden />}
            disabled={busy || unsupported || !loaded}
            onClick={editInChat}
          >
            {t('editor.edit')}
          </Button>
        </ModalFooter>
      ) : undefined}
    >
      {unsupported ? <Notice>{t('unsupported.entries')}</Notice> : null}
      {readOnly && store ? <Notice>{t('editor.readOnly', { name: label(store) })}</Notice> : null}
      {parsed?.invalidHeader ? <Notice tone="error">{t('editor.invalidHeader')}</Notice> : null}

      <div className={styles.pills}>
        <span className={`${styles.pill} ${styles.pillTinted}`}>
          <Tag size={13} aria-hidden />
          <span>{parsed?.type || t('entries.untyped')}</span>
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
            ? <Markdown content={parsed.body} />
            : <span className={styles.previewEmpty}>{t('editor.previewEmpty')}</span>}
        </div>
      </div>
    </ModalDialog>
  )
}
