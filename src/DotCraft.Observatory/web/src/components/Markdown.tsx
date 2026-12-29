import ReactMarkdown, { type Components } from 'react-markdown'
import remarkGfm from 'remark-gfm'
import { markdownContainerStyle, markdownElements } from '@renderer/components/conversation/markdownElements'
import tableStyles from '@renderer/components/conversation/MarkdownTable.module.css'

const components: Components = {
  ...markdownElements,
  table: ({ children }) => (
    <div className={tableStyles.root}>
      <div className={tableStyles.scroller}><table className={tableStyles.table}>{children}</table></div>
    </div>
  ),
  pre: ({ children }) => <pre className="obs-code">{children}</pre>,
  a: ({ href, children }) => <a href={href} target="_blank" rel="noreferrer">{children}</a>,
  // Loading an image from a recorded reply would tell its host who is reading.
  img: ({ src, alt }) => <a href={typeof src === 'string' ? src : undefined} target="_blank" rel="noreferrer">{alt || src}</a>,
}

export function Markdown({ content }: { content: string }) {
  return (
    <div className="markdown-body obs-markdown" style={markdownContainerStyle}>
      <ReactMarkdown remarkPlugins={[remarkGfm]} components={components}>{content}</ReactMarkdown>
    </div>
  )
}
