import { BrowserUseBackendError } from '../browserUseBackendServer'
import { TOP_FRAME_TARGET, type BrowserFrameTarget } from './frames'
import { browserObservationScript } from './observation'
import type { PageTab } from './pageTab'

const FOCUSED_OPAQUE_FRAME_SOURCE = `(() => {
  const walk = root => {
    const element = root.activeElement
    if (!element) return null
    if (element.shadowRoot) return walk(element.shadowRoot)
    if (element.tagName !== 'IFRAME' && element.tagName !== 'FRAME') return null
    return element.contentDocument ? walk(element.contentDocument) : element
  }
  return walk(document)
})()`

export async function ensureObservationInjected(tab: PageTab, target: BrowserFrameTarget = TOP_FRAME_TARGET): Promise<void> {
  const installed = await tab.executeJavaScript<boolean>(
    'Boolean(window.__dotcraftBrowserUseSnapshot && window.__dotcraftBrowserUseLocator && window.__dotcraftBrowserUseNode && window.__dotcraftBrowserUseFrameRoute)',
    'playwright.inject.check',
    true,
    target).catch(() => false)
  if (installed === true) return
  await tab.executeJavaScript(browserObservationScript(), 'playwright.inject', true, target)
}

export async function frameTargetForHandle(
  tab: PageTab,
  parent: BrowserFrameTarget,
  source: string
): Promise<BrowserFrameTarget | null> {
  try {
    const objectId = await tab.evaluateFrameHandle(parent, source, 'frame.resolve')
    return objectId ? await tab.state.frames.childTarget(tab.send, parent, objectId) : null
  } finally {
    await tab.releaseFrameHandles(parent)
  }
}

export async function locatorOperation(tab: PageTab, descriptor: unknown, operation: unknown, payload: unknown): Promise<unknown> {
  let target = TOP_FRAME_TARGET
  let scoped = descriptor && typeof descriptor === 'object' ? descriptor as Record<string, unknown> : {}
  for (;;) {
    await ensureObservationInjected(tab, target)
    const frameSelectors = Array.isArray(scoped.frameSelectors) ? scoped.frameSelectors : []
    if (!frameSelectors.length) break
    const consumed = await tab.executeJavaScript<number | null>(
      `window.__dotcraftBrowserUseFrameRoute(${JSON.stringify(frameSelectors)})?.consumed ?? null`, 'locator.frame', false, target)
    if (consumed == null) break
    const child = await frameTargetForHandle(tab, target,
      `window.__dotcraftBrowserUseFrameRoute(${JSON.stringify(frameSelectors)})?.frame ?? null`)
    if (!child) throw new Error('Strict mode violation: frameLocator must resolve to one frame.')
    target = child
    scoped = { ...scoped, frameSelectors: frameSelectors.slice(consumed) }
  }
  const value = await tab.executeJavaScript<unknown>(
    `window.__dotcraftBrowserUseLocator(${JSON.stringify(scoped)}, ${JSON.stringify(operation)}, ${JSON.stringify(payload ?? {})})`,
    'locator.operation', true, target)
  if (operation === 'prepareClick' && value && typeof value === 'object') {
    return (await tab.state.frames.mapping(tab.send, target)).point(value as { x: number; y: number })
  }
  if (operation === 'resolve' && Array.isArray(value)) {
    const mapping = await tab.state.frames.mapping(tab.send, target)
    return value.map(item => item?.boundingBox ? { ...item, boundingBox: mapping.box(item.boundingBox) } : item)
  }
  return value
}

export async function focusedFrameTarget(tab: PageTab): Promise<BrowserFrameTarget> {
  let target = TOP_FRAME_TARGET
  for (;;) {
    const child = await frameTargetForHandle(tab, target, FOCUSED_OPAQUE_FRAME_SOURCE)
    if (!child) return target
    target = child
  }
}

export async function domCuaNodeInfo(tab: PageTab, nodeId: unknown): Promise<unknown> {
  const frames = tab.state.frames
  const node = frames.node(String(nodeId ?? ''))
  if (!node || await frames.documentKey(tab.send, node.target) !== node.documentKey) {
    throw BrowserUseBackendError.nodeStale(nodeId)
  }
  await ensureObservationInjected(tab, node.target)
  const info = await tab.executeJavaScript<{ boundingBox?: { x: number; y: number; width: number; height: number } } | null>(
    `window.__dotcraftBrowserUseNode(${JSON.stringify(node.localRef)})`, 'domCua.node', true, node.target)
  if (!info?.boundingBox) return info
  return { ...info, boundingBox: (await frames.mapping(tab.send, node.target)).box(info.boundingBox) }
}
