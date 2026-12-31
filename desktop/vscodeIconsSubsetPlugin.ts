import { readFileSync } from 'node:fs'
import { createRequire } from 'node:module'
import { resolve } from 'node:path'

const TARGET_ID = '@iconify-json/vscode-icons'
const VIRTUAL_ID = '\0dotcraft-vscode-icons-subset'
const FILE_TYPE_ICONS_PATH = resolve(import.meta.dirname, 'src/renderer/utils/fileTypeIcons.ts')

interface IconifyJson {
  prefix: string
  width?: number
  height?: number
  icons: Record<string, unknown>
  aliases?: Record<string, { parent: string; [key: string]: unknown }>
}

export function extractUsedVscodeIconNames(source: string): string[] {
  const names = new Set<string>()
  const pattern = /(?:default-(?:file|folder(?:-opened)?)|(?:file|folder)-type-[a-z0-9-]+)/g
  for (const match of source.matchAll(pattern)) {
    names.add(match[0])
  }
  return [...names].sort()
}

export function buildVscodeIconsSubset(full: IconifyJson, usedNames: readonly string[]): IconifyJson {
  const icons: Record<string, unknown> = {}
  const aliases: Record<string, { parent: string; [key: string]: unknown }> = {}
  const queue = [...usedNames]
  const seen = new Set<string>()

  while (queue.length > 0) {
    const name = queue.pop()!
    if (seen.has(name)) continue
    seen.add(name)
    if (name in full.icons) {
      icons[name] = full.icons[name]
    } else if (full.aliases && name in full.aliases) {
      const alias = full.aliases[name]
      aliases[name] = alias
      queue.push(alias.parent)
    }
  }

  const subset: IconifyJson = {
    prefix: full.prefix,
    icons
  }
  if (full.width !== undefined) subset.width = full.width
  if (full.height !== undefined) subset.height = full.height
  if (Object.keys(aliases).length > 0) subset.aliases = aliases
  return subset
}

interface PluginContext {
  addWatchFile(id: string): void
}

export function vscodeIconsSubsetPlugin() {
  const require = createRequire(import.meta.url)
  return {
    name: 'dotcraft-vscode-icons-subset',
    enforce: 'pre' as const,
    resolveId(source: string) {
      return source === TARGET_ID ? VIRTUAL_ID : null
    },
    load(this: PluginContext, id: string) {
      if (id !== VIRTUAL_ID) return null
      this.addWatchFile(FILE_TYPE_ICONS_PATH)
      const source = readFileSync(FILE_TYPE_ICONS_PATH, 'utf8')
      const usedNames = extractUsedVscodeIconNames(source)
      const fullPath = require.resolve('@iconify-json/vscode-icons/icons.json', {
        paths: [process.cwd(), import.meta.dirname]
      })
      const full = JSON.parse(readFileSync(fullPath, 'utf8')) as IconifyJson
      const subset = buildVscodeIconsSubset(full, usedNames)
      return `export const icons = ${JSON.stringify(subset)};\nexport default { icons };`
    }
  }
}
