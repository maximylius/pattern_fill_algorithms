# Frontend (react-with-flask/src)

React + TypeScript + Vite, talks to the Flask API in `../../api` (see `api/CLAUDE.md` for endpoint contracts). Routing via react-router; three pages mounted simultaneously in `App.tsx` and shown/hidden by CSS (not unmounted) — `/shapes` (`P_Shapes.tsx`), `/repetition` (`P_Repetition.tsx`), `/stencil` (`P_Stencil.tsx`).

## Pages — independent, don't assume shared state
- `P_Shapes.tsx` — the shape editor/canvas. By far the largest and most central page (~4,500 lines), with state (shapes, undo/redo, view/zoom, tool selection) tightly interlinked throughout. An earlier attempt to split it per `../../REFACTORING_PLAN.md` (`components/P_Shapes/{hooks,handlers,services}`) was abandoned and has been removed as dead code — don't assume that plan reflects the current file, and don't resurrect that structure without checking it against current state shape first. `components/P_Shapes/ImageFiltersPanel.tsx` and `utils/line-polygon.ts` are the only pieces of that split still actually used.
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
- When extracting from `P_Shapes.tsx`, favor small, genuinely isolated pieces (few call sites, no cross-feature state coupling) over broad structural splits — the tightly-coupled state (view/zoom, shapes, undo) makes large extractions high-risk and easy to abandon half-done, as happened before.
