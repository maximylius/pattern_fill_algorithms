# pattern_fill_algorithms

Router only — see the scoped CLAUDE.md in whichever half of the app you're touching. Don't read this project by grepping everywhere; go straight to the relevant scoped file below.

## Layout
- `react-with-flask/` — the app (React frontend + Flask backend that runs from this dir). See `react-with-flask/src/CLAUDE.md` (frontend) and `api/CLAUDE.md` (backend).
- `api/` — Flask backend + `py_patterns` (shape/pattern generation library). See `api/CLAUDE.md`.
- `old_attempts/`, `oldcode/` — dead code, historical only. Don't read unless explicitly asked to.
- `REFACTORING_PLAN.md` — in-progress plan for splitting `P_Shapes.tsx`; check before restructuring that file, some of it is already done (see `react-with-flask/src/components/P_Shapes/`).
- `pattern_pngs/`, `output/`, `*.ipynb`, `*.pkl` — generated/scratch, gitignored.

## Run
From `react-with-flask/`:
- `npm run start` — runs frontend (Vite, :5173-ish) + Flask API (:5000) together via `concurrently`.
- `npm run dev` / `npm run api` — run just one half.
- `npm run setup-py` — one-time: creates the Python venv in `api/patterns/` and installs deps (Windows-only script).

## Cross-cutting notes
- Frontend and backend are developed together often — when a request/response shape changes, both `react-with-flask/src/CLAUDE.md` and `api/CLAUDE.md` may need updating.
- As new pages/modules get added: if a module is self-contained (own logic, not reused elsewhere), it doesn't need its own CLAUDE.md — a note in the relevant scoped file is enough. If it's shared across pages, document it in the scoped file with a "used by" note so future edits check callers.
