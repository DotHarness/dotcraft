import { app, type BrowserWindow } from 'electron'
import { mkdirSync, statSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { RENDER_FAILURE_CHANNEL, sanitizeRenderFailure, type RenderFailure } from '../shared/renderFailure'

const MAX_LOG_BYTES = 64 * 1024

export function attachRendererDiagnostics(win: BrowserWindow): void {
  win.webContents.ipc.on(RENDER_FAILURE_CHANNEL, (event, failure: RenderFailure) => {
    if (event.senderFrame !== win.webContents.mainFrame || !failure) return
    record(win.id, { type: 'uncaught-render-error', ...sanitizeRenderFailure(failure) })
  })

  win.webContents.on('render-process-gone', (_event, { reason, exitCode }) => {
    if (reason !== 'clean-exit') record(win.id, { type: 'render-process-gone', reason, exitCode })
  })
}

function record(windowId: number, failure: object): void {
  try {
    const directory = app.getPath('logs')
    mkdirSync(directory, { recursive: true })
    const file = join(directory, 'renderer-failures.jsonl')
    const line = JSON.stringify({ time: new Date().toISOString(), windowId, version: app.getVersion(), ...failure }) + '\n'
    const size = statSync(file, { throwIfNoEntry: false })?.size ?? 0
    writeFileSync(file, line, { flag: size + Buffer.byteLength(line) > MAX_LOG_BYTES ? 'w' : 'a', mode: 0o600 })
  } catch {
    // Diagnostics must not interrupt renderer failure handling.
  }
}
