import { Fragment, useMemo, useRef, useState, type HTMLAttributes, type ReactNode } from 'react'
import { WrapText } from 'lucide-react'
import { useT } from '../../contexts/LocaleContext'
import { CopyButton } from '../ui/CopyButton'
import { IconButton } from '../ui/IconButton'
import { LineSpans } from '../code/CodeSpans'
import { isPlainLanguage, resolveLanguage, useFenceHighlight } from '../../highlight'
import { MermaidDiagram } from './MermaidDiagram'
import { useNearMessageViewport } from './useNearMessageViewport'
import { extractText, getCodeBlockLanguage, isMermaidLanguage } from './markdownText'

export function CodeBlock({
  children,
  enableMermaid,
  isFenceOpen = false,
  ...props
}: HTMLAttributes<HTMLPreElement> & { enableMermaid?: boolean; isFenceOpen?: boolean }): JSX.Element {
  const language = getCodeBlockLanguage(children)
  if (enableMermaid && language && isMermaidLanguage(language, isFenceOpen)) {
    return (
      <MermaidDiagram
        source={extractText(children)}
        streaming={isFenceOpen}
        renderSource={(leadingActions) => (
          <PlainCodeBlock leadingActions={leadingActions} {...props}>
            {children}
          </PlainCodeBlock>
        )}
      />
    )
  }

  return <PlainCodeBlock {...props}>{children}</PlainCodeBlock>
}

export function PlainCodeBlock({
  children,
  leadingActions,
  style,
  ...props
}: HTMLAttributes<HTMLPreElement> & { leadingActions?: ReactNode }): JSX.Element {
  const t = useT()
  const [wordWrap, setWordWrap] = useState(true)
  const [hovered, setHovered] = useState(false)
  const [focusedWithin, setFocusedWithin] = useState(false)

  const wrapLabel = t(wordWrap ? 'markdown.disableWordWrap' : 'markdown.enableWordWrap')
  const actionsVisible = hovered || focusedWithin

  return (
    <div
      data-testid="markdown-code-block"
      onMouseEnter={() => setHovered(true)}
      onMouseLeave={() => setHovered(false)}
      onFocusCapture={() => setFocusedWithin(true)}
      onBlurCapture={(event) => {
        if (!event.currentTarget.contains(event.relatedTarget)) {
          setFocusedWithin(false)
        }
      }}
      style={{ position: 'relative', minWidth: 0, maxWidth: '100%', margin: '8px 0 10px' }}
    >
      <pre
        className="dc-code"
        style={{
          maxWidth: '100%',
          boxSizing: 'border-box',
          backgroundColor: 'var(--code-block-bg)',
          borderRadius: '10px',
          padding: '12px 14px',
          paddingRight: leadingActions ? '100px' : '72px',
          overflowX: wordWrap ? 'hidden' : 'auto',
          whiteSpace: wordWrap ? 'pre-wrap' : 'pre',
          overflowWrap: wordWrap ? 'anywhere' : 'normal',
          fontFamily: 'var(--font-mono)',
          fontSize: 'var(--text-code-size)',
          lineHeight: 'var(--text-code-line-height)',
          margin: 0,
          ...style
        }}
        {...props}
      >
        {children}
      </pre>
      <div
        data-testid="markdown-code-actions"
        style={{
          position: 'absolute',
          top: '6px',
          right: '8px',
          display: 'flex',
          alignItems: 'center',
          gap: '4px',
          opacity: actionsVisible ? 1 : 0,
          pointerEvents: actionsVisible ? 'auto' : 'none',
          transition: 'opacity 120ms ease'
        }}
      >
        {leadingActions}
        <IconButton
          size={24}
          radius={6}
          icon={<WrapText size={14} aria-hidden />}
          label={wrapLabel}
          tooltipLabel={wrapLabel}
          tooltipPlacement="top"
          active={wordWrap}
          activeTone="neutral"
          aria-pressed={wordWrap}
          onClick={() => setWordWrap((current) => !current)}
        />
        <CopyButton
          getText={() => extractText(children)}
          label={t('markdown.copyCode')}
          copiedLabel={t('markdown.codeCopied')}
        />
      </div>
    </div>
  )
}

export function HighlightedCode({
  children, className, streaming = false, ...props
}: HTMLAttributes<HTMLElement> & { streaming?: boolean }): JSX.Element {
  const lang = resolveLanguage(/(?:^|\s)language-(\S+)/.exec(className ?? '')?.[1])
  const ref = useRef<HTMLElement>(null)
  const plain = isPlainLanguage(lang)
  const near = useNearMessageViewport(ref, !plain, 600)
  const text = near && !plain ? extractText(children) : ''
  // Markdown appends a newline even on a partial line. Keep it outside the reusable prefix.
  const contents = streaming && text.endsWith('\n') ? text.slice(0, -1) : text
  const highlighted = useFenceHighlight(lang, contents, streaming)
  const tokens = useMemo(() => {
    if (!highlighted) return
    const breaks = highlighted.contents.includes('\r') ? highlighted.contents.match(/\r\n?|\n/g) : null
    return highlighted.lines.map((line, index) => (
      <Fragment key={index}>
        {index > 0 && (breaks?.[index - 1] ?? '\n')}
        <span data-line={index + 1}>
          <LineSpans line={line} text="" />
        </span>
      </Fragment>
    ))
  }, [highlighted])

  return (
    <code ref={ref} className={className} style={inheritWrapping} {...props}>
      {highlighted ? <>{tokens}{text.slice(highlighted.contents.length)}</> : children}
    </code>
  )
}

const inheritWrapping = { whiteSpace: 'inherit', overflowWrap: 'inherit' } as const
