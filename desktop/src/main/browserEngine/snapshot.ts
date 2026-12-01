import { TOP_FRAME_TARGET, type BrowserFrameTarget } from './frames'
import { ensureObservationInjected, frameTargetForHandle } from './locators'
import { waitForPageReady } from './loadState'
import { stringValue, type PageTab } from './pageTab'

const SNAPSHOT_ELEMENT_LIMIT = 200
const SNAPSHOT_FRAME_LIMIT = 16

interface ElementMatch {
  ref?: string
  index: number
  tagName: string
  tag?: string
  role: string
  name: string
  text: string
  href?: string
  testId?: string
  selector: string
  visible: boolean
  enabled: boolean
  visibleText: string
  ariaName: string
  frameSelectors?: string[]
  boundingBox: { x: number; y: number; width: number; height: number } | null
}

interface FrameSnapshot {
  title: string
  url: string
  bodyText: string
  accessibilitySnapshot: string
  elements: ElementMatch[]
}

export async function domSnapshot(tab: PageTab): Promise<string> {
  await waitForPageReady(tab, {
    operation: 'domSnapshot.ready',
    requireContent: true,
    timeoutMs: tab.timeouts.operationMs
  })
  const snapshot = await frameSnapshot(tab, TOP_FRAME_TARGET, [], SNAPSHOT_ELEMENT_LIMIT, { frames: 0 })
  const elements = snapshot.elements.map((element, index) => ({ ...element, index }))
  const accessibilitySnapshot = snapshot.accessibilitySnapshot || formatAccessibilitySnapshot(elements)
  return JSON.stringify({
    title: snapshot.title,
    url: snapshot.url,
    bodyText: snapshot.bodyText,
    accessibilitySnapshot,
    elements
  }, null, 2)
}

async function frameSnapshot(
  tab: PageTab,
  target: BrowserFrameTarget,
  frameSelectors: string[],
  limit: number,
  budget: { frames: number }
): Promise<FrameSnapshot> {
  const frames = tab.state.frames
  const documentKey = await frames.documentKey(tab.send, target)
  if (!target.hops.length) frames.beginSnapshot(documentKey)
  await ensureObservationInjected(tab, target)
  const rawSnapshot = await tab.executeJavaScript<unknown>(
    `window.__dotcraftBrowserUseSnapshot(${JSON.stringify({ limit })})`,
    'domSnapshot',
    true,
    target)
  const snapshot = normalizeSnapshotPayload(rawSnapshot)
  const mapping = await frames.mapping(tab.send, target)
  snapshot.elements = snapshot.elements.map(element => {
    const selectors = [...frameSelectors, ...(element.frameSelectors ?? [])]
    const ref = element.ref ? frames.nodeId(target, documentKey, element.ref) : undefined
    return {
      ...element,
      ref,
      ...(element.boundingBox ? { boundingBox: mapping.box(element.boundingBox) } : {}),
      ...(selectors.length ? { frameSelectors: selectors } : {})
    }
  })
  const childFrames = (rawSnapshot as { frames?: unknown } | null)?.frames
  if (!Array.isArray(childFrames)) return snapshot
  for (let index = 0; index < childFrames.length && budget.frames < SNAPSHOT_FRAME_LIMIT; index++) {
    const frame = (childFrames[index] ?? {}) as { src?: unknown; name?: unknown; frameSelectors?: unknown }
    const childSelectors = [...frameSelectors, ...(Array.isArray(frame.frameSelectors) ? frame.frameSelectors.map(String) : [])]
    const label = `${JSON.stringify(stringValue(frame.name) || stringValue(frame.src))} [frameSelectors=${JSON.stringify(childSelectors)}]`
    try {
      const child = await frameTargetForHandle(tab, target, `window.__dotcraftBrowserUseOpaqueFrame(${index})`)
      if (!child) continue
      budget.frames++
      const childSnapshot = await frameSnapshot(tab, child, childSelectors, limit - snapshot.elements.length, budget)
      snapshot.elements.push(...childSnapshot.elements)
      const childTree = childSnapshot.accessibilitySnapshot.split('\n').map(line => `  ${line}`).join('\n')
      snapshot.accessibilitySnapshot += `\n- iframe ${label}:\n${childTree}`
      snapshot.bodyText = `${snapshot.bodyText}\n${childSnapshot.bodyText}`.trim().slice(0, 4000)
    } catch (error) {
      const reason = error instanceof Error ? error.message : String(error)
      snapshot.accessibilitySnapshot += `\n- iframe ${label}: unavailable (${reason})`
    }
  }
  return snapshot
}

