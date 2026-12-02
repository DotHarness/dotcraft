export const MAX_NEST_DEPTH = 3

export interface NestedEntry<T> {
  item: T
  depth: number
  rootIndex: number
}

export function nestStartedChats<T>(
  items: readonly T[],
  idOf: (item: T) => string,
  parentOf: (id: string) => string | undefined
): NestedEntry<T>[] {
  const ids = new Set(items.map(idOf))
  const children = new Map<string, T[]>()
  const roots: T[] = []
  for (const item of items) {
    const parent = parentOf(idOf(item))
    if (parent && ids.has(parent)) {
      const siblings = children.get(parent) ?? []
      siblings.push(item)
      children.set(parent, siblings)
    } else {
      roots.push(item)
    }
  }

  const entries: NestedEntry<T>[] = []
  const place = (item: T, depth: number, rootIndex: number): void => {
    entries.push({ item, depth, rootIndex })
    for (const child of children.get(idOf(item)) ?? []) place(child, depth + 1, rootIndex)
  }
  roots.forEach((root, index) => place(root, 0, index))
  return entries
}

export function nestedRootCount(entries: readonly NestedEntry<unknown>[]): number {
  return entries.reduce((count, entry) => (entry.depth === 0 ? count + 1 : count), 0)
}

export interface NestedFamily<T> {
  folded: boolean
  hidden: T[]
}

/** A family holding the open chat stays unfolded so the open chat is never hidden. */
export function foldNestedEntries<T>(
  entries: readonly NestedEntry<T>[],
  idOf: (item: T) => string,
  isFolded: (id: string) => boolean,
  activeId: string | null
): { visible: NestedEntry<T>[]; families: Map<string, NestedFamily<T>> } {
  const holdsActive = new Set<string>()
  const activeIndex = entries.findIndex((entry) => idOf(entry.item) === activeId)
  for (let index = activeIndex - 1, depth = entries[activeIndex]?.depth ?? 0; index >= 0 && depth > 0; index--) {
    if (entries[index].depth >= depth) continue
    depth = entries[index].depth
    holdsActive.add(idOf(entries[index].item))
  }
  const visible: NestedEntry<T>[] = []
  const families = new Map<string, NestedFamily<T>>()
  let folding: { depth: number; family: NestedFamily<T> } | null = null
  entries.forEach((entry, index) => {
    if (folding && entry.depth > folding.depth) {
      folding.family.hidden.push(entry.item)
      return
    }
    folding = null
    visible.push(entry)
    if ((entries[index + 1]?.depth ?? -1) <= entry.depth) return
    const id = idOf(entry.item)
    const family: NestedFamily<T> = { folded: isFolded(id) && !holdsActive.has(id), hidden: [] }
    families.set(id, family)
    if (family.folded) folding = { depth: entry.depth, family }
  })
  return { visible, families }
}

export function previewNestedEntries<T>(
  entries: readonly NestedEntry<T>[],
  count: number,
  idOf: (item: T) => string,
  activeId: string | null
): NestedEntry<T>[] {
  const activeRoot = entries.find((entry) => idOf(entry.item) === activeId)?.rootIndex
  return entries.filter((entry) => entry.rootIndex < count || entry.rootIndex === activeRoot)
}
