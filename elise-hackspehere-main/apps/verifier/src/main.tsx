import '@fontsource-variable/host-grotesk'
import '@fontsource/fragment-mono'
import { StrictMode } from 'react'
import { createRoot } from 'react-dom/client'
import { App } from './App.tsx'
import { I18nProvider } from './i18n.tsx'
import { appRoot } from './lib/route.ts'
import './styles.css'

const el = document.getElementById('root')
if (el)
  createRoot(el).render(
    <StrictMode>
      <I18nProvider>
        <App root={appRoot(window.location.pathname)} />
      </I18nProvider>
    </StrictMode>,
  )
