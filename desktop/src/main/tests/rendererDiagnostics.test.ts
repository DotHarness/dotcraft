import { EventEmitter } from 'node:events'
import { existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { app, type BrowserWindow } from 'electron'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { describeRenderFailure, RENDER_FAILURE_CHANNEL } from '../../shared/renderFailure'
import { attachRendererDiagnostics } from '../rendererDiagnostics'

vi.mock('electron', () => ({
  app: { getPath: vi.fn(), getVersion: () => '1.2.3' }
}))

describe('renderer failure diagnostics', () => {
  let directory: string
  let file: string
  let win: BrowserWindow

  beforeEach(() => {
    directory = mkdtempSync(join(tmpdir(), 'renderer-logs-'))
    file = join(directory, 'renderer-failures.jsonl')
    vi.mocked(app.getPath).mockReturnValue(directory)
    win = {
      id: 7,
      webContents: Object.assign(new EventEmitter(), { ipc: new EventEmitter(), mainFrame: {} })
    } as unknown as BrowserWindow
    attachRendererDiagnostics(win)
  })

  afterEach(() => {
    rmSync(directory, { recursive: true, force: true })
  })

  function report(failure: unknown) {
    win.webContents.ipc.emit(RENDER_FAILURE_CHANNEL, { senderFrame: win.webContents.mainFrame }, failure)
  }

  it('records React #185 and bundle coordinates without messages, paths, function names or browsing data', () => {
    const error = new Error('Minified React error #185; visit https://react.dev/errors/185?args[]=private')
    error.stack = [
      error.message,
      '    at privateName (file:///C:/private/app.asar/out/renderer/assets/main-AbCd1234.js:12:345)',
      '    at file:///private/out/renderer/assets/index-xYz12345.js:6:789',
      '    at https://example.test/renderer/assets/main-private.js:4:5',
      '    at file:///private/notes.js:2:1'
    ].join('\n')
    const failure = describeRenderFailure(error)
    expect(failure).toEqual({ errorType: 'Error', reactCode: 185, locations: ['main:12:345', 'index:6:789'] })
    report(failure)
    expect(JSON.parse(readFileSync(file, 'utf8'))).toEqual({
      time: expect.stringMatching(/^\d{4}-\d\d-\d\dT/), windowId: 7, version: '1.2.3',
      type: 'uncaught-render-error', ...failure
    })
  })

  it('keeps development coordinates and recognizes the unminified update loop', () => {
    const error = new Error('Maximum update depth exceeded. This can happen when a component repeatedly calls setState.')
    error.stack = 'Error\n    at render (http://localhost:5173/node_modules/.vite/deps/react-dom_client.js?v=abc:123:45)'
    expect(describeRenderFailure(error)).toEqual({ errorType: 'Error', reactCode: 185, locations: ['react-dom:123:45'] })
    expect(describeRenderFailure(new Error('Minified React error #310; details')).reactCode).toBe(310)
    expect(describeRenderFailure('private')).toEqual({ errorType: 'Unknown', locations: [] })
  })

  it('accepts only the owning main frame and projects allowlisted fields again at IPC', () => {
    const failure = {
      errorType: 'private', reactCode: 'private', message: 'private', windowId: 99,
      locations: ['file:///private:1:2', 'main:1:2?secret', null, 'main:1:2']
    }
    win.webContents.ipc.emit(RENDER_FAILURE_CHANNEL, { senderFrame: {} }, failure)
    expect(existsSync(file)).toBe(false)
    report(failure)
    expect(JSON.parse(readFileSync(file, 'utf8'))).toEqual({
      time: expect.any(String), windowId: 7, version: '1.2.3',
      type: 'uncaught-render-error', errorType: 'Unknown', locations: ['main:1:2']
    })
  })

  it('skips clean exits and starts a fresh bounded log with the unexpected exit', () => {
    win.webContents.emit('render-process-gone', {}, { reason: 'clean-exit', exitCode: 0 })
    expect(existsSync(file)).toBe(false)
    writeFileSync(file, ' '.repeat(64 * 1024 - 1) + '\n')
    win.webContents.emit('render-process-gone', {}, { reason: 'oom', exitCode: -1 })
    report(describeRenderFailure(new TypeError('private')))
    const log = readFileSync(file, 'utf8')
    expect(Buffer.byteLength(log)).toBeLessThan(64 * 1024)
    expect(log.trim().split('\n').map(line => JSON.parse(line))).toEqual([
      {
        time: expect.any(String), windowId: 7, version: '1.2.3',
        type: 'render-process-gone', reason: 'oom', exitCode: -1
      },
      {
        time: expect.any(String), windowId: 7, version: '1.2.3',
        type: 'uncaught-render-error', errorType: 'TypeError', locations: []
      }
    ])
  })
})
