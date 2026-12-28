# Smart Shape Parameter Overview

after you are done with that lets discuss in detail how the smart shapes input groups should look like. lets start by discussing the circular shapes and our double standard of having radius aswell as scaling x and y configuarable and how to best standardize our scaling to make it easy to use for user aswell as give them the option to flexibly assign the precise scale they like (think of the simpe example of the unrotated vs 45 degree square). maybe the user has a dropdown to selected after which step his scaling shall be applied. and maybe the final form has bbox scaling and they can toggle whether to keep proportions or not. and i think a toggle either couple or decouple the shape size from the zoom would be nice. this way the user could zoom in or out until he likes the shapes relative positioning. and after that lets discuss on whether we should implement the bbox handles for the shape preview already.

- we should come up with a way to standardize our scaling. i am tempted to make the scaling in way s.t. we only use the scale x and y to apply the scaling we want - but i am unsure on how to handle that a square at 0deg rotation and one at 45 degrees would have different sizes when they get the same bounding box. maybe then the scale is defined s.t. the fit into that bbox before any rotation
- i want the UI for the individual section to be in the bootstrap accordion style (but dont use bootstrap rebuild it instead).
- "plot" shall never be displayed in the UI that is for python usage only.
- lets move the anchor to the transform group
- lets have a group called "Base Properties" and thats where most of the shape characteristics will be like "n" or "n_segements",
- "clip" shall be move into rings section
- group "Randomness": seeed, and the wiggles. when wiggle does not apply (as no cuts or rings are sepcified) this shall be greyed out with a hover "Add Rings first" while over that whole section with the mouse but the user can still adjust them

- the groups shall be sorted that "Base Properties" is the top group

Reference table for the "go through all the input fields for smart shapes and discuss the most
user-friendly way of allowing inputs" ROADMAP item. Covers every parameter every smart-shape
generator (`api/py_patterns/smart_shapes/*.py`) accepts, live-dispatched via
`api/func_interface.py`'s `get_smart_shapes_function_map()`.

**Group** and **UI Name** are proposed here (not yet built into the frontend) — the group is a
suggested section heading for `SmartShapeForm.tsx`/`ParameterRenderer.tsx` to organize the param
list under (today every param renders in one flat list, in raw Python-argument order); UI Name is
a suggested display label distinct from the raw Python argument name. Both are drafts — flag
anything that reads wrong and we'll adjust before wiring this into the actual form.

`Circle Segments` is a legacy shape name — `func_interface.py` maps it through a backward-compat
shim (`_create_circle_segments_compat`) onto `create_circle_sectors(n=1, ...)` for old saved
projects; it isn't a live independent generator, so it's not listed as its own shape below.

## Common — shared by all (or nearly all) shapes

These come from the `apply_geom_transforms`/`apply_linear_cuts` decorators
(`smart_shape_helpers.py`) or are the same name/convention repeated independently per generator
file (not literally shared code, but identical meaning) — see the per-shape tables for which
shapes actually have each one.

