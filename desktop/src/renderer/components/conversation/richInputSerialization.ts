import { APP_REF_CLASS, BROWSER_REF_CLASS, FILE_REF_CLASS, PLUGIN_REF_CLASS, PROJECT_REF_CLASS, SKILL_REF_CLASS, THREAD_REF_CLASS, isRefElement } from './richInputConstants'
import { APP_ICON_SVG, CHAT_ICON_SVG, GLOBE_ICON_SVG, PLUGIN_ICON_SVG, PROJECT_ICON_SVG, REMOVE_ICON_SVG, SKILL_ICON_SVG } from './refIconSvgs'
import { paintFileRefIcon, referenceBaseName } from './fileRefIconDom'
import type { ComposerDraftSegment } from '../../types/composerDraft'
import { formatProjectMention, splitProjectMentions } from '../../utils/projectReferences'
import { formatThreadMention, splitThreadMentions } from '../../utils/threadReferences'
import { formatAppMention, splitAppMentions } from '../../utils/appMentions'
import { loadDesktopAppIcon, loadedDesktopAppIcon } from '../../utils/desktopAppIcon'
import { browserMentionFromPath, browserMentionName, browserMentionPath, formatBrowserMention, splitBrowserMentions, type BrowserMentionSegment, type BrowserTabMention } from '../../utils/browserMentions'
import { formatPluginMention, splitPluginMentions } from '../../utils/pluginMentions'
import { usePluginStore } from '../../stores/pluginStore'
import { pluginIconUrl } from '../plugins/PluginCatalogItem'
import { BROWSER_LOGO_URLS } from '../ui/browserLogos'
import { useDetailPanelStore } from '../../stores/detailPanelStore'
import { useLinkPreferencesStore } from '../../stores/linkPreferencesStore'
import { openTabFavicon } from '../../utils/pageFavicon'
import { siteFaviconUrl } from '../../utils/webLinks'
import { getSkillIconUrl } from '../../utils/skillIcon'

type RefType = Exclude<ComposerDraftSegment, { type: 'text' | 'browserTab' }>['type']
type Match = { type: 'file' | 'skill'; start: number; end: number; value: string }

export interface RefCatalogSkill {
  name: string
}

export interface ComposerRefCatalog {
  skills?: RefCatalogSkill[]
}

export function serializeSkillMarker(skillName: string): string {
  return `$${skillName}`
}

function pushTextSegment(out: ComposerDraftSegment[], value: string): void {
  if (!value) return
  const prev = out[out.length - 1]
  if (prev?.type === 'text') {
    prev.value += value
    return
  }
  out.push({ type: 'text', value })
}

