import { createContext, memo, useContext, useEffect, useMemo, useState } from 'react'
import ReactMarkdown, { defaultUrlTransform, type Components, type Options as MarkdownOptions } from 'react-markdown'
import remarkGfm from 'remark-gfm'
import type { Extension as FromMarkdownExtension } from 'mdast-util-from-markdown'
import { mathFromMarkdown } from 'mdast-util-math'
import type { Extension as MicromarkExtension } from 'micromark-util-types'
import { useT } from '../../contexts/LocaleContext'
import { useConversationStore } from '../../stores/conversationStore'
import { useThreadStore } from '../../stores/threadStore'
import { isBareFileLocationLinkTarget } from '../../../shared/viewer/linkResolver'
import { InlineReferenceLink } from './InlineReferenceLink'
import { CodeBlock, HighlightedCode } from './MarkdownCodeBlock'
import { markdownContainerStyle, markdownElements } from './markdownElements'
import { MarkdownTableBlock, MarkdownTableCell, MarkdownTableHeader } from './MarkdownTableBlock'
import { ReplyMarkdownImage } from './ReplyMarkdownImage'
import { mathSyntax } from './mathSyntax'
import { copySelectionWithMathSource } from './mathCopy'
import { rehypeStreamingFade } from './streamingFade'
import { findTrailingOpenFenceLine, streamingMarkdownBlocks } from './streamingMarkdown'

const MarkdownBlock = memo(ReactMarkdown)
const OpenFenceLine = createContext<number | null>(null)

interface MarkdownRendererProps {
  content: string
  findMessageId?: string
  linkMode?: 'conversation' | 'external'
  containOverflow?: boolean
  enableMermaid?: boolean
  streaming?: boolean
  workspaceImages?: boolean
}

export const MarkdownRenderer = memo(function MarkdownRenderer({
  content,
  findMessageId,
  linkMode = 'conversation',
  containOverflow = false,
  enableMermaid = true,
  streaming = false,
  workspaceImages = false
}: MarkdownRendererProps): JSX.Element {
  const t = useT()
  const workspacePath = useConversationStore((s) => s.workspacePath)
  const remoteWorkspaceActive = useConversationStore((s) => s.remoteWorkspaceActive)
  const activeThreadId = useThreadStore((s) => s.activeThreadId)
  const basePlugins = useKatexPlugins()
  const blocks = useMemo(() => streaming ? streamingMarkdownBlocks(content) : [content], [content, streaming])
  const openFenceLine = streaming ? findTrailingOpenFenceLine(blocks[blocks.length - 1]) : null

  const customComponents = useMemo<Components>(() => ({
    ...baseComponents,
    ...(workspaceImages ? { img: ReplyMarkdownImage } : {}),
    code: function MarkdownCode({ className, node, ...props }) {
      const isFenceOpen = useContext(OpenFenceLine) === node?.position?.start.line
      return className
        ? <HighlightedCode className={className} streaming={isFenceOpen} {...props} />
        : <code style={inlineCodeStyle} {...props} />
    },
    pre: function MarkdownPre({ node, children, ...props }) {
      const isFenceOpen = useContext(OpenFenceLine) === node?.position?.start.line
      return <CodeBlock enableMermaid={enableMermaid} isFenceOpen={isFenceOpen} {...props}>{children}</CodeBlock>
    },
    a({ href, children, ...props }) {
      return (
        <InlineReferenceLink
          href={href}
          workspacePath={workspacePath}
          remoteWorkspaceActive={remoteWorkspaceActive}
          activeThreadId={activeThreadId}
          linkMode={linkMode}
          t={t}
          {...props}
        >
          {children}
        </InlineReferenceLink>
      )
    }
  }), [activeThreadId, enableMermaid, linkMode, remoteWorkspaceActive, t, workspaceImages, workspacePath])

  const options = useMemo<MarkdownOptions>(() => ({
    remarkPlugins,
    rehypePlugins: streaming ? [...basePlugins, rehypeStreamingFade] : basePlugins,
    components: customComponents,
    urlTransform: (url, key) => markdownUrlTransform(url, key, workspaceImages)
  }), [basePlugins, customComponents, streaming, workspaceImages])

  return (
    <div
      className={containOverflow ? 'markdown-body markdown-body--contained' : 'markdown-body'}
      data-find-segment={findMessageId}
      style={containOverflow ? containedMarkdownContainerStyle : markdownContainerStyle}
      onCopy={copySelectionWithMathSource}
    >
      {blocks.map((block, index) => (
        <OpenFenceLine.Provider key={index} value={index === blocks.length - 1 ? openFenceLine : null}>
          {index > 0 && '\n'}
          <MarkdownBlock {...options}>{block}</MarkdownBlock>
        </OpenFenceLine.Provider>
      ))}
    </div>
  )
})

