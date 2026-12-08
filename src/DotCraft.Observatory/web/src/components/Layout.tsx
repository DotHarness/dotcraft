import { BarChart3, ListTree, Wrench } from 'lucide-react'
import { NavLink, Outlet } from 'react-router'
import { useFilterSearch } from '../lib/filters'
import { FilterBar } from './FilterBar'
import logoUrl from '../../../../../desktop/resources/dotcraft.svg'

const NAV = [
  { to: '/', label: '用量与成本', icon: BarChart3, end: true },
  { to: '/turns', label: 'Turns', icon: ListTree, end: false },
  { to: '/tools', label: '工具与技能', icon: Wrench, end: false },
]

export function Layout() {
  const search = useFilterSearch()
  return (
    <div className="shell">
      <aside className="sidebar">
        <div className="brand">
          <img className="brand-logo" src={logoUrl} width={20} height={20} alt="" />
          <span className="brand-name">DotCraft</span>
          <span className="brand-sub">Observatory</span>
        </div>
        <nav>
          {NAV.map(({ to, label, icon: Icon, end }) => (
            <NavLink key={to} to={{ pathname: to, search }} end={end} className="nav-item">
              <Icon size={16} aria-hidden />
              <span>{label}</span>
            </NavLink>
          ))}
        </nav>
      </aside>
      <main className="main">
        <FilterBar />
        <div className="page">
          <Outlet />
        </div>
      </main>
    </div>
  )
}
