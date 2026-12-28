import { useState } from 'react';
import type { CSSProperties } from 'react';
import { BrowserRouter, Link } from 'react-router-dom';
import 'bootstrap/dist/css/bootstrap.min.css';
import './App.css';
import './styles/ui.css';
import P_ShapesWithZoom from './P_Shapes';
import P_Stencil from './P_Stencil';
import P_3DEditor from './P_3DEditor';
import { ConfigStoreProvider } from './RandomizerConfigStore';
import FileMenu from './components/FileMenu';
import ConfirmDialogHost from './components/ConfirmDialogHost';
import { DropdownMenu, DropdownMenuItem, DropdownMenuSeparator } from './components/ui/DropdownMenu';
import { TooltipProvider } from './components/ui/Tooltip';
import { useEditorStore } from './stores/editorStore';
import { useProjectUrlSync } from './components/P_Shapes/Project/useProjectUrlSync';
import type { PageSlug } from './components/P_Shapes/Project/useProjectUrlSync';

function AppContent() {
  // ROADMAP (direct ask: URLs are `./<project-name>/<page>`, opening the matching project) --
  // `page` here replaces the old raw-pathname checks; `buildProjectUrl` is used by AppNav's own
  // links below so navigating between tabs preserves the current project name in the URL.
  const { page } = useProjectUrlSync();
  const isMain       = page === 'shapes';
  const isStencil    = page === 'stencil';
  const is3DEditor   = page === '3d-editor';

  const rowStyle = (active: boolean): CSSProperties => ({
    margin: 0, overflow: 'hidden', flex: '1 1 0', minHeight: 0, flexWrap: 'nowrap',
    display: active ? 'flex' : 'none',
  });

  // DEFERRED IDEA (not built): a split-screen mode showing the 2D editor and 3D editor side by
  // side (2D left, 3D right) instead of one full-page tab at a time -- would let the mesh-pattern-
  // wrap workflow show the source pattern and its live 3D result at once, without tab-switching.
  // Noted for later; today `isMain`/`is3DEditor` are mutually exclusive full-page tabs.
  return (
    <div className="ui-flex-col" style={{ flexGrow: 1, overflow: 'hidden', padding: 0, minHeight: 0 }}>
      <div style={rowStyle(isMain)}>       <P_ShapesWithZoom isPageActive={isMain} /></div>
      <div style={rowStyle(isStencil)}>    <P_Stencil /></div>
      <div style={rowStyle(is3DEditor)}>   <P_3DEditor /></div>
      <ConfirmDialogHost />
    </div>
  );
}

