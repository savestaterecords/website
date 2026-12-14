import { StrictMode } from 'react'
import { createRoot } from 'react-dom/client'
import './fonts'
import './style/index.css'
import App from './App'
import type { Site } from './source'

/** Renders the player into #root for one site. */
export function mount(site: Site) {
  // Windows draws scrollbars all the time; index.css restyles them under this class.
  const platform = (navigator as Navigator & { userAgentData?: { platform?: string } }).userAgentData?.platform ?? navigator.userAgent
  if (/windows/i.test(platform)) document.documentElement.classList.add('os-windows')

  createRoot(document.getElementById('root')!).render(
    <StrictMode>
      <App site={site} />
    </StrictMode>,
  )
}
