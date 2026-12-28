import type { JSX, ReactNode } from 'react'
import './browser-page-state.css'

export function BrowserPageState({ icon, title, body, detail, actions }: {
  icon: ReactNode
  title: string
  body?: string
  detail?: string
  actions?: ReactNode
}): JSX.Element {
  return (
    <div className="dc-browser-page-state" role="status">
      <span className="dc-browser-page-state__icon">{icon}</span>
      <span className="dc-browser-page-state__title">{title}</span>
      {body ? <span className="dc-browser-page-state__body">{body}</span> : null}
      {detail ? <code className="dc-browser-page-state__detail">{detail}</code> : null}
      {actions ? <span className="dc-browser-page-state__actions">{actions}</span> : null}
    </div>
  )
}
