import { StrictMode } from 'react'
import { createRoot } from 'react-dom/client'
// Self-hosted fonts (Inter and IBM Plex Mono as on the lyrics site; Instrument Serif). No third-party
// origins: any outside resource could read the secret in the URL.
import '@fontsource/inter/400.css'
import '@fontsource/inter/500.css'
import '@fontsource/inter/600.css'
import '@fontsource/inter/400-italic.css'
import '@fontsource/inter/500-italic.css'
import '@fontsource/instrument-serif/400.css'
import '@fontsource/instrument-serif/400-italic.css'
// Title fallbacks for scripts Instrument Serif lacks: Japanese, Devanagari, Arabic.
// Sliced by unicode-range, so a page downloads only the slices its text uses.
import '@fontsource/kaisei-harunoumi/400.css'
import '@fontsource/tiro-devanagari-hindi/400.css'
import '@fontsource/tiro-devanagari-hindi/400-italic.css'
import '@fontsource/amiri/400.css'
import '@fontsource/amiri/400-italic.css'
import '@fontsource/ibm-plex-mono/500.css'
import './style/index.css'
import App from './App'

// Windows draws scrollbars all the time; index.css restyles them under this class.
const platform = (navigator as Navigator & { userAgentData?: { platform?: string } }).userAgentData?.platform ?? navigator.userAgent
if (/windows/i.test(platform)) document.documentElement.classList.add('os-windows')

createRoot(document.getElementById('root')!).render(
  <StrictMode>
    <App />
  </StrictMode>,
)