type PluggableList = NonNullable<MarkdownOptions['remarkPlugins']>

function remarkMath(this: { data(): unknown }): void {
  const data = this.data() as { micromarkExtensions?: MicromarkExtension[]; fromMarkdownExtensions?: FromMarkdownExtension[] }
  ;(data.micromarkExtensions ??= []).push(mathSyntax())
  ;(data.fromMarkdownExtensions ??= []).push(mathFromMarkdown())
}

const remarkPlugins: PluggableList = [remarkGfm, remarkMath]

const LINE_BREAK = /^<br\s*\/?>$/i

type HastNode = { type: string; value?: string; children?: HastNode[] }

function rehypeLineBreaks(): (tree: HastNode) => void {
  return replaceLineBreaks
}

function replaceLineBreaks(node: HastNode): void {
  node.children?.forEach((child, index, children) => {
    if (child.type === 'raw' && LINE_BREAK.test(child.value?.trim() ?? '')) {
      children[index] = { type: 'element', tagName: 'br', properties: {}, children: [] } as HastNode
    } else {
      replaceLineBreaks(child)
    }
  })
}

const noRehypePlugins: PluggableList = [rehypeLineBreaks]
let katexPlugins: PluggableList | null = null
let katexLoading: Promise<PluggableList> | null = null

// Until KaTeX loads, formulas show their source as code.
function useKatexPlugins(): PluggableList {
  const [plugins, setPlugins] = useState(katexPlugins)
  useEffect(() => {
    if (plugins) return
    let mounted = true
    katexLoading ??= Promise.all([import('rehype-katex'), import('katex/dist/katex.min.css'), import('./markdownMath.css')])
      .then(([{ default: rehypeKatex }]) => (katexPlugins = [rehypeLineBreaks, rehypeKatex]))
    void katexLoading.then((loaded) => mounted && setPlugins(loaded))
    return () => { mounted = false }
  }, [plugins])
  return plugins ?? noRehypePlugins
}

const inlineCodeStyle: React.CSSProperties = {
  fontFamily: 'var(--font-mono)',
  fontSize: 'var(--text-code-size)',
  backgroundColor: 'var(--bg-tertiary)',
  padding: '2px 6px',
  borderRadius: '6px',
  color: 'var(--text-primary)'
}

const baseComponents: Components = {
  ...markdownElements,
  table: MarkdownTableBlock,

  th: MarkdownTableHeader,
  td: MarkdownTableCell
}

function markdownUrlTransform(url: string, key: string, workspaceImages: boolean): string {
  const trimmed = url.trim()
  if ((key === 'href' || (key === 'src' && workspaceImages)) && isLocalFileTarget(trimmed)) return trimmed
  if (key === 'href' && isBareFileLocationLinkTarget(trimmed)) return trimmed
  return defaultUrlTransform(url)
}

function isLocalFileTarget(value: string): boolean {
  return value.toLowerCase().startsWith('file://') ||
    /^[A-Za-z]:(?:[\\/]|%5C)/i.test(value) ||
    value.startsWith('/') ||
    value.startsWith('\\') ||
    /^%5C/i.test(value)
}

const containedMarkdownContainerStyle: React.CSSProperties = {
  ...markdownContainerStyle,
  minWidth: 0,
  maxWidth: '100%',
  boxSizing: 'border-box',
  overflowWrap: 'anywhere',
  wordBreak: 'break-word'
}
