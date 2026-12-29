import { Activity, ChartColumn, LayoutGrid, ListTree, Puzzle, Wrench, type LucideIcon } from 'lucide-react'
import { Link, Outlet, useLocation } from 'react-router'
import { SETTINGS_SURFACE_CLASS } from '@renderer/components/settings/settingsTypography'
import { SIDEBAR_NAV_ICON_SLOT, SIDEBAR_NAV_LABEL, SIDEBAR_NAV_ROW_OUTER } from '@renderer/components/sidebar/sidebarNavRowStyles'
import { DotCraftLogo } from '@renderer/components/ui/DotCraftLogo'
import { useObservatory } from '../lib/context'
import type { ObservatoryCopy } from '../lib/copy'
import { useHref } from '../lib/filters'

const NAV: Array<{ path: string; label: keyof ObservatoryCopy['nav']; icon: LucideIcon }> = [
  { path: '/', label: 'overview', icon: LayoutGrid },
  { path: '/usage', label: 'usage', icon: ChartColumn },
  { path: '/reliability', label: 'reliability', icon: Activity },
  { path: '/turns', label: 'turns', icon: ListTree },
  { path: '/tools', label: 'tools', icon: Wrench },
  { path: '/plugins', label: 'plugins', icon: Puzzle },
]

export function Shell() {
  const { copy } = useObservatory()
  const { pathname } = useLocation()
  const href = useHref()
  const section = `/${pathname.split('/')[1]}`
  const current = section === '/conversations' ? '/turns' : section
  return (
    <div className={`obs-app ${SETTINGS_SURFACE_CLASS}`}>
      <div className="obs-root">
        <aside className="obs-sidebar">
          <div className="obs-brand">
            <DotCraftLogo size={20} />
            <span className="obs-label">{copy.product}</span>
          </div>
          <nav>
            {NAV.map(({ path, label, icon: Icon }) => (
              <Link
                key={path}
                to={href(path)}
                className="obs-nav"
                style={SIDEBAR_NAV_ROW_OUTER}
                aria-label={copy.nav[label]}
                aria-current={current === path ? 'page' : undefined}
              >
                <span style={SIDEBAR_NAV_ICON_SLOT}><Icon size={16} strokeWidth={1.8} aria-hidden="true" /></span>
                <span className="obs-label" style={SIDEBAR_NAV_LABEL}>{copy.nav[label]}</span>
              </Link>
            ))}
          </nav>
        </aside>
        <main className="obs-main"><Outlet /></main>
      </div>
    </div>
  )
}
