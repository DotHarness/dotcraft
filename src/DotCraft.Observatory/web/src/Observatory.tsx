import { useMemo } from 'react'
import { Route, Routes } from 'react-router'
import { Shell } from './components/Shell'
import type { Facets, JsonRequest } from './lib/api'
import { ObservatoryContext } from './lib/context'
import { observatoryCopy } from './lib/copy'
import { useFilters } from './lib/filters'
import { rangeReader, useLoad } from './lib/useLoad'
import { ConversationPage } from './pages/ConversationPage'
import { OverviewPage } from './pages/OverviewPage'
import { PluginsPage } from './pages/PluginsPage'
import { ReliabilityPage } from './pages/ReliabilityPage'
import { ToolsPage } from './pages/ToolsPage'
import { TurnDetailPage } from './pages/TurnDetailPage'
import { TurnsPage } from './pages/TurnsPage'
import { UsagePage } from './pages/UsagePage'
import './styles/observatory.css'
import './styles/trace.css'

const NO_FACETS: Facets = { users: [], models: [] }

/** The whole app inside a router. `request` reads the query API. */
export function Observatory({ locale, request }: { locale: string; request: JsonRequest }) {
  const [{ range }] = useFilters()
  const { data: facets = NO_FACETS } = useLoad(range, (signal) =>
    rangeReader({ range, user: '', model: '' }, request, signal).get<Facets>('facets'))
  const environment = useMemo(() => ({ copy: observatoryCopy(locale), locale, request, facets }), [locale, request, facets])
  return (
    <ObservatoryContext.Provider value={environment}>
      <Routes>
        <Route element={<Shell />}>
          <Route index element={<OverviewPage />} />
          <Route path="usage" element={<UsagePage />} />
          <Route path="reliability" element={<ReliabilityPage />} />
          <Route path="turns" element={<TurnsPage />} />
          <Route path="turns/:traceId" element={<TurnDetailPage />} />
          <Route path="tools" element={<ToolsPage />} />
          <Route path="plugins" element={<PluginsPage />} />
          <Route path="conversations/:id" element={<ConversationPage />} />
        </Route>
      </Routes>
    </ObservatoryContext.Provider>
  )
}
