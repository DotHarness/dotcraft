import type { DesktopPluginThreadSurfaceContext } from '@dotcraft/plugin'
import { useCallback, useEffect, useRef, type JSX } from 'react'
import { useT } from '../../../contexts/LocaleContext'
import { useThreadPulls } from '../../../stores/threadPulls'
import { IconButton } from '../../ui/IconButton'
import { SummaryIcon } from './SummaryIcon'
import { SummaryPopover } from './SummaryPopover'
import { isPanelLayout, setPopoverOpen, toggleSummary, useSummaryView } from './view'

export function SummaryHeaderAction({ context }: { context: DesktopPluginThreadSurfaceContext }): JSX.Element {
  const t = useT()
  const view = useSummaryView()
  // Keeps the sidebar's pull requests current while the Summary is closed.
  useThreadPulls(context.threadId)
  const anchorRef = useRef<HTMLSpanElement>(null)
  const panelMode = isPanelLayout(view.layout)
  const popoverShown = view.popoverOpen && !panelMode
  const label = t('summary.panelLabel')
  const closePopover = useCallback(() => setPopoverOpen(false), [])

  useEffect(() => {
    setPopoverOpen(false)
  }, [context.threadId])

  return (
    <>
      <span ref={anchorRef} className="conversation-summary-toggle">
        <IconButton
          icon={<SummaryIcon />}
          label={label}
          tooltipLabel={label}
          size={28}
          tooltipPlacement="bottom"
          activeTone="neutral"
          active={panelMode ? view.pinned : popoverShown}
          aria-pressed={panelMode ? view.pinned : undefined}
          aria-expanded={panelMode ? undefined : popoverShown}
          aria-haspopup={panelMode ? undefined : 'dialog'}
          onClick={toggleSummary}
        />
      </span>
      {!panelMode && (
        <SummaryPopover shown={popoverShown} onClose={closePopover} anchorRef={anchorRef} label={label} context={context} />
      )}
    </>
  )
}
