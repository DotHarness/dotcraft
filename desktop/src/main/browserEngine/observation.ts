import { createRequire } from 'node:module'
import { dirname, join } from 'node:path'

declare const window: any
declare const document: any
declare const location: any
type Element = any
type HTMLElement = any
type HTMLIFrameElement = any
type Document = any
type ShadowRoot = any

let observationScript: string | undefined

// Loaded on first use so the Node REPL process starts without resolving playwright-core.
export function browserObservationScript(): string {
  if (observationScript) return observationScript
  const require = createRequire(import.meta.url)
  const playwrightCoreRoot = dirname(require.resolve('playwright-core/package.json'))
  const { source } = require(join(playwrightCoreRoot, 'lib/generated/injectedScriptSource.js')) as { source: string }
  observationScript = browserObservationSource(source)
  return observationScript
}

function browserObservationSource(playwrightSource: string): string {
  return `(() => {
    const module = { exports: {} };
    ${playwrightSource}
    const injected = new (module.exports.InjectedScript())(globalThis, {
      isUnderTest: false, sdkLanguage: 'javascript', testIdAttributeName: 'data-testid',
      stableRafCount: 2, browserName: 'chromium', isUtilityWorld: false, customEngines: []
    });
    (${installObservation.toString()})(injected, { getAriaRole, getElementAccessibleName });
    return true;
  })()`
}