| Parameter (Python name) | Group | UI Name | Type | Default | Description |
|---|---|---|---|---|---|
| `rotation` | Transform | Rotation | float (0–360) | `0.0` | Post-generation rotation, in degrees |
| `scale_x` | Transform | Scale X | float | `1.0` | Horizontal post-hoc scale factor (Ngon owns this name for a different, per-vertex meaning — see its own table) |
| `scale_y` | Transform | Scale Y | float | `1.0` | Vertical post-hoc scale factor (same Ngon caveat) |
| `skew_x` | Transform | Skew X | float | `0.0` | Skew angle along the x-axis |
| `skew_y` | Transform | Skew Y | float | `0.0` | Skew angle along the y-axis |
| `buffer` | Transform | Outline Buffer | float | `0.0` | Grows (positive) or shrinks (negative) the outline after scale/rotate |
| `rotation_origin` | Transform | Rotation Pivot | `'center' \| 'centroid' \| (x,y)` | `'center'` | Pivot point rotation happens around |
| `scale_origin` | Transform | Scale Pivot | `'center' \| 'centroid' \| (x,y)` | `'center'` | Pivot point scaling happens around |
| `skew_origin` | Transform | Skew Pivot | `'center' \| 'centroid' \| (x,y)` | `'center'` | Pivot point skewing happens around |
| `anchor_x` | Position | Offset X | float | `0.0` | Rigid whole-shape x offset, as a factor of the shape's own size unit (radius/width/scale) |
| `anchor_y` | Position | Offset Y | float | `0.0` | Rigid whole-shape y offset |
| `anchor_mode` | Position | Anchor Reference | enum (`centroid`, `bbox_center`, `top_left`, `top_center`, `top_right`, `mid_left`, `mid_right`, `bottom_left`, `bottom_center`, `bottom_right`) | `'centroid'` | Reference point `anchor_x`/`anchor_y` offset from — only matters for shapes that have anchor_x/y |
| `cuts` | Cuts | Cut Positions | float or list | `[]` | Linear cut positions (0.0 = center, 1.0 = edge); alternating stripes solid/gap |
| `cut_angles` | Cuts | Cut Angles | list of float | `[0.0]` | Rotation angle applied per linear cut |
| `cut_axis` | Cuts | Cut Rotation | float | `0.0` | Global rotation added on top of every `cut_angles` entry |
| `cut_wiggle` | Cuts | Cut Wiggle | dict | `{}` | Organic distortion applied to cut boundary lines |
| `rings` | Rings | Ring Steps | float or list (0–1) | `[]` | Radial steps from the outer edge inward, alternating solid/gap |
| `ring_wiggle` | Rings | Ring Wiggle | dict | `{}` | Organic distortion applied to ring boundaries |
| `edge_wiggle` | Wiggle | Edge Wiggle | dict | `{}` | Organic distortion applied to the shape's own outer edge |
| `avoid_touch` | Wiggle | Avoid Overlap | bool | `True` | Prevents self-intersection/overlap while wiggle-distorting |
| `concentric_offset_x` | Rings | Inner Funnel X | float | `0.0` | Shifts inner rings toward this x (outer boundary stays true) |
| `concentric_offset_y` | Rings | Inner Funnel Y | float | `0.0` | Shifts inner rings toward this y |
| `clip` | Structure | Clip To Outline | bool | `True` | Clips the result to the true outer boundary |
| `meld` | Structure | Merge Touching Parts | bool | `True` | Fuses touching structural parts into one geometry (Circle Sectors/Rays only) |
| `n_segments` | Structure | Curve Resolution | int (≥3) | `360` | How many segments approximate curved edges (Circle Sectors/Rays only) |
| `return_groups` | Advanced | *(hide — deprecated no-op)* | bool | `False` | No longer does anything; grouping is always computed now |
| `seed` | Advanced | Random Seed | int or none | `None` | Pins randomized geometry to a repeatable result |
| `plot` | Advanced | *(hide — dev-only debug preview)* | bool | `False` | Shows a matplotlib/geopandas debug plot server-side; not a real UI-facing control |

## Circle Sectors (`create_circle_sectors`)

| Parameter | Group | UI Name | Type | Default | Description |
|---|---|---|---|---|---|
| `n` | Shape | Segments | int (≥1) | `16` | Total number of sectors, including empty ones |
| `radius` | Shape | Radius | float (>0) | `650` | Absolute external radius |
| `every_nth` | Structure | Keep Every | list of int (≥1) | `[2]` | Step size(s) for which sectors to keep/discard |
| `keep_nth` | Structure | Keep vs Discard | bool | `False` | Whether `every_nth` keeps (true) or discards (false) matching sectors |
| `regularity` | Shape | Regularity | list of float (0–1) | `[1.0]` | Relative angular size per sector, cycling across sectors |
| `vanishing_point_x` | Shape | Apex Offset X | float | `0.0` | Sector-apex-only offset (rings stay on the true outer circle) |
| `vanishing_point_y` | Shape | Apex Offset Y | float | `0.0` | Sector-apex-only offset |
| `center_sector` | Structure | Center On Segment | bool | `True` | Centers the angular steps on a segment rather than a gap |
| plus every Common param above except `edge_wiggle`* | | | | | *(has its own `edge_wiggle` — see Common) |

## Circle Rays (`create_circle_rays`)

