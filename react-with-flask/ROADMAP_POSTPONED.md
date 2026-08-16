# Postponed / Shelved
- increase max zoom level from 100x to 1000x.
- "Fit to Shapes" zoom button should fit to selected shapes - if no shapes are selected it zoom to fit all shapes (just like it is working now)

| # | Item | Why postponed / shelved |
|---|---|---|
| **Smart shapes** | | |
| 0.4 | Replace selected vertices with a SmartShape (auto-infers, selects, adjusts); its children (circles, circle segments, rectangles) become clickable/editable in place. | Postponed per your note. |
| 2.1 | Improve UI for Polygon N-side input. | Postponed per your note. |
| **Chain modules & shape operations** | | |
| 2.44 | Nested Randomizer/Reactive support — a Randomizer's own params (or a Reactive's) might themselves be Reactive or Randomizer values. | Postponed per your note. |
| **Randomizer / Reactive / Calc inputs** | | |
| 2.23 | Let users write custom Randomizer/Reactive functions from browser-typed code, prepopulated with `np.random`/`math` helpers. | Postponed per your note — means the server executes user-supplied code, a real tradeoff even single-user-local. |
| **Drawing tools & canvas interaction** | | |
| — | Idea: track dumb shapes back to the smart-shape params that generated them. | Postponed per your note. |
| **Lattice & pattern** | | |
| new | Cairo lattice: do we track (or have the option to track) vertex order for the transformation, so the shape follows correctly under rotation? Needs investigation, not just a lookup. | Low priority per your note. |
| — | Merging simple shapes that include brush-drawn (`draw-line`) parts loses the ability to modify those lines' attributes afterward — even if the line is recent enough to still be in the undo stack. | Postponed per your note. |
| **Lattice & pattern** | | |
| 2.33 | Iterative lattice deformation function (formula given, with an inner-radius interpolation and a border-allowed-to-be-negative param). | Postponed per your note. |
| **Data model & architecture** | | |
| 0.5 | "Conformal Mask" coordinate transform (e^z, Escher grid, doubly-periodic/elliptic functions) — map a polygon inside a lattice cell to u,v ∈ [0,1]. | Shelved per your note — your own comment already flagged it low-priority. |
| 1.11 | Let users upload a custom `.py` script (smart shapes / lattices / chain modules) with a function checklist UI, imported server-side. | Postponed per your note — means the server dynamically imports/executes uploaded code. |
| 2.12 | Choose a sensible py/svg scaling factor (`SHAPE_SCALE` is currently hardcoded to 1, with a commented-out 1000) — is it a per-project setting or a fixed constant? | Postponed per your note — turned out to be a mix-up with the smart-shape `scale_x`/`scale_y` input group, which is a separate thing (per-shape proportions, not the global px↔unit constant). Confirmed not what you meant; parking the actual `SHAPE_SCALE` question until it matters. |
| **Low priority / misc** | | |
| 2.18 | Tool to deform the unit cell. | Postponed per your note. |
| **From chat (not a numbered roadmap item)** | | |
| — | "Background Lattice" dropdown option — turned out to be a non-functional placeholder (both frontend and backend reject it outright; backend literally returns `"Background Lattice is not yet supported"`), unrelated to whatever lattice you've configured live in the LATTICE tab despite the similar name. | Postponed per your note — not implementing either fix option (reword the UI so it's clear it's a placeholder, vs. actually make it reference the live LATTICE-tab config) for now. |
| — | Pattern output (`SvgNestedGroupShape`, used by Create Pattern) has the same structural DOM-bloat shape as the lattice-cell issue that got fixed — outer `<g>` + one `<g>` per cell + at least one `<path>` per cell, so a 30x30 pattern is 900+ cells / 1800+ DOM nodes minimum, worse if any projected face element is itself multi-part. Unlike the lattice background (purely decorative), pattern cells are today individually selectable/editable/ungroupable via the existing generic shape pipeline for free — collapsing to one merged path would need a new "lazily materialize this one cell into a real editable shape on click" mechanism to keep that working, not a drop-in swap. No evidence yet that pattern cell counts actually get large enough in practice to matter. | Postponed per your note — flagged as a real "maybe" for whenever pattern sizes are large enough to actually measure a problem, not acted on now. |

## About this file

Items explicitly postponed or shelved from `ROADMAP.md`, moved here to keep the main roadmap
focused on what's actually active. Numbering matches `ROADMAP.md` — an item's number never
changes, whether it lives here or there. Nothing here is being worked on; if you want to revive
one, move it back (or just say so and it'll get picked up).
