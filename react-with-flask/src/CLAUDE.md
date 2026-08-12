# Frontend (react-with-flask/src)

React + TypeScript + Vite, talks to the Flask API in `../../api` (see `api/CLAUDE.md` for endpoint contracts). Routing via react-router; three pages mounted simultaneously in `App.tsx` and shown/hidden by CSS (not unmounted) — `/shapes` (`P_Shapes.tsx`), `/repetition` (`P_Repetition.tsx`), `/stencil` (`P_Stencil.tsx`).

## Pages — independent, don't assume shared state
- `P_Shapes.tsx` — the shape editor/canvas. By far the largest and most central page; being incrementally split per `../../REFACTORING_PLAN.md`. Extracted pieces live in `components/P_Shapes/` (canvas, panels, `hooks/`, `handlers/`, `services/`, `utils/`) — check there first before assuming logic is still in the monolith.
- `P_Repetition.tsx`, `P_Stencil.tsx`, `P_ImageProcessing.tsx` — separate pages/panels, largely self-contained.
- `ChainModulesPanel.tsx`, `SmartShapeForm.tsx`, `CreatePatternPanel.tsx` — large panels used within P_Shapes; treat as their own units.

## Shared across pages (check callers before editing)
- `types.ts`, `shapeModule.ts` — shape/module data model shared by shape editing and pattern generation.
- `apiCache.ts` — caching layer for API calls to the interface-loading endpoints (smart shapes, lattices, etc.).
- `RandomizerConfigStore.tsx` — global config store (`ConfigStoreProvider` wraps the whole app in `App.tsx`).
- `components/` (top-level: `SvgImageLayers.tsx`, `UnifiedLayersPanel.tsx`) and `hooks/` (`useImageLayers.ts`, `useUnifiedLayers.ts`) — reused across multiple pages.
- Small pickers/widgets (`ZoomInput.tsx`, `CalcPicker.tsx`, `ReactivePicker.tsx`, `EasingPicker.tsx`, `ParamEditorModal.tsx`, `ListItemEditorModal.tsx`) — generic, reused in panels.

## Conventions
- New page-specific logic goes in that page's own file/folder, not shared `components/`/`hooks/`, unless a second page will actually reuse it.
- When extracting from `P_Shapes.tsx`, follow the existing `components/P_Shapes/` split (hooks for state, handlers for event logic, services for API calls, utils for pure helpers) rather than inventing a new structure.