function normalizeSnapshotPayload(rawSnapshot: unknown): FrameSnapshot {
  const parsed = typeof rawSnapshot === 'string' ? tryParseJson(rawSnapshot) ?? {} : rawSnapshot
  const obj = parsed && typeof parsed === 'object' ? parsed as Record<string, unknown> : {}
  const elements = Array.isArray(obj.elements)
    ? obj.elements.map((item, index) => normalizeElementMatch(item, index))
    : []
  return {
    title: typeof obj.title === 'string' ? obj.title : '',
    url: typeof obj.url === 'string' ? obj.url : '',
    bodyText: typeof obj.bodyText === 'string' ? obj.bodyText : '',
    accessibilitySnapshot: typeof obj.accessibilitySnapshot === 'string' ? obj.accessibilitySnapshot : '',
    elements
  }
}

function tryParseJson(value: string): unknown | null {
  try {
    return JSON.parse(value)
  } catch {
    return null
  }
}

function normalizeElementMatch(value: unknown, index: number): ElementMatch {
  if (!value || typeof value !== 'object') {
    const text = String(value ?? '')
    return {
      index,
      tagName: '',
      tag: '',
      role: '',
      name: text,
      text,
      selector: '',
      visible: true,
      enabled: true,
      visibleText: text,
      ariaName: text,
      boundingBox: null
    }
  }
  const obj = value as Record<string, unknown>
  const boundingBox = obj.boundingBox && typeof obj.boundingBox === 'object'
    ? obj.boundingBox as ElementMatch['boundingBox']
    : null
  const tagName = stringValue(obj.tagName ?? obj.tag)
  const text = stringValue(obj.text ?? obj.visibleText)
  const name = stringValue(obj.name ?? obj.ariaName)
  return {
    ref: typeof obj.ref === 'string' ? obj.ref : undefined,
    index: typeof obj.index === 'number' ? obj.index : index,
    tagName,
    tag: stringValue(obj.tag ?? tagName),
    role: stringValue(obj.role),
    name,
    text,
    href: typeof obj.href === 'string' ? obj.href : undefined,
    testId: typeof obj.testId === 'string' ? obj.testId : undefined,
    selector: stringValue(obj.selector),
    visible: obj.visible !== false,
    enabled: obj.enabled !== false,
    visibleText: stringValue(obj.visibleText ?? text),
    ariaName: stringValue(obj.ariaName ?? name),
    boundingBox,
    ...(Array.isArray(obj.frameSelectors) ? { frameSelectors: obj.frameSelectors.map(String) } : {})
  }
}

function formatAccessibilitySnapshot(elements: ElementMatch[]): string {
  return elements.map((element) => {
    const role = element.role || element.tagName || 'element'
    const label = escapeSnapshotText(element.name || element.text || element.visibleText || element.selector)
    const details = [
      `[ref=${element.ref ?? ''}]`,
      element.href ? `[href=${escapeSnapshotText(element.href)}]` : '',
      element.testId ? `[testId=${escapeSnapshotText(element.testId)}]` : '',
      element.selector ? `[selector=${escapeSnapshotText(element.selector)}]` : '',
      element.enabled ? '' : '[disabled]'
    ].filter(Boolean).join(' ')
    return `- ${role} "${label}" ${details}`.trim()
  }).join('\n')
}

function escapeSnapshotText(value: string): string {
  return value.replace(/\\/g, '\\\\').replace(/"/g, '\\"').slice(0, 160)
}
