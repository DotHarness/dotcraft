import { connectBrowserUsePipe, type EngineBackend } from '../../browserEngine/engineConnection'
import type { ReplBrowserEngine } from '../../repl/nodeReplWorker'

export function createPassThroughBrowserEngine(): ReplBrowserEngine {
  const backends = new Map<string, Promise<EngineBackend>>()
  return {
    async execute(path, params, lease) {
      let backend = backends.get(path)
      if (!backend) {
        backend = connectBrowserUsePipe(path)
        backends.set(path, backend)
      }
      return await (await backend).request('executeUnhandledCommand', { ...params, ...lease.session })
    }
  }
}