| Parameter | Group | UI Name | Type | Default | Description |
|---|---|---|---|---|---|
| `n` | Shape | Ray Count | int (≥1) | `16` | Number of rays |
| `radius` | Shape | Radius | float (>0) | `650` | Radius of the circle |
| `width` | Shape | Ray Width | list of float (≥0) | `[30.0]` | Width of the rays, cycling list |
| `regularity` | Shape | Regularity | list of float (0–1) | `[1.0]` | Angular spacing regularity of the rays |
| `vanishing_point_x` | Shape | Ray Origin X | float | `0.0` | Ray-origin-only offset (rays can undershoot the true edge if far from 0) |
| `vanishing_point_y` | Shape | Ray Origin Y | float | `0.0` | Ray-origin-only offset |
| plus every Common param above (including `meld`, `n_segments`) | | | | | |

## N-Sided Polygon / Ngon (`create_ngon`)

| Parameter | Group | UI Name | Type | Default | Description |
|---|---|---|---|---|---|
| `n` | Shape | Vertices | int (≥3) | `4` | Number of vertices |
| `scale` | Shape | Size | float (>0) | `1000.0` | Global scale factor — this shape's "size" unit |
| `equiangular` | Constraints | Equal Angles | bool | `False` | Forces equal interior angles |
| `angles` | Constraints | Custom Angles | list of float | `[]` | Explicit interior angles (undefined ones auto-fill to close the polygon) |
| `equilateral` | Constraints | Equal Sides | bool | `False` | Forces equal side lengths |
| `side_lengths` | Constraints | Custom Side Lengths | list of float | `[]` | Explicit side lengths (undefined ones least-squares solved) |
| `parallel` | Constraints | Parallel Sides | bool | `False` | Forces opposite sides parallel (even vertex counts only) |
| `keep_first` | Cuts | Start Solid | bool | `True` | Whether the cut sequence starts with a solid segment |
| `scale_x` | Shape | Vertex Step X | float | `1.0` | **Not the common Transform scale** — per-vertex step scaling while building the vertex list |
| `scale_y` | Shape | Vertex Step Y | float | `1.0` | Same caveat as `scale_x` |
| `cuts` / `cut_angles` / `cut_axis` / `cut_wiggle` | Cuts | *(same as Common)* | — | — | Own inline implementation (not the shared decorator), identical semantics |
| plus every other Common param except `meld`/`n_segments`/`return_groups` (Ngon has none of those) | | | | | |

## Arrow (`create_arrow`)

| Parameter | Group | UI Name | Type | Default | Description |
|---|---|---|---|---|---|
| `width` | Shape | Length | float (>0) | `1000.0` | Total tip-to-tail length, pre rotation/scale |
| `height` | Shape | Height | float (>0) | `1000.0` | Full height (max span of the head), pre rotation/scale |
| `head_length_ratio` | Shape | Head Length % | float (0–1) | `0.35` | Fraction of `width` occupied by the arrowhead |
| `head_width_ratio` | Shape | Head Width % | float (0–1] | `1.0` | Full arrowhead width, as a fraction of `height` |
| `tail_width_ratio` | Shape | Tail Width % | float (0–1) | `0.4` | Full shaft/tail width, as a fraction of `height` |
| `anchor_x` | Position | Offset X | float | `0.0` | Offset as a factor of `width` |
| `anchor_y` | Position | Offset Y | float | `0.0` | Offset as a factor of `height` |
| plus `seed`/`plot` and the Transform group (no Rings/Cuts/Wiggle/Structure params — this shape has none of those) | | | | | |

## Chevron (`create_chevron`)

| Parameter | Group | UI Name | Type | Default | Description |
|---|---|---|---|---|---|
| `width` | Shape | Width | float (>0) | `1000.0` | Full width of the chevron's bounding V |
| `height` | Shape | Height | float (>0) | `1000.0` | Full height of the chevron's open end |
| `thickness_ratio` | Shape | Thickness % | float (0–1) | `0.3` | Ribbon thickness as a fraction of `min(width, height)` |
| `anchor_x` | Position | Offset X | float | `0.0` | Offset as a factor of `width` |
| `anchor_y` | Position | Offset Y | float | `0.0` | Offset as a factor of `height` |
| plus `seed`/`plot` and the Transform group | | | | | |

## Star (`create_star`)

| Parameter | Group | UI Name | Type | Default | Description |
|---|---|---|---|---|---|
| `n_points` | Shape | Points | int (≥3) | `5` | Number of star points |
| `radius` | Shape | Radius | float (>0) | `500.0` | Outer radius (point tips), pre rotation/scale |
| `inner_radius_ratio` | Shape | Inner Radius % | float (0–1) | `0.5` | Inner (valley) radius as a fraction of the outer radius |
| `anchor_x` | Position | Offset X | float | `0.0` | Offset as a factor of radius |
| `anchor_y` | Position | Offset Y | float | `0.0` | Offset as a factor of radius |
| plus `seed`/`plot` and the Transform group | | | | | |

