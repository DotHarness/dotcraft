import { StrictMode } from 'react'
import { createRoot } from 'react-dom/client'
import { BrowserRouter } from 'react-router'
import './styles/desktop.css'
import { requestJson } from './lib/api'
import { Observatory } from './Observatory'

const locale = navigator.language.startsWith('zh') ? 'zh-Hans' : 'en'
document.documentElement.lang = locale

createRoot(document.getElementById('root')!).render(
  <StrictMode>
    <BrowserRouter>
      <Observatory locale={locale} request={requestJson} />
    </BrowserRouter>
  </StrictMode>,
)