export function createRefSpan(kind: RefType, value: string, title = value, projectId?: string): HTMLSpanElement {
  const span = document.createElement('span')
  const label = document.createElement('span')
  const iconSlot = document.createElement('span')
  const icon = document.createElement('span')
  const removeIcon = document.createElement('span')
  span.setAttribute('contenteditable', 'false')
  span.setAttribute('data-ref-type', kind)
  // The chip's box comes from the shared .dc-ref* classes in tokens.css; only what
  // differs from the sent-message bubble ref stays inline.
  span.style.cursor = 'default'

  iconSlot.className = 'dc-ref-icon-slot'
  iconSlot.setAttribute('aria-hidden', 'true')
  icon.className = 'dc-ref-icon dc-ref-icon-default'
  removeIcon.className = 'dc-ref-icon dc-ref-icon-remove'
  removeIcon.innerHTML = REMOVE_ICON_SVG

  label.className = 'dc-ref-label'
  if (kind === 'file') {
    span.className = `${FILE_REF_CLASS} dc-ref dc-ref-file`
    span.setAttribute('data-relative-path', value)
    label.textContent = referenceBaseName(value)
    paintFileRefIcon(icon, value, 14)
    span.title = value
  } else if (kind === 'browser') {
    span.className = `${BROWSER_REF_CLASS} dc-ref dc-ref-plugin`
    span.setAttribute('data-browser-path', value)
    span.setAttribute('data-browser-name', title)
    label.textContent = title
    const mention = browserMentionFromPath(value, title)
    if (mention?.type === 'browserTab') paintBrowserTabRefIcon(icon, mention)
    else if (mention) {
      const img = document.createElement('img')
      img.className = 'dc-ref-skill-image'
      img.src = BROWSER_LOGO_URLS[mention.family]
      img.alt = ''
      icon.replaceChildren(img)
    }
    span.title = `@${title}`
  } else if (kind === 'plugin') {
    span.className = `${PLUGIN_REF_CLASS} dc-ref dc-ref-plugin`
    span.setAttribute('data-plugin-key', value)
    span.setAttribute('data-plugin-name', title)
    label.textContent = title
    paintPluginRefIcon(icon, value)
    span.title = `@${title}`
  } else if (kind === 'app') {
    span.className = `${APP_REF_CLASS} dc-ref dc-ref-plugin`
    span.setAttribute('data-app-id', value)
    span.setAttribute('data-app-name', title)
    label.textContent = title
    paintAppRefIcon(icon, value)
    span.title = `@${title}`
  } else if (kind === 'thread') {
    span.className = `${THREAD_REF_CLASS} dc-ref dc-ref-thread`
    span.setAttribute('data-thread-id', value)
    span.setAttribute('data-thread-title', title)
    if (projectId) span.setAttribute('data-project-id', projectId)
    label.textContent = title
    icon.innerHTML = CHAT_ICON_SVG
  } else if (kind === 'project') {
    span.className = `${PROJECT_REF_CLASS} dc-ref dc-ref-project`
    span.setAttribute('data-project-id', value)
    span.setAttribute('data-project-name', title)
    label.textContent = title
    icon.innerHTML = PROJECT_ICON_SVG
    span.title = title
  } else {
    span.className = `${SKILL_REF_CLASS} dc-ref dc-ref-skill`
    span.setAttribute('data-skill', value)
    label.textContent = value
    paintSkillRefIcon(icon, value)
    span.title = `$${value}`
  }
  iconSlot.append(icon, removeIcon)
  span.append(iconSlot, label)
  return span
}

function paintBrowserTabRefIcon(icon: HTMLElement, mention: BrowserTabMention): void {
  const { favicons } = useLinkPreferencesStore.getState().preferences
  const src = openTabFavicon(useDetailPanelStore.getState().byThread, mention)
    ?? (favicons ? siteFaviconUrl(mention.url) : null)
  if (!src) {
    icon.innerHTML = GLOBE_ICON_SVG
    return
  }
  const img = document.createElement('img')
  img.className = 'dc-ref-skill-image'
  img.alt = ''
  img.referrerPolicy = 'no-referrer'
  img.onerror = () => { icon.innerHTML = GLOBE_ICON_SVG }
  img.src = src
  icon.replaceChildren(img)
}

function paintAppRefIcon(icon: HTMLElement, appId: string): void {
  const paint = (src: string | null): void => {
    if (!src) return
    const img = document.createElement('img')
    img.className = 'dc-ref-skill-image'
    img.src = src
    img.alt = ''
    icon.replaceChildren(img)
  }
  icon.innerHTML = APP_ICON_SVG
  const ready = loadedDesktopAppIcon(appId)
  if (ready) paint(ready)
  else void loadDesktopAppIcon(appId).then(paint)
}

export function paintPluginRefIcon(icon: HTMLElement, pluginKey: string): void {
  const plugin = usePluginStore.getState().plugins.find((entry) => entry.key === pluginKey)
  const iconUrl = plugin ? pluginIconUrl(plugin) : null
  if (!iconUrl) {
    icon.innerHTML = PLUGIN_ICON_SVG
    return
  }
  if (icon.querySelector('img')?.getAttribute('src') === iconUrl) return
  const img = document.createElement('img')
  img.className = 'dc-ref-skill-image'
  img.src = iconUrl
  img.alt = ''
  icon.replaceChildren(img)
}