## Gear (`create_gear`)

| Parameter | Group | UI Name | Type | Default | Description |
|---|---|---|---|---|---|
| `n_teeth` | Shape | Teeth | int (≥3) | `12` | Number of teeth |
| `radius` | Shape | Radius | float (>0) | `500.0` | Outer radius (tooth tips), pre rotation/scale |
| `tooth_depth_ratio` | Shape | Tooth Depth % | float (0–1) | `0.2` | Tooth depth as a fraction of the outer radius |
| `tooth_width_ratio` | Shape | Tooth Width % | float (0–1) | `0.5` | Fraction of each tooth's angular period occupied by its flat tip |
| `anchor_x` | Position | Offset X | float | `0.0` | Offset as a factor of radius |
| `anchor_y` | Position | Offset Y | float | `0.0` | Offset as a factor of radius |
| plus `seed`/`plot` and the Transform group | | | | | |

## Tunnel (`create_tunnel`)

Direct ask ("we want another shape: a tunnel: a round version of it and a rectangular version of
it. and we want to be able to adjust its path (turning left sharply, smoothly, at some point) and
length. and we want to be able to modify its proportions and size"). A constant-width band
following a turtle-graphics path (`segment_lengths` connected by `turn_angles`), buffered via
`shapely`'s own `LineString(...).buffer(...)` -- same "buffer a centerline" mechanism the Height
Brush's own stroke footprint uses (`_elliptical_stroke_footprint`, height_layer.py).

| Parameter | Group | UI Name | Type | Default | Description |
|---|---|---|---|---|---|
| `width` | Shape | Width | float (>0) | `300.0` | Tunnel width (cross-section thickness), pre rotation/scale |
| `style` | Shape | Style | enum: round / rectangular | `round` | `round` = rounded end caps and joins (a tube); `rectangular` = flat end caps and mitred corners (a corridor) |
| `segment_lengths` | Shape | Segment Lengths | list[float] | `[1000.0]` | Length of each straight stretch of the path, in walking order (total path length = their sum) |
| `turn_angles` | Shape | Turn Angles | list[float] | `[]` | Turn angle in degrees after each segment except the last (positive = left/CCW, negative = right/CW) -- needs `len(segment_lengths)-1` entries, missing ones default to 0 (straight through) |
| `corner_style` | Shape | Corner Style | enum: sharp / smooth | `smooth` | `sharp` = a hard mitred corner; `smooth` = a filleted arc of radius `corner_radius` |
| `corner_radius` | Shape | Corner Radius | float (≥0) | `150.0` | Fillet radius for `smooth` corners, pre rotation/scale -- auto-shrunk at any corner whose adjacent segments are too short to fit it |
| `anchor_x` | Position | Offset X | float | `0.0` | Rigid whole-shape offset x, applied to the path's own start point |
| `anchor_y` | Position | Offset Y | float | `0.0` | Rigid whole-shape offset y, applied to the path's own start point |
| plus `seed`/`plot` and the Transform group (`scale_x`/`scale_y` here doubles as "modify its proportions" -- non-uniform scale stretches width independently of length) | | | | | |

## Open questions for the UI-rework discussion

- Proposed groups so far: **Shape** (this generator's own defining params), **Position** (anchor
  offset), **Transform** (rotation/scale/skew/buffer + pivots), **Rings**, **Cuts**, **Wiggle**,
  **Constraints** (Ngon-only), **Structure** (meld/clip/every_nth/etc.), **Advanced** (seed/plot).
  Worth confirming these match how you'd actually want the form sectioned, before wiring section
  headers into `ParameterRenderer.tsx`.
- `plot` and `return_groups` are flagged "hide" above — neither seems like something a real user
  should ever touch from the UI (one's a server-side debug plot, the other is a deprecated no-op).
  Confirm before actually removing them from the rendered form.
- The slider-for-numeric-inputs ROADMAP item ("add a slider for static/empty numeric inputs,
  except pivot points picked on canvas") applies most obviously to the **Shape** and **Transform**
  groups here — the *_ratio params in particular (0–1 range) are exactly the kind of input that
  wants a slider.
