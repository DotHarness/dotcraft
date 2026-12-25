import type { SummaryRowProps, SummarySectionProps } from '@dotcraft/plugin'
import { useContext, type JSX } from 'react'

import { Row, Section, SummaryRowEntryContext } from '../conversation/summary/SummaryRows'

export function DesktopPluginSummarySection({ title, actions, children }: SummarySectionProps): JSX.Element {
  return <Section title={title} actions={actions}>{children}</Section>
}

export function DesktopPluginSummaryRow({ leading, label, meta, detail, title, onClick }: SummaryRowProps): JSX.Element {
  const entry = useContext(SummaryRowEntryContext)
  if (entry) return entry({ leading, label, meta, detail, title, onClick })
  return <Row leading={leading} label={label} meta={meta} tooltip={title} onClick={onClick} />
}