export function paintSkillRefIcon(icon: HTMLElement, skillName: string): void {
  const iconUrl = getSkillIconUrl(skillName)
  if (!iconUrl) {
    icon.innerHTML = SKILL_ICON_SVG
    return
  }
  if (icon.querySelector('img')?.getAttribute('src') === iconUrl) return
  const img = document.createElement('img')
  img.className = 'dc-ref-skill-image'
  img.src = iconUrl
  img.alt = ''
  icon.replaceChildren(img)
}

function browserMentionOf(chip: HTMLElement): BrowserMentionSegment | null {
  return browserMentionFromPath(chip.getAttribute('data-browser-path') ?? '', chip.getAttribute('data-browser-name') ?? '')
}

export function collectComposerDraftSegments(root: HTMLElement): ComposerDraftSegment[] {
  const out: ComposerDraftSegment[] = []
  const walk = (node: Node): void => {
    if (node.nodeType === Node.TEXT_NODE) {
      pushTextSegment(out, node.textContent ?? '')
      return
    }
    if (!(node instanceof HTMLElement)) return
    if (node.classList.contains(FILE_REF_CLASS)) {
      const relativePath = node.getAttribute('data-relative-path') ?? ''
      if (relativePath) out.push({ type: 'file', relativePath })
      return
    }
    if (node.classList.contains(SKILL_REF_CLASS)) {
      const skillName = node.getAttribute('data-skill') ?? ''
      if (skillName) out.push({ type: 'skill', skillName })
      return
    }
    if (node.classList.contains(BROWSER_REF_CLASS)) {
      const mention = browserMentionOf(node)
      if (mention) out.push(mention)
      return
    }
    if (node.classList.contains(PLUGIN_REF_CLASS)) {
      const pluginKey = node.getAttribute('data-plugin-key') ?? ''
      const name = node.getAttribute('data-plugin-name') ?? pluginKey
      if (pluginKey) out.push({ type: 'plugin', pluginKey, name })
      return
    }
    if (node.classList.contains(APP_REF_CLASS)) {
      const appId = node.getAttribute('data-app-id') ?? ''
      if (appId) out.push({ type: 'app', appId, name: node.getAttribute('data-app-name') ?? appId })
      return
    }
    if (node.classList.contains(THREAD_REF_CLASS)) {
      const threadId = node.getAttribute('data-thread-id') ?? ''
      const threadProjectId = node.getAttribute('data-project-id') || undefined
      if (threadId) {
        out.push({
          type: 'thread',
          threadId,
          title: node.getAttribute('data-thread-title') ?? threadId,
          ...(threadProjectId ? { projectId: threadProjectId } : {})
        })
      }
      return
    }
    if (node.classList.contains(PROJECT_REF_CLASS)) {
      const projectId = node.getAttribute('data-project-id') ?? ''
      if (projectId) out.push({ type: 'project', projectId, name: node.getAttribute('data-project-name') ?? projectId })
      return
    }
    if (node.tagName === 'BR') {
      pushTextSegment(out, '\n')
      return
    }
    for (const child of Array.from(node.childNodes)) {
      walk(child)
    }
  }
  for (const child of Array.from(root.childNodes)) {
    walk(child)
  }
  return out
}

