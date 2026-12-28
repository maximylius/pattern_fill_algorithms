import { StrictMode } from 'react'
import { createRoot } from 'react-dom/client'
import './index.css'
import App from './App'
import { ErrorBoundary } from './ErrorBoundary'

// ROADMAP (direct ask: "between a refresh of the page we don't persist anything in localStorage
// anymore"): every persisted value across the app (floating panel positions, tool favorites,
// smart-shape presets, the 3D editor's scene store, ...) is read lazily by its own owner, never at
// module-evaluation time (confirmed by grep -- no bare `const x = localStorage.getItem(...)` at
// module scope anywhere), so clearing here, before `render()` runs and before any component/hook
// gets a chance to read a stale value, is enough to make every one of those reads see nothing on
// a fresh load -- without having to hunt down and disable each individual read/write site
// separately. Values SET during the session still work exactly as before (a panel you move stays
// moved until you refresh); only what would otherwise SURVIVE a refresh is now wiped.
localStorage.clear()

createRoot(document.getElementById('root')!).render(
  <StrictMode>
    <ErrorBoundary>
      <App />
    </ErrorBoundary>
  </StrictMode>,
)
