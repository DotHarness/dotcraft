import type { TurnFileChange } from '../../../types/turnDiff'

export interface ChangeTreeFolder {
  kind: 'folder'
  path: string
  label: string
  children: ChangeTreeNode[]
}

export interface ChangeTreeFile {
  kind: 'file'
  path: string
  label: string
  change: TurnFileChange
}

export type ChangeTreeNode = ChangeTreeFolder | ChangeTreeFile

interface MutableFolder {
  folders: Map<string, MutableFolder>
  files: Array<{ name: string; change: TurnFileChange }>
}

const compareNames = new Intl.Collator(undefined, { numeric: true, sensitivity: 'base' }).compare

export function changeDisplayPath(filePath: string, workspacePath: string): string {
  const fp = filePath.replace(/\\/g, '/')
  if (!workspacePath) return fp
  const ws = workspacePath.replace(/\\/g, '/').replace(/\/+$/, '')
  const windows = /^[a-z]:\//i.test(ws) || ws.startsWith('//')
  const inside = windows ? fp.toLowerCase().startsWith(ws.toLowerCase() + '/') : fp.startsWith(ws + '/')
  return inside ? fp.slice(ws.length + 1) : fp
}

export function buildChangeTree(changes: readonly TurnFileChange[], workspacePath: string): ChangeTreeNode[] {
  const root: MutableFolder = { folders: new Map(), files: [] }
  for (const change of changes) {
    const segments = changeDisplayPath(change.diff.filePath, workspacePath).split('/').filter(Boolean)
    const name = segments.pop()
    if (!name) continue
    let folder = root
    for (const segment of segments) {
      let next = folder.folders.get(segment)
      if (!next) {
        next = { folders: new Map(), files: [] }
        folder.folders.set(segment, next)
      }
      folder = next
    }
    folder.files.push({ name, change })
  }
  return toNodes(root, '')
}

function toNodes(folder: MutableFolder, parentPath: string): ChangeTreeNode[] {
  const folders = [...folder.folders.entries()]
    .sort(([a], [b]) => compareNames(a, b))
    .map(([name, child]): ChangeTreeFolder => {
      let label = name
      let current = child
      while (current.files.length === 0 && current.folders.size === 1) {
        const [nextName, next] = current.folders.entries().next().value as [string, MutableFolder]
        label = `${label}/${nextName}`
        current = next
      }
      const path = parentPath ? `${parentPath}/${label}` : label
      return { kind: 'folder', path, label, children: toNodes(current, path) }
    })
  const files = [...folder.files]
    .sort((a, b) => compareNames(a.name, b.name))
    .map(({ name, change }): ChangeTreeFile => ({
      kind: 'file',
      path: parentPath ? `${parentPath}/${name}` : name,
      label: name,
      change
    }))
  return [...folders, ...files]
}

export function orderChangesByTree(changes: readonly TurnFileChange[], workspacePath: string): TurnFileChange[] {
  const ordered: TurnFileChange[] = []
  const visit = (nodes: ChangeTreeNode[]): void => {
    for (const node of nodes) {
      if (node.kind === 'file') ordered.push(node.change)
      else visit(node.children)
    }
  }
  visit(buildChangeTree(changes, workspacePath))
  return ordered
}