export function stringifyComposerDraftSegments(segments: ComposerDraftSegment[]): string {
  let out = ''
  for (const seg of segments) {
    if (seg.type === 'text') out += seg.value
    else if (seg.type === 'file') out += `@${seg.relativePath}`
    else if (seg.type === 'thread') out += formatThreadMention(seg.threadId, seg.title, seg.projectId)
    else if (seg.type === 'project') out += formatProjectMention(seg.projectId, seg.name)
    else if (seg.type === 'browser' || seg.type === 'browserTab') out += formatBrowserMention(seg)
    else if (seg.type === 'plugin') out += formatPluginMention(seg.name, seg.pluginKey)
    else if (seg.type === 'app') out += formatAppMention(seg)
    else out += serializeSkillMarker(seg.skillName)
  }
  return out
}

type BuildEditorFragmentOptions = {
  addSpacers?: boolean
}

export function buildEditorFragmentFromSegments(
  segments: ComposerDraftSegment[],
  options: BuildEditorFragmentOptions = {}
): DocumentFragment {
  const frag = document.createDocumentFragment()
  const { addSpacers = false } = options
  for (const seg of segments) {
    if (seg.type === 'text') {
      if (seg.value.length > 0) {
        frag.appendChild(document.createTextNode(seg.value))
      }
      continue
    }
    if (seg.type === 'file') {
      frag.appendChild(createRefSpan('file', seg.relativePath))
      if (addSpacers) frag.appendChild(document.createTextNode('\u00a0'))
      continue
    }
    if (seg.type === 'thread') {
      frag.appendChild(createRefSpan('thread', seg.threadId, seg.title, seg.projectId))
      if (addSpacers) frag.appendChild(document.createTextNode('\u00a0'))
      continue
    }
    if (seg.type === 'project') {
      frag.appendChild(createRefSpan('project', seg.projectId, seg.name))
      if (addSpacers) frag.appendChild(document.createTextNode('\u00a0'))
      continue
    }
    if (seg.type === 'browser' || seg.type === 'browserTab') {
      frag.appendChild(createRefSpan('browser', browserMentionPath(seg), browserMentionName(seg)))
      if (addSpacers) frag.appendChild(document.createTextNode('\u00a0'))
      continue
    }
    if (seg.type === 'plugin') {
      frag.appendChild(createRefSpan('plugin', seg.pluginKey, seg.name))
      if (addSpacers) frag.appendChild(document.createTextNode('\u00a0'))
      continue
    }
    if (seg.type === 'app') {
      frag.appendChild(createRefSpan('app', seg.appId, seg.name))
      if (addSpacers) frag.appendChild(document.createTextNode('\u00a0'))
      continue
    }
    frag.appendChild(createRefSpan('skill', seg.skillName))
    if (addSpacers) frag.appendChild(document.createTextNode('\u00a0'))
  }
  return frag
}

export function replaceEditorContentFromSegments(root: HTMLElement, segments: ComposerDraftSegment[]): void {
  root.innerHTML = ''
  root.appendChild(buildEditorFragmentFromSegments(segments))
}

function findNextFileRef(text: string, from: number): Match | null {
  let i = from
  while (i < text.length) {
    if (text[i] === '@' && (i === 0 || /\s/.test(text[i - 1]!))) {
      let j = i + 1
      while (j < text.length && !/\s/.test(text[j]!)) {
        j++
      }
      const relativePath = text.slice(i + 1, j)
      if (relativePath.length > 0) {
        return { type: 'file', start: i, end: j, value: relativePath }
      }
    }
    i++
  }
  return null
}

function normalizeSkillToken(token: string): string {
  return token.trim().replace(/^[$/]+/, '').toLowerCase()
}

function skillCatalogSet(skills: RefCatalogSkill[] | undefined): Set<string> {
  const set = new Set<string>()
  for (const skill of skills ?? []) {
    const name = normalizeSkillToken(skill.name)
    if (name) set.add(name)
  }
  return set
}

