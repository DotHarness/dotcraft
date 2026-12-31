import { readFileSync } from 'node:fs'
import { createRequire } from 'node:module'
import { resolve } from 'node:path'
import { describe, expect, it } from 'vitest'
import {
  fileIconName,
  DEFAULT_FILE_ICON,
  DEFAULT_FOLDER_ICON,
  DEFAULT_FOLDER_OPEN_ICON
} from '../utils/fileTypeIcons'
import { buildVscodeIconsSubset, extractUsedVscodeIconNames } from '../../../vscodeIconsSubsetPlugin'

describe('fileIconName', () => {
  it('resolves special names before extensions, from either slash style, with folder and default fallbacks', () => {
    expect(fileIconName('a/b/Component.tsx')).toBe('vscode-icons:file-type-reactts')
    expect(fileIconName('types.d.ts')).toBe('vscode-icons:file-type-typescriptdef')
    expect(fileIconName('package.json')).toBe('vscode-icons:file-type-npm')
    expect(fileIconName('Dockerfile')).toBe('vscode-icons:file-type-docker')
    expect(fileIconName('C:\\proj\\src\\app.py')).toBe('vscode-icons:file-type-python')
    expect(fileIconName('mystery.zzz')).toBe(DEFAULT_FILE_ICON)
    expect(fileIconName('')).toBe(DEFAULT_FILE_ICON)
    expect(fileIconName('src', { dir: true })).toBe(DEFAULT_FOLDER_ICON)
    expect(fileIconName('src', { dir: true, expanded: true })).toBe(DEFAULT_FOLDER_OPEN_ICON)
  })

  it('builds a vscode-icons subset covering every referenced icon without the full collection', () => {
    const source = readFileSync(resolve(import.meta.dirname, '../utils/fileTypeIcons.ts'), 'utf8')
    const usedNames = extractUsedVscodeIconNames(source)
    const require = createRequire(import.meta.url)
    const full = JSON.parse(readFileSync(require.resolve('@iconify-json/vscode-icons/icons.json'), 'utf8'))
    const subset = buildVscodeIconsSubset(full, usedNames)

    expect(usedNames).toContain('default-file')
    expect(usedNames).toContain('default-folder')
    expect(usedNames).toContain('default-folder-opened')
    expect(usedNames).toContain('file-type-typescriptdef')
    for (const name of usedNames) {
      expect(name in subset.icons || (subset.aliases != null && name in subset.aliases)).toBe(true)
    }
    expect(Object.keys(subset.icons).length).toBeLessThan(120)
  })
})
