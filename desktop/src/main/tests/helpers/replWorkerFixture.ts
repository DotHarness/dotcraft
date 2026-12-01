import { fork } from 'node:child_process'
import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { resolve, join } from 'node:path'
import { pathToFileURL } from 'node:url'
import { buildSync } from 'esbuild'
import type { ForkReplWorker, ReplProcess } from '../../repl/NodeReplWorkerClient'

export function createReplWorkerFixture(options: { passThroughBrowserEngine?: boolean } = {}): { fork: ForkReplWorker; dispose(): void } {
  const directory = mkdtempSync(join(tmpdir(), 'dotcraft-repl-test-'))
  const entry = join(directory, 'worker.cjs')
  const workerSource = resolve('src/main/repl/nodeReplWorker.ts')
  const engine = options.passThroughBrowserEngine
    ? { imports: `import { createPassThroughBrowserEngine } from ${JSON.stringify(resolve('src/main/tests/helpers/passThroughBrowserEngine.ts'))};`, argument: 'createPassThroughBrowserEngine()' }
    : { imports: '', argument: 'undefined' }
  buildSync({
    stdin: { contents: `import { startReplWorker } from ${JSON.stringify(workerSource)};
      ${engine.imports}
      startReplWorker({ send: message => process.send(message), listen: handler => process.on('message', handler) }, ${engine.argument});`,
      resolveDir: process.cwd(), loader: 'ts' },
    bundle: true, platform: 'node', format: 'cjs', outfile: entry,
    define: { 'import.meta.url': JSON.stringify(pathToFileURL(workerSource).href) }
  })
  return {
    fork: () => {
      const child = fork(entry, [], { stdio: ['ignore', 'ignore', 'pipe', 'ipc'], serialization: 'advanced' })
      child.stderr?.on('data', data => process.stderr.write(data))
      return { postMessage: message => { child.send(message) },
        on: (event, handler) => child.on(event, handler), kill: () => child.kill() } as ReplProcess
    },
    dispose: () => rmSync(directory, { recursive: true, force: true })
  }
}