function findNextSkillRefWithCatalog(text: string, from: number, skills: Set<string>): Match | null {
  let i = from
  while (i < text.length) {
    if (text[i] === '$' && (i === 0 || /\s/.test(text[i - 1]!))) {
      let j = i + 1
      while (j < text.length && /[a-z0-9_-]/i.test(text[j]!)) {
        j++
      }
      const skillName = text.slice(i + 1, j)
      if (skillName.length > 0 && skills.has(normalizeSkillToken(skillName))) {
        return {
          type: 'skill',
          start: i,
          end: j,
          value: skillName
        }
      }
    }
    i++
  }
  return null
}

function findNextSlashRefWithCatalog(
  text: string,
  from: number,
  skills: Set<string>
): Match | null {
  let i = from
  while (i < text.length) {
    if (text[i] === '/' && (i === 0 || /\s/.test(text[i - 1]!))) {
      let j = i + 1
      while (j < text.length && !/\s/.test(text[j]!)) {
        j++
      }
      const token = text.slice(i, j)
      if (/^\/[a-z0-9][a-z0-9-]*$/i.test(token) && skills.has(normalizeSkillToken(token))) {
        return { type: 'skill', start: i, end: j, value: token.slice(1) }
      }
    }
    i++
  }
  return null
}

export function parseComposerTextWithCatalog(
  text: string,
  catalog: ComposerRefCatalog
): ComposerDraftSegment[] {
  const skills = skillCatalogSet(catalog.skills)
  return splitThreadMentions(text).flatMap((piece) => (
    piece.type === 'thread'
      ? [piece]
      : splitProjectMentions(piece.value).flatMap((projPiece) => (
        projPiece.type === 'project'
          ? [projPiece]
          : splitBrowserMentions(projPiece.value).flatMap((part) => (
            part.type !== 'text'
              ? [part]
              : splitAppMentions(part.value).flatMap((appPart) => (
                appPart.type === 'app'
                  ? [appPart]
                  : splitPluginMentions(appPart.value).flatMap((pluginPart) => (
                    pluginPart.type === 'plugin' ? [pluginPart] : parseRefsWithCatalog(pluginPart.value, skills)
                  ))
              ))
          ))
      ))
  ))
}

function parseRefsWithCatalog(text: string, skills: Set<string>): ComposerDraftSegment[] {
  const out: ComposerDraftSegment[] = []
  let cursor = 0

  while (cursor < text.length) {
    const matches = [
      findNextFileRef(text, cursor),
      findNextSlashRefWithCatalog(text, cursor, skills),
      findNextSkillRefWithCatalog(text, cursor, skills)
    ].filter((match): match is Match => match != null)

    if (matches.length === 0) {
      pushTextSegment(out, text.slice(cursor))
      break
    }

    const next = matches.reduce((best, match) => {
      if (match.start < best.start) return match
      return best
    })

    if (next.start > cursor) {
      pushTextSegment(out, text.slice(cursor, next.start))
    }

    if (next.type === 'file') {
      out.push({ type: 'file', relativePath: next.value })
    } else {
      out.push({ type: 'skill', skillName: next.value })
    }

    cursor = next.end
  }

  return out
}

export function serializeEditor(root: HTMLElement): string {
  let out = ''
  const walk = (node: Node): void => {
    if (node.nodeType === Node.TEXT_NODE) {
      out += node.textContent ?? ''
      return
    }
    if (node.nodeType !== Node.ELEMENT_NODE) return
    const el = node as HTMLElement
    if (el.tagName === 'STYLE' || el.tagName === 'SCRIPT') {
      return
    }
    if (isRefElement(el)) {
      out += serializeRef(el)
      return
    }
    if (el.tagName === 'BR') {
      out += '\n'
      return
    }
    for (const c of Array.from(el.childNodes)) {
      walk(c)
    }
  }
  for (const c of Array.from(root.childNodes)) {
    walk(c)
  }
  return out
}

