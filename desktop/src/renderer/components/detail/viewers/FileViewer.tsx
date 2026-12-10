import { lazy, Suspense, type ComponentType } from 'react'
import type { FileNavigationHint, ViewerContentClass } from '../../../../shared/viewer/types'
import { useT } from '../../../contexts/LocaleContext'
import { isMarkdownPath, previewUnavailableReason, type FilePreviewProps } from './filePreview'
import { UnavailableNotice } from './UnavailableNotice'

const LazyFileEditor = lazy(() => import('./FileEditor').then((m) => ({ default: m.FileEditor })))
const PREVIEWS: Partial<Record<ViewerContentClass, ComponentType<FilePreviewProps>>> = {
  image: lazy(() => import('./ImageViewer').then((m) => ({ default: m.ImageViewer }))),
  pdf: lazy(() => import('./pdf/PdfViewer').then((m) => ({ default: m.PdfViewer }))),
  spreadsheet: lazy(() => import('./spreadsheet/SpreadsheetViewer').then((m) => ({ default: m.SpreadsheetViewer }))),
  presentation: lazy(() => import('./presentation/PresentationViewer').then((m) => ({ default: m.PresentationViewer }))),
  video: lazy(() => import('./video/VideoViewer').then((m) => ({ default: m.VideoViewer })))
}

interface FileViewerProps extends FilePreviewProps {
  contentClass: ViewerContentClass
  wordWrap: boolean
  navigationHint?: FileNavigationHint
  navigationRevision?: number
}

export function FileViewer({ contentClass, wordWrap, navigationHint, navigationRevision, ...preview }: FileViewerProps): JSX.Element {
  const t = useT()
  const { absolutePath, relativePath, tabId, sizeBytes } = preview
  const unavailable = previewUnavailableReason(contentClass, sizeBytes)
  if (unavailable) return <UnavailableNotice absolutePath={absolutePath} relativePath={relativePath} reason={unavailable} />
  const Preview = PREVIEWS[contentClass]
  return (
    <Suspense fallback={<div style={{ padding: '24px', color: 'var(--text-secondary)', fontSize: '13px' }}>{t('quickOpen.loading')}</div>}>
      {Preview ? <Preview key={tabId} {...preview} /> : (
        <LazyFileEditor
          tabId={tabId}
          absolutePath={absolutePath}
          markdown={isMarkdownPath(absolutePath)}
          wordWrap={wordWrap}
          navigationHint={navigationHint}
          navigationRevision={navigationRevision}
        />
      )}
    </Suspense>
  )
}
