import { useEffect, useState } from 'react'
import { getDocument, GlobalWorkerOptions, PasswordResponses, type PDFDocumentLoadingTask, type PDFDocumentProxy } from 'pdfjs-dist'
import workerUrl from 'pdfjs-dist/build/pdf.worker.min.mjs?url'

GlobalWorkerOptions.workerSrc = workerUrl

// The packaged renderer runs from file://, where pages cannot fetch, so these load as modules.
const resources = {
  ...import.meta.glob<string>('../../../../../../node_modules/pdfjs-dist/cmaps/*.bcmap', { query: '?url&inline', import: 'default' }),
  ...import.meta.glob<string>('../../../../../../node_modules/pdfjs-dist/standard_fonts/*.{pfb,ttf}', { query: '?url&inline', import: 'default' }),
  ...import.meta.glob<string>('../../../../../../node_modules/pdfjs-dist/wasm/{jbig2,openjpeg,qcms_bg}.wasm', { query: '?url&inline', import: 'default' })
}
const resourcesByName = new Map(Object.entries(resources).map(([path, load]) => [path.slice(path.lastIndexOf('/') + 1), load]))

class BundledResources {
  async fetch({ filename }: { filename: string }): Promise<Uint8Array> {
    const load = resourcesByName.get(filename)
    if (!load) throw new Error(`Missing PDF resource: ${filename}`)
    const url = await load()
    return Uint8Array.from(atob(url.slice(url.indexOf(',') + 1)), (character) => character.charCodeAt(0))
  }
}

export interface PdfLock {
  incorrect: boolean
  unlock: (password: string) => void
}

interface PdfState {
  pdf: PDFDocumentProxy | null
  lock: PdfLock | null
  failed: boolean
}

export function usePdfDocument(absolutePath: string, version: number): PdfState {
  const [state, setState] = useState<PdfState>({ pdf: null, lock: null, failed: false })
  useEffect(() => {
    let disposed = false
    let task: PDFDocumentLoadingTask | undefined
    void (async () => {
      const data = await window.api.workspace.viewer.readPdf({ absolutePath })
      if (disposed) return
      task = getDocument({ data, BinaryDataFactory: BundledResources, useWorkerFetch: false })
      task.onPassword = (unlock: PdfLock['unlock'], reason: number) => {
        if (!disposed) setState({ pdf: null, lock: { unlock, incorrect: reason === PasswordResponses.INCORRECT_PASSWORD }, failed: false })
      }
      const pdf = await task.promise
      if (disposed) return
      task = undefined
      setState({ pdf, lock: null, failed: false })
    })().catch(() => { if (!disposed) setState({ pdf: null, lock: null, failed: true }) })
    return () => {
      disposed = true
      void task?.destroy()
    }
  }, [absolutePath, version])
  const { pdf } = state
  useEffect(() => () => { void pdf?.loadingTask.destroy() }, [pdf])
  return state
}
