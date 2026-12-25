import { createRequire } from 'node:module'
import { dirname, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import { build } from 'esbuild'
import type * as Avatars from './avatars'

const here = dirname(fileURLToPath(import.meta.url))

export const avatarSources = ['./avatars.tsx', '../../../../sdk/typescript/packages/avatar/src/*.{ts,tsx}']

export async function loadAvatars(): Promise<typeof Avatars> {
  const result = await build({
    entryPoints: [resolve(here, 'avatars.tsx')],
    bundle: true,
    write: false,
    platform: 'node',
    format: 'cjs',
    jsx: 'automatic',
    external: ['react', 'react-dom', 'react/*', 'react-dom/*'],
    logLevel: 'warning'
  })
  const module = { exports: {} as typeof Avatars }
  new Function('module', 'exports', 'require', result.outputFiles[0].text)(
    module,
    module.exports,
    createRequire(resolve(here, '../../../package.json'))
  )
  return module.exports
}
