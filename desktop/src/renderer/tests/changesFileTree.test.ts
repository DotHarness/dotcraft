import { describe, expect, it } from 'vitest'
import { buildChangeTree, orderChangesByTree, type ChangeTreeNode } from '../components/detail/changes/changesFileTree'
import type { TurnFileChange } from '../types/turnDiff'

const workspacePath = 'D:\\repo'

function change(filePath: string): TurnFileChange {
  return {
    key: filePath,
    turnId: 'turn-1',
    patchText: '',
    diff: { filePath, additions: 1, deletions: 0, diffHunks: [], status: 'written' }
  } as TurnFileChange
}

function outline(nodes: ChangeTreeNode[], depth = 0): string[] {
  return nodes.flatMap((node) => [
    `${'  '.repeat(depth)}${node.kind === 'folder' ? `${node.label}/` : node.label}`,
    ...(node.kind === 'folder' ? outline(node.children, depth + 1) : [])
  ])
}

describe('changes file tree', () => {
  const changes = [
    'README.md',
    'D:\\repo\\app\\src\\ui\\forms\\Field.tsx',
    'app/src/ui/forms/inputs/TextInput.tsx',
    'app/src/ui/layout/Stack.tsx',
    'docs/guides/setup.md',
    'docs/reference/api.md',
    'app/src/tests/file10.test.ts',
    'app/src/tests/file9.test.ts'
  ].map(change)

  it('groups files by folder, folders first, and joins single-folder chains', () => {
    expect(outline(buildChangeTree(changes, workspacePath))).toEqual([
      'app/src/',
      '  tests/',
      '    file9.test.ts',
      '    file10.test.ts',
      '  ui/',
      '    forms/',
      '      inputs/',
      '        TextInput.tsx',
      '      Field.tsx',
      '    layout/',
      '      Stack.tsx',
      'docs/',
      '  guides/',
      '    setup.md',
      '  reference/',
      '    api.md',
      'README.md'
    ])
  })

  it('orders the diff column like the tree', () => {
    expect(orderChangesByTree(changes, workspacePath).map((row) => row.key)).toEqual([
      'app/src/tests/file9.test.ts',
      'app/src/tests/file10.test.ts',
      'app/src/ui/forms/inputs/TextInput.tsx',
      'D:\\repo\\app\\src\\ui\\forms\\Field.tsx',
      'app/src/ui/layout/Stack.tsx',
      'docs/guides/setup.md',
      'docs/reference/api.md',
      'README.md'
    ])
  })
})
