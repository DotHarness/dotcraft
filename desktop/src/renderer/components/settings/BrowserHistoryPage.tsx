import { useState, type JSX, type ReactNode } from 'react'
import { useLocale, useT } from '../../contexts/LocaleContext'
import { useUIStore } from '../../stores/uiStore'
import { CatalogSearchBox } from '../catalog/CatalogSurface'
import { Button } from '../ui/Button'
import { SettingsBreadcrumb } from './SettingsBreadcrumb'
import { SettingsEmptyRow, SettingsGroup } from './SettingsGroup'
import { SettingsPanelShell } from './SettingsPanelShell'
import css from './BrowserHistory.module.css'

const PAGE_SIZE = 100

interface BrowserHistoryPageProps<T> {
  title: string
  searchLabel: string
  emptyLabel: string
  noResultsLabel: string
  loading: boolean
  error: string
  items: readonly T[]
  clearable: boolean
  onClear: () => void
  textOf: (item: T) => string
  timeOf: (item: T) => number
  renderItem: (item: T, time: ReactNode) => JSX.Element
}

function groupByDay<T>(items: readonly T[], timeOf: (item: T) => number): T[][] {
  const days = new Map<string, T[]>()
  for (const item of items) {
    const day = new Date(timeOf(item)).toDateString()
    const known = days.get(day)
    if (known) known.push(item)
    else days.set(day, [item])
  }
  return [...days.values()]
}

export function BrowserHistoryPage<T>({
  title, searchLabel, emptyLabel, noResultsLabel, loading, error, items, clearable, onClear, textOf, timeOf, renderItem
}: BrowserHistoryPageProps<T>): JSX.Element {
  const t = useT()
  const locale = useLocale()
  const [query, setQuery] = useState('')
  const [limit, setLimit] = useState(PAGE_SIZE)
  const search = query.trim().toLocaleLowerCase()
  const matches = items.filter(item => textOf(item).toLocaleLowerCase().includes(search))
  const clock = new Intl.DateTimeFormat(locale, { timeStyle: 'short' })

  function dayLabel(time: number): string {
    const date = new Date(time)
    const today = new Date()
    if (date.toDateString() === today.toDateString()) return t('threadGroup.today')
    const yesterday = new Date(today.getFullYear(), today.getMonth(), today.getDate() - 1)
    if (date.toDateString() === yesterday.toDateString()) return t('threadGroup.yesterday')
    return date.toLocaleDateString(locale, {
      weekday: 'long', month: 'long', day: 'numeric',
      ...(date.getFullYear() === today.getFullYear() ? {} : { year: 'numeric' })
    })
  }

  return (
    <SettingsPanelShell
      title={title}
      breadcrumb={<SettingsBreadcrumb parentLabel={t('settings.browserUse.pageTitle')} currentLabel={title}
        onBack={() => useUIStore.setState({ browserSettingsPage: null })} />}
      action={<Button disabled={!clearable} onClick={onClear}>{t('browser.downloads.clearAll')}</Button>}
    >
      <CatalogSearchBox value={query} placeholder={searchLabel} style={{ flex: 'none' }}
        onChange={value => { setQuery(value); setLimit(PAGE_SIZE) }} />
      {error && <p role="alert" className={css.error}>{error}</p>}
      {matches.length === 0 && (
        <SettingsGroup>
          <SettingsEmptyRow>{loading ? t('common.loading') : search ? noResultsLabel : emptyLabel}</SettingsEmptyRow>
        </SettingsGroup>
      )}
      {groupByDay(matches.slice(0, limit), timeOf).map(day => (
        <SettingsGroup key={new Date(timeOf(day[0])).toDateString()} title={dayLabel(timeOf(day[0]))}>
          {day.map(item => renderItem(item, (
            <time className={css.time} dateTime={new Date(timeOf(item)).toISOString()}>{clock.format(timeOf(item))}</time>
          )))}
        </SettingsGroup>
      ))}
      {matches.length > limit && (
        <Button variant="ghost" style={{ alignSelf: 'center' }} onClick={() => setLimit(limit + PAGE_SIZE)}>
          {t('browser.history.showMore')}
        </Button>
      )}
    </SettingsPanelShell>
  )
}
