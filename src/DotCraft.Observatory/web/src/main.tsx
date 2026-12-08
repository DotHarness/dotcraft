import { StrictMode } from 'react'
import { createRoot } from 'react-dom/client'
import { BrowserRouter, Route, Routes } from 'react-router'
import { Layout } from './components/Layout'
import { ConversationPage } from './pages/ConversationPage'
import { ToolsPage } from './pages/ToolsPage'
import { TurnDetailPage } from './pages/TurnDetailPage'
import { TurnsPage } from './pages/TurnsPage'
import { UsagePage } from './pages/UsagePage'
import '../../../../desktop/src/renderer/styles/foundations/tokens.css'
import '../../../../desktop/src/renderer/styles/foundations/themes.css'
import './styles/app.css'
import './styles/data.css'
import './styles/detail.css'

createRoot(document.getElementById('root')!).render(
  <StrictMode>
    <BrowserRouter>
      <Routes>
        <Route element={<Layout />}>
          <Route index element={<UsagePage />} />
          <Route path="turns" element={<TurnsPage />} />
          <Route path="turns/:traceId" element={<TurnDetailPage />} />
          <Route path="tools" element={<ToolsPage />} />
          <Route path="conversations/:id" element={<ConversationPage />} />
        </Route>
      </Routes>
    </BrowserRouter>
  </StrictMode>,
)