function serializeRef(el: HTMLElement): string {
  if (el.classList.contains(FILE_REF_CLASS)) {
    const p = el.getAttribute('data-relative-path') ?? ''
    return p ? `@${p}` : ''
  }
  if (el.classList.contains(THREAD_REF_CLASS)) {
    const threadId = el.getAttribute('data-thread-id') ?? ''
    const projectId = el.getAttribute('data-project-id') || undefined
    return threadId ? formatThreadMention(threadId, el.getAttribute('data-thread-title') ?? threadId, projectId) : ''
  }
  if (el.classList.contains(PROJECT_REF_CLASS)) {
    const projectId = el.getAttribute('data-project-id') ?? ''
    return projectId ? formatProjectMention(projectId, el.getAttribute('data-project-name') ?? projectId) : ''
  }
  if (el.classList.contains(BROWSER_REF_CLASS)) {
    const mention = browserMentionOf(el)
    return mention ? formatBrowserMention(mention) : ''
  }
  if (el.classList.contains(PLUGIN_REF_CLASS)) {
    const pluginKey = el.getAttribute('data-plugin-key') ?? ''
    const name = el.getAttribute('data-plugin-name') ?? pluginKey
    return pluginKey ? formatPluginMention(name, pluginKey) : ''
  }
  if (el.classList.contains(APP_REF_CLASS)) {
    const appId = el.getAttribute('data-app-id') ?? ''
    return appId ? formatAppMention({ type: 'app', appId, name: el.getAttribute('data-app-name') ?? appId }) : ''
  }
  const skill = el.getAttribute('data-skill') ?? ''
  return skill ? serializeSkillMarker(skill) : ''
}

/**
 * Trims the editor subtree so {@link serializeEditor} length is <= max, preserving
 * file-ref spans when they fit entirely before the cut (never replaces the whole editor with plain text).
 */
export function truncateEditorDomToSerializedLength(root: HTMLElement, max: number): void {
  if (serializeEditor(root).length <= max) return

  let remaining = max

  function removeTrailingAfter(node: Node): void {
    let cur: Node | null = node
    while (cur && cur !== root) {
      while (cur.nextSibling) {
        cur.nextSibling.remove()
      }
      cur = cur.parentNode
    }
  }

  function process(node: Node): boolean {
    if (remaining <= 0) {
      node.parentNode?.removeChild(node)
      return false
    }
    if (node.nodeType === Node.TEXT_NODE) {
      const t = node.textContent ?? ''
      if (t.length <= remaining) {
        remaining -= t.length
        if (remaining === 0) {
          removeTrailingAfter(node)
          return false
        }
        return true
      }
      node.textContent = t.slice(0, remaining)
      remaining = 0
      removeTrailingAfter(node)
      return false
    }
    if (node.nodeType !== Node.ELEMENT_NODE) return true
    const el = node as HTMLElement
    if (el.tagName === 'STYLE' || el.tagName === 'SCRIPT') {
      return true
    }
    if (isRefElement(el)) {
      const len = serializeRef(el).length
      if (len <= remaining) {
        remaining -= len
        if (remaining === 0) {
          removeTrailingAfter(el)
          return false
        }
        return true
      }
      removeTrailingAfter(el)
      el.remove()
      remaining = 0
      return false
    }
    if (el.tagName === 'BR') {
      if (remaining >= 1) {
        remaining -= 1
        if (remaining === 0) {
          removeTrailingAfter(el)
          return false
        }
        return true
      }
      removeTrailingAfter(el)
      el.remove()
      remaining = 0
      return false
    }
    const children = Array.from(node.childNodes)
    for (let i = 0; i < children.length; i++) {
      const child = children[i]!
      const cont = process(child)
      if (!cont) {
        for (let j = i + 1; j < children.length; j++) {
          children[j]!.remove()
        }
        return false
      }
    }
    return true
  }

  const top = Array.from(root.childNodes)
  for (let i = 0; i < top.length; i++) {
    const cont = process(top[i]!)
    if (!cont) {
      for (let j = i + 1; j < top.length; j++) {
        top[j]!.remove()
      }
      break
    }
  }
}