function AppNav() {
  const openOrFocusPanel = useEditorStore(s => s.openOrFocusPanel);
  const currentProjectName = useEditorStore(s => s.currentProjectName);
  const [isCollapsed, setIsCollapsed] = useState(false);
  const toUrl = (page: PageSlug) => `/${encodeURIComponent(currentProjectName)}/${page}`;

  return (
    <nav className={`ui-navbar ${isCollapsed ? 'ui-navbar-collapsed' : ''}`} onClick={isCollapsed ? () => setIsCollapsed(false) : undefined}>
      {/* Wrapper to handle smooth fade-out when collapsed */}
      <div className="ui-navbar-content-wrapper" style={{ opacity: isCollapsed ? 0 : 1, pointerEvents: isCollapsed ? 'none' : 'auto' }}>
        {/* Left Side: Brand & Menus */}
        <Link to={toUrl('shapes')} className="ui-navbar-brand">PatternCreator</Link>

        <div className="ui-navbar-links">
          <FileMenu />

          {/* Middle Tabs */}
          <Link to={toUrl('shapes')} className="ui-nav-link">Canvas</Link>
          {/* <Link to={toUrl('stencil')} className="ui-nav-link">Stencil</Link> */}
          <Link to={toUrl('3d-editor')} className="ui-nav-link">3D Editor</Link>

          {/* <DropdownMenu trigger={<button type="button" className="ui-nav-link ui-nav-dropdown-trigger">Services</button>}>
            <DropdownMenuItem>Design</DropdownMenuItem>
            <DropdownMenuItem>Development</DropdownMenuItem>
            <DropdownMenuSeparator />
            <DropdownMenuItem>Support</DropdownMenuItem>
          </DropdownMenu> */}
        </div>

        {/* Right Side: Navigation Actions */}
        <div className="ui-navbar-actions">
          {/* Help Page Icon */}
          <Link to={toUrl('help')} className="ui-nav-icon-btn" title="Help">
            <svg xmlns="http://w3.org" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" className="ui-navbar-icon">
              <circle cx="12" cy="12" r="10"></circle>
              <path d="M9.09 9a3 3 0 0 1 5.83 1c0 2-3 3-3 3"></path>
              <line x1="12" y1="17" x2="12.01" y2="17"></line>
            </svg>
          </Link>

          {/* Height Map Lab -- react-with-flask/ROADMAP_HEIGHTMAPS.md. Standalone floating-panel
              tool (no store/layer-panel integration yet, see the design doc's own implementation
              status) for authoring/previewing a Height Layer stack. */}
          <button
            type="button"
            id="nav-height-map-lab"
            data-testid="nav-height-map-lab"
            className="ui-nav-icon-btn"
            onClick={() => openOrFocusPanel('height-map-lab', {
              title: 'Height Map Lab',
              defaultBounds: { x: 160, y: 120, width: 480, height: 620 },
            })}
            title="Height Map Lab"
          >
            <svg xmlns="http://w3.org" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" className="ui-navbar-icon">
              <path d="M3 17l6-7 4 5 3-4 5 6" />
              <circle cx="17" cy="7" r="2" />
            </svg>
          </button>

          {/* Settings Button */}
          <button
            type="button"
            id="nav-settings"
            data-testid="nav-settings"
            className="ui-nav-icon-btn"
            onClick={() => openOrFocusPanel('test-panel', {
              title: 'Settings',
              defaultBounds: { x: 160, y: 120, width: 320, height: 240 },
            })}
            title="Settings"
          >
            <svg xmlns="http://w3.org" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" className="ui-navbar-icon ui-settings-gear">
              <circle cx="12" cy="12" r="3"></circle>
              <path d="M19.4 15a1.65 1.65 0 0 0 .33 1.82l.06.06a2 2 0 1 1-2.83 2.83l-.06-.06a1.65 1.65 0 0 0-1.82-.33 1.65 1.65 0 0 0-1 1.51V21a2 2 0 0 1-4 0v-.09A1.65 1.65 0 0 0 9 19.4a1.65 1.65 0 0 0-1.82.33l-.06.06a2 2 0 1 1-2.83-2.83l.06-.06a1.65 1.65 0 0 0 .33-1.82 1.65 1.65 0 0 0-1.51-1H3a2 2 0 0 1 0-4h.09A1.65 1.65 0 0 0 4.6 9a1.65 1.65 0 0 0-.33-1.82l-.06-.06a2 2 0 1 1 2.83-2.83l.06.06a1.65 1.65 0 0 0 1.82.33H9a1.65 1.65 0 0 0 1-1.51V3a2 2 0 0 1 4 0v.09a1.65 1.65 0 0 0 1 1.51 1.65 1.65 0 0 0 1.82-.33l.06-.06a2 2 0 1 1 2.83 2.83l-.06.06a1.65 1.65 0 0 0-.33 1.82V9a1.65 1.65 0 0 0 1.51 1H21a2 2 0 0 1 0 4h-.09a1.65 1.65 0 0 0-1.51 1z"></path>
            </svg>
          </button>
        </div>
      </div>

      {/* Collapse/Expand Toggle Arrow Button */}
      <button 
        type="button" 
        className="ui-navbar-toggle-btn" 
        onClick={e => { e.stopPropagation(); setIsCollapsed(!isCollapsed); }}
        title={isCollapsed ? "Expand Navbar" : "Collapse Navbar"}
      >
        <svg xmlns="http://w3.org" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" preserveAspectRatio="none" className={`ui-toggle-arrow ${isCollapsed ? 'ui-toggle-arrow-rotated' : ''}`}>
          <polyline points="18 15 12 9 6 15"></polyline>
        </svg>
      </button>
    </nav>
  );
}

function App() {
  return (
    <ConfigStoreProvider>
    <TooltipProvider>
    <BrowserRouter>
      <header>
        <AppNav />
      </header>
      <AppContent />
    </BrowserRouter>
    </TooltipProvider>
    </ConfigStoreProvider>
  );
}

export default App;