// Serialized into the page; all dependencies are passed explicitly.
function installObservation(injected: any, semantics: any): void {
  const host = window as any
  const nodes = new Map<string, Element>()
  const refs = new WeakMap<Element, string>()
  let nextRef = 0
  const normalize = (value: unknown): string => String(value ?? '').replace(/\s+/g, ' ').trim()
  const state = (element: Element, name: string): boolean => injected.elementState(element, name).matches
  const box = (element: Element): { x: number; y: number; width: number; height: number } => {
    const rect = element.getBoundingClientRect()
    let x = rect.left
    let y = rect.top
    let view = element.ownerDocument.defaultView
    while (view && view !== window) {
      const frame = view.frameElement as HTMLElement | null
      if (!frame) break
      const bounds = frame.getBoundingClientRect()
      x += bounds.left + frame.clientLeft
      y += bounds.top + frame.clientTop
      view = frame.ownerDocument.defaultView
    }
    return { x, y, width: rect.width, height: rect.height }
  }
  const visible = (element: Element): boolean => {
    if (!state(element, 'visible')) return false
    let view = element.ownerDocument.defaultView
    while (view && view !== window) {
      const frame = view.frameElement
      if (!frame || !state(frame, 'visible')) return false
      view = frame.ownerDocument.defaultView
    }
    return true
  }
  const selectorOf = (element: Element): string => {
    const tagName = element.tagName.toLowerCase()
    try { return injected.generateSelectorSimple(element) || tagName } catch { return tagName }
  }
  const info = (element: Element, index: number): any => {
    const tagName = element.tagName.toLowerCase()
    const name = semantics.getElementAccessibleName(element, false)
    const text = normalize((element as HTMLElement).innerText ?? element.textContent)
    const selector = selectorOf(element)
    return {
      index, tagName, tag: tagName, role: semantics.getAriaRole(element) || '', name,
      text, visibleText: text, ariaName: name, selector, visible: visible(element),
      enabled: state(element, 'enabled'), boundingBox: box(element),
      href: element.getAttribute('href') ?? undefined, testId: element.getAttribute('data-testid') ?? undefined,
      attributes: Object.fromEntries(Array.from(element.attributes).map((attribute: any) => [attribute.name, attribute.value]))
    }
  }
  const matcher = (text: string, input: any): boolean => {
    if (input?.pattern != null) return new RegExp(input.pattern, input.flags).test(text)
    const value = normalize(input?.value ?? input)
    return input?.exact ? normalize(text) === value : normalize(text).toLowerCase().includes(value.toLowerCase())
  }
  const quoted = (value: unknown, exact: boolean): string => `${JSON.stringify(String(value ?? ''))}${exact ? 's' : 'i'}`
  const query = (selector: string, root: Document | Element): Element[] => injected.querySelectorAll(injected.parseSelector(selector), root)
  const resolve = (descriptor: any, root: Document | Element = document, frames = true): Element[] => {
    if (frames) {
      for (const selector of descriptor.frameSelectors ?? []) {
        const matches = query(selector, root)
        if (matches.length !== 1) throw new Error('Strict mode violation: frameLocator must resolve to one frame.')
        const frame = matches[0] as HTMLIFrameElement
        if (!frame.contentDocument) throw new Error('Frame is not accessible from this document.')
        root = frame.contentDocument
      }
    }
    let result: Element[]
    switch (descriptor.kind) {
      case 'chain': result = resolve(descriptor.parent, root, false).flatMap(parent => resolve(descriptor.child, parent, false)); break
      case 'and': { const right = new Set(resolve(descriptor.right, root, false)); result = resolve(descriptor.left, root, false).filter(element => right.has(element)); break }
      case 'or': result = [...new Set([...resolve(descriptor.left, root, false), ...resolve(descriptor.right, root, false)])]; break
      case 'role': result = query(`internal:role=${descriptor.value}${descriptor.name != null ? `[name=${quoted(descriptor.name, descriptor.exact)}]` : ''}`, root); break
      case 'text': result = query(`internal:text=${quoted(descriptor.value, descriptor.exact)}`, root); break
      case 'label': result = query(`internal:label=${quoted(descriptor.value, descriptor.exact)}`, root); break
      case 'placeholder': result = query(`internal:attr=[placeholder=${quoted(descriptor.value, descriptor.exact)}]`, root); break
      case 'testId': result = query(`internal:testid=[data-testid=${quoted(descriptor.value, true)}]`, root); break
      default: result = query(descriptor.value || '*', root)
    }
    for (const filter of descriptor.filters ?? []) {
      if (filter.kind === 'has' || filter.kind === 'hasNot') result = result.filter(element => (resolve(filter.descriptor, element, false).length > 0) === (filter.kind === 'has'))
      else if (filter.kind === 'hasText' || filter.kind === 'hasNotText') result = result.filter(element => matcher(element.textContent || '', filter.matcher ?? filter.value) === (filter.kind === 'hasText'))
      else if (filter.kind === 'visible') result = result.filter(element => visible(element) === filter.value)
    }
    if (Number.isInteger(descriptor.index)) {
      const element = result.at(descriptor.index)
      result = element ? [element] : []
    }
    return [...new Set(result)]
  }
  let opaqueFrames: Element[] = []
  const snapshot = (options: any = {}): any => {
    nodes.clear()
    opaqueFrames = []
    const limit = Number.isInteger(options.limit) ? options.limit : 200
    const elements: any[] = []
    const aria: string[] = []
    const frames: any[] = []
    const visit = (root: Document | ShadowRoot, frameSelectors: string[]): void => {
      const body = root.nodeType === 9 ? (root as Document).body : null
      if (body) aria.push(injected.ariaSnapshot(body, { mode: 'default' }))
      for (const element of Array.from(root.querySelectorAll('*')) as Element[]) {
        if (!visible(element)) continue
        const role = semantics.getAriaRole(element)
        if (role && !['generic', 'none', 'presentation'].includes(role) && elements.length < limit) {
          let ref = refs.get(element)
          if (!ref) {
            ref = `e${++nextRef}`
            refs.set(element, ref)
          }
          nodes.set(ref, element)
          elements.push({ ...info(element, elements.length), ref, node_id: ref, ...(frameSelectors.length ? { frameSelectors } : {}) })
        }
        if (element.shadowRoot) visit(element.shadowRoot, frameSelectors)
        if (element.tagName === 'IFRAME' || element.tagName === 'FRAME') {
          const frame = element as HTMLIFrameElement
          const selectors = [...frameSelectors, selectorOf(frame)]
          if (frame.contentDocument) {
            visit(frame.contentDocument, selectors)
          } else {
            opaqueFrames.push(frame)
            frames.push({ src: frame.src || '', name: semantics.getElementAccessibleName(frame, false), frameSelectors: selectors })
          }
        }
      }
    }
    visit(document, [])
    return {
      title: document.title, url: location.href, bodyText: normalize(document.body?.innerText).slice(0, 4000),
      accessibilitySnapshot: aria.join('\n'), elements, frames
    }
  }
  const frameRoute = (frameSelectors: string[]): any => {
    let root: Document = document
    for (let index = 0; index < frameSelectors.length; index++) {
      const matches = query(frameSelectors[index], root)
      if (matches.length !== 1) throw new Error('Strict mode violation: frameLocator must resolve to one frame.')
      const frame = matches[0] as HTMLIFrameElement
      if (!frame.contentDocument) return { consumed: index + 1, frame }
      root = frame.contentDocument
    }
    return null
  }
  const ensure = (element: Element, names: string[]): void => {
    for (const name of names) {
      if (!(name === 'visible' ? visible(element) : state(element, name))) throw new Error(`Element is not ${name}`)
    }
  }
  const settle = async (element: Element): Promise<void> => {
    const view = element.ownerDocument.defaultView
    let rect = element.getBoundingClientRect()
    let steady = 0
    for (let frame = 0; frame < 10 && steady < 2; frame++) {
      await new Promise<void>(done => {
        const timer = setTimeout(done, 50)
        view.requestAnimationFrame(() => { clearTimeout(timer); done() })
      })
      const next = element.getBoundingClientRect()
      steady = next.left === rect.left && next.top === rect.top && next.width === rect.width && next.height === rect.height ? steady + 1 : 0
      rect = next
    }
  }
  const focused = (element: Element): boolean => {
    for (let node: any = element; node; node = node.getRootNode().host) {
      if (node.getRootNode().activeElement !== node) return false
    }
    return true
  }
  const operation = async (descriptor: any, action: string, payload: any = {}): Promise<any> => {
    const elements = resolve(descriptor)
    if (action === 'resolve') return elements.map(info)
    if (elements.length !== 1) throw new Error(`Strict mode violation: locator resolved to ${elements.length} elements.`)
    const element = elements[0] as HTMLElement
    switch (action) {
      case 'textContent': return element.textContent
      case 'innerText': return element.innerText
      case 'getAttribute': return element.getAttribute(payload.name)
      case 'isEnabled': return state(element, 'enabled')
      case 'checked': {
        const checked = injected.elementState(element, 'checked')
        return { checked: !!checked.matches, isRadio: !!checked.isRadio }
      }
      case 'prepareClick': {
        const required = payload.force ? [] : ['visible', 'enabled']
        ensure(element, required)
        element.scrollIntoView({ block: 'center', inline: 'nearest', behavior: 'instant' })
        await settle(element)
        ensure(element, required)
        const { x, y, width, height } = box(element)
        if (width <= 0 || height <= 0) throw new Error('Element does not have a clickable bounding box')
        return { x: Math.max(0, x + width / 2), y: Math.max(0, y + height / 2) }
      }
      case 'focus': {
        ensure(element, payload.requireEditable ? ['visible', 'enabled', 'editable'] : ['visible', 'enabled'])
        const target = injected.retarget(element, 'follow-label')
        if (!target) throw new Error('Element is not connected')
        element.scrollIntoView({ block: 'center', inline: 'nearest' })
        const result = injected.focusNode(target, false)
        if (result !== 'done') throw new Error(String(result))
        if (!focused(target)) throw new Error('Element is not focused')
        return null
      }
      case 'fill': {
        ensure(element, ['visible', 'enabled', 'editable'])
        element.scrollIntoView({ block: 'center', inline: 'nearest' })
        const result = injected.fill(element, payload.value)
        if (result !== 'done' && result !== 'needsinput') throw new Error(String(result))
        return { needsInput: result === 'needsinput' }
      }
      case 'selectOption': return injected.selectOptions(element, payload.values)
      default: throw new Error(`UnsupportedApi: locator operation ${action}`)
    }
  }
  host.__dotcraftBrowserUseSnapshot = snapshot
  host.__dotcraftBrowserUseLocator = operation
  host.__dotcraftBrowserUseOpaqueFrame = (index: number) => opaqueFrames[index] ?? null
  host.__dotcraftBrowserUseFrameRoute = frameRoute
  host.__dotcraftBrowserUseNode = (id: string) => {
    const element = nodes.get(id)
    if (!element?.isConnected) throw new Error('NodeStale: take a fresh visible DOM snapshot.')
    element.scrollIntoView({ block: 'center', inline: 'center' })
    return info(element, 0)
  }
}
