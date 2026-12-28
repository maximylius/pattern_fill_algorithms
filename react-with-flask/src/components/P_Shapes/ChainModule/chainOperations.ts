import { OpDef, OpParam } from './chainTypes';
import { OpParamInput } from './OpParamInput';

// ---------------------------------------------------------------------------
// Constants
// ---------------------------------------------------------------------------

// "Warp by Height Map" -- direct ask: distort an arbitrary shape (not just a tiled pattern sheet)
// via a Height Map layer's own composited surface, applied IN PLACE on the shape's own chain (same
// "op reshapes rings, origin recipe remembers the op+params for later re-edit" convention every
// other op here already follows). Backend: `ext_warp_height_map` (shape_operations.py), reusing
// `pattern_projection.py`'s exact per-point perspective math -- see that module's own doc comment
// for the camera/reference-height/subdivision reasoning.
//
// Declared as its own separately-annotated `const` (`: OpDef`), NOT inline inside the `OPERATIONS`
// array literal below: this op's ~11 params, inlined directly into that one huge array literal,
// pushed TypeScript's own union-complexity limit past its threshold ("Expression produces a union
// type that is too complex to represent") in every OTHER file that imports `OPERATIONS`
// (FontGlobalParamsPanel.tsx's own style-fallback picker, which reuses this exact op vocabulary) --
// confirmed by testing "remove the op entirely" (fixes it) vs. "keep the op, give it an explicit
// standalone `OpDef` annotation instead of an inline literal" (ALSO fixes it) -- TypeScript's
// complexity blowup happens specifically when it has to infer ONE GIANT literal array's type in a
// single pass; giving one large entry its own separate, already-checked-against-`OpDef` type first
// avoids that combinatorial explosion, with zero change to the actual op or its params.
export const WARP_HEIGHT_MAP_OP: OpDef = {
  value: 'warp_height_map', label: 'Warp by Height Map', group: 'edit',
  params: [
    // Deliberately `type: 'text'`, NOT a new discriminated-union variant on `OpParam`: adding one
    // ALSO pushed the same complexity limit past its threshold (confirmed the same way) --
    // `OpParamInput` special-cases the RENDERING for this specific param NAME instead (a dynamic
    // Height Map layer picker, not a plain text box), sidestepping the type-level cost for a
    // UI-only distinction.
    { name: 'height_map_layer_id', type: 'text', default: '', label: 'height map' },
    {
      name: 'focal_distance', type: 'number', default: 1000.0, step: 'any', width: '5rem', label: 'focal dist',
      description: 'Camera image-plane distance D -- larger values approach a flat/orthographic look, smaller values exaggerate perspective (closer to fisheye).',
    },
    {
      name: 'reference_height', type: 'number', default: 0.0, step: 'any', width: '5rem', label: 'ref height',
      description: 'The height at which a point\'s own size stays UNCHANGED after warping -- lets you pick "this elevation is true size" independent of the height map\'s own zero level.',
    },
    {
      name: 'max_segment_length', type: 'number', default: 0, step: 'any', width: '5rem', label: 'subdivide',
      description: '0 = no subdivision (only this shape\'s own existing vertices are warped). A large shape spanning a heterogeneous height region needs more sample points along its straight edges to actually follow the surface\'s curvature -- set this to the longest edge length you want to allow.',
    },
    {
      name: 'camera_x', type: 'number', default: 0.0, step: 'any', width: '4.5rem', label: 'cam x',
      description: 'Camera position, in the same (x, y, height) space the height map itself produces. Defaults (all zero) derive a straight-down camera from focal_distance.',
    },
    { name: 'camera_y', type: 'number', default: 0.0, step: 'any', width: '4.5rem', label: 'cam y' },
    {
      name: 'camera_z', type: 'number', default: 0.0, step: 'any', width: '4.5rem', label: 'cam height',
      description: '0 = derive from focal_distance (straight down). A nonzero value positions the camera at exactly this height instead.',
    },
    {
      name: 'camera_dir_x', type: 'number', default: 0.0, step: 'any', width: '4.5rem', label: 'aim x',
      description: 'Camera look direction. Default (0, 0, 1) looks straight down through the height axis.',
    },
    { name: 'camera_dir_y', type: 'number', default: 0.0, step: 'any', width: '4.5rem', label: 'aim y' },
    { name: 'camera_dir_z', type: 'number', default: 1.0, step: 'any', width: '4.5rem', label: 'aim height' },
    { name: 'blend_mode', type: 'enum', default: 'override', options: ['override', 'max', 'min', 'add'], label: 'blend' },
  ],
};

export const OPERATIONS: OpDef[] = [
  { value: 'intersection',         label: 'Intersection',         group: 'combine' },
  { value: 'difference_left',      label: 'Difference (left)',    group: 'combine' },
  { value: 'difference_right',     label: 'Difference (right)',   group: 'combine' },
  { value: 'symmetric_difference', label: 'Sym. Difference',      group: 'combine' },
  { value: 'skeleton_of',          label: 'Skeleton of',          group: 'combine' },
  { value: 'union',                label: 'Union',                group: 'combine' },
  { value: 'group',                label: 'Group',                group: 'combine' },
  { value: 'bind_skeleton',        label: 'Bind Skeleton',        group: 'combine' },
  {
    // ROADMAP: expose the backend's select_group/resolve_group_selection (structural-grouping
    // Phase 3/4, api/CLAUDE.md) in the methods dropdown -- only resolvable when this op's primary
    // input is a bare (unbuilt) SmartShape (see api.py::_shape_module_data_to_py's groupSelection
    // handling), same limitation Explode already has. `indices` is a compact text mini-syntax
    // (not a dedicated list-of-objects widget) parsed by `parseSelectGroupIndices` (shapeModule.ts)
    // right where op.params becomes the real request: "0,2" = literal parts 0 and 2, "5-10" = every
    // part from 5 to 10, "5-10:2" = every 2nd part in that range ("every nth") -- comma-separated
    // pieces OR together, matching the backend's own mixed literal/stride-range list format.
    value: 'select_group', label: 'Select Polygon(s)', group: 'edit',
    params: [
      {
        name: 'indices', type: 'text', default: '0', width: '9rem', label: 'indices', placeholder: 'e.g. 0,2,5-10:2',
        description: 'Which parts to keep, by their flat position in the shape\'s part list (0-based). '
          + 'Comma-separate multiple pieces; each piece is either a single index ("2") or a stride range '
          + '"from-to:step" ("5-10:2" = every 2nd part from 5 up to but not including 10). Pieces are OR\'d '
          + 'together, e.g. "0,2,5-10:2" keeps parts 0 and 2 plus every 2nd part from 5-10. An out-of-range '
          + 'or negative index wraps around (modulo the actual part count), so this still works even when '
          + 'the count is a Randomizer/Reactive value not known ahead of time -- ranges resolve against '
          + 'whatever the real count turns out to be at build time.',
      },
      { name: 'invert', type: 'bool', default: false, label: 'invert' },
    ],
  },
  {
    value: 'buffer', label: 'Buffer', group: 'edit',
    params: [
      { name: 'distance',     type: 'number', default: 1,       step: 'any', width: '5rem' },
      { name: 'quad_segs',    type: 'number', default: 16,      step: 1,     width: '4rem', label: 'segs' },
      { name: 'cap_style',    type: 'enum',   default: 'round', options: ['round', 'flat', 'square'] },
      { name: 'join_style',   type: 'enum',   default: 'round', options: ['round', 'mitre', 'bevel'] },
      { name: 'mitre_limit',  type: 'number', default: 5.0,     step: 'any', width: '4rem', label: 'mitre lim' },
      { name: 'single_sided', type: 'bool',   default: false },
    ],
  },
  {
    value: 'closing', label: 'Closing', group: 'edit',
    params: [
      { name: 'distance',  type: 'number', default: 1,  step: 'any', width: '5rem' },
      { name: 'quad_segs', type: 'number', default: 16, step: 1,     width: '4rem', label: 'segs' },
    ],
  },
  {
    value: 'opening', label: 'Opening', group: 'edit',
    params: [
      { name: 'distance',  type: 'number', default: 1,  step: 'any', width: '5rem' },
      { name: 'quad_segs', type: 'number', default: 16, step: 1,     width: '4rem', label: 'segs' },
    ],
  },
  {
    value: 'translate', label: 'Move', group: 'edit',
    params: [
      { name: 'xoff', type: 'number', default: 0.0, step: 'any', width: '5rem' },
      { name: 'yoff', type: 'number', default: 0.0, step: 'any', width: '5rem' },
    ],
  },
  {
    value: 'rotate', label: 'Rotate', group: 'edit',
    params: [
      { name: 'angle',       type: 'number', default: 0.0,      step: 'any', width: '5rem' },
      { name: 'origin',      type: 'enum',   default: 'center', options: ['center', 'centroid', 'bottom-left', 'bottom-right', 'top-left', 'top-right'] },
      { name: 'use_radians', type: 'bool',   default: false,    label: 'radians' },
    ],
  },
  {
    value: 'mirror', label: 'Mirror', group: 'edit',
    params: [
      { name: 'angle',  type: 'number', default: 90.0, step: 'any', width: '5rem', description: 'Angle of the mirror axis from the x axis (0-180): 90 is vertical (left-right flip), 0 horizontal (up-down flip)' },
      { name: 'origin', type: 'enum',   default: 'center', options: ['center', 'centroid', 'bottom-left', 'bottom-right', 'top-left', 'top-right'] },
    ],
  },
  {
    value: 'scale', label: 'Scale', group: 'edit',
    params: [
      { name: 'xfact',  type: 'number', default: 1.0, step: 'any', width: '5rem' },
      { name: 'yfact',  type: 'number', default: 1.0, step: 'any', width: '5rem' },
      { name: 'origin', type: 'enum',   default: 'center', options: ['center', 'centroid', 'bottom-left', 'bottom-right', 'top-left', 'top-right'] },
    ],
  },
  {
    value: 'simplify', label: 'Simplify', group: 'edit',
    params: [
      { name: 'tolerance',         type: 'number', default: 0.1,  step: 'any', width: '5rem' },
      { name: 'preserve_topology', type: 'bool',   default: true, label: 'keep topology' },
    ],
  },
  {
    value: 'skew', label: 'Skew', group: 'edit',
    params: [
      { name: 'xs',          type: 'number', default: 0.0, step: 'any', width: '5rem' },
      { name: 'ys',          type: 'number', default: 0.0, step: 'any', width: '5rem' },
      { name: 'origin',      type: 'enum',   default: 'center', options: ['center', 'centroid', 'bottom-left', 'bottom-right', 'top-left', 'top-right'] },
      { name: 'use_radians', type: 'bool',   default: false, label: 'radians' },
    ],
  },
  {
    value: 'generate_skeleton', label: 'Skeleton', group: 'edit',
    params: [
      { name: 'progress',           type: 'number', default: 0.01,  step: 'any', width: '5rem' },
      { name: 'join_style',         type: 'enum',   default: 'mitre', options: ['round', 'mitre', 'bevel'] },
      { name: 'mitre_limit',        type: 'number', default: 5.0,   step: 'any', width: '4rem', label: 'mitre lim' },
      { name: 'simplify_tolerance', type: 'number', default: 0.001, step: 'any', width: '5rem', label: 'simplify' },
    ],
  },
  {
    value: 'remove_collinear_points', label: 'Remove Collinear', group: 'edit',
    params: [
      { name: 'tolerance', type: 'number', default: 1e-9, step: 'any', width: '6rem' },
    ],
  },
  {
    value: 'densify_polygon', label: 'Densify', group: 'edit',
    params: [
      { name: 'points_per_segment',     type: 'number', default: 1,    step: 1,    width: '4rem', label: 'pts/seg' },
      { name: 'sparse_bias',            type: 'bool',   default: true,  label: 'sparse bias' },
      { name: 'remove_collinear_first', type: 'bool',   default: true,  label: 'rm collinear' },
    ],
  },
  {
    value: 'densify_smart', label: 'Densify Smart', group: 'edit',
    params: [
      { name: 'iterations',             type: 'number', default: 3,    step: 1,    width: '4rem' },
      { name: 'curvature_influence',    type: 'number', default: 0.5,  step: 'any', width: '5rem', label: 'curvature' },
      { name: 'sharp_corner_threshold', type: 'number', default: 45.0, step: 'any', width: '5rem', label: 'sharp °' },
      { name: 'sparse_bias',            type: 'bool',   default: true,  label: 'sparse bias' },
      { name: 'remove_collinear_first', type: 'bool',   default: true,  label: 'rm collinear' },
    ],
  },
  {
    value: 'smooth_geom', label: 'Smooth', group: 'edit',
    params: [
      { name: 'simplify_tolerance', type: 'number', default: 0.5, step: 'any', width: '5rem', label: 'simplify' },
      { name: 'buffer_distance',    type: 'number', default: 1.0, step: 'any', width: '5rem', label: 'buffer' },
    ],
  },
  WARP_HEIGHT_MAP_OP,
];

/** A pre-simplified, already-explicitly-typed mirror of `OPERATIONS`, for consumers OUTSIDE this
 *  file that don't need the full `OpParam` discriminated union (FontGlobalParamsPanel.tsx's own
 *  style-fallback picker, which reuses this op vocabulary but only ever renders the plain
 *  number/enum/bool/text shapes). `warp_height_map` excluded outright -- its
 *  `height_map_layer_id` param (a dynamic Height Map layer picker, special-cased by NAME in this
 *  file's own `OpParamInput`, see that check's own comment) has no meaning for a glyph
 *  style-fallback transform, there's no height-map concept in font styling.
 *
 *  Exists ONLY because importing `OPERATIONS` (typed `OpDef[]`, embedding the full `OpParam`
 *  union) directly into that other file pushes TypeScript's own union-complexity limit past its
 *  threshold ("Expression produces a union type that is too complex to represent") the moment
 *  it's referenced there -- confirmed a downstream `as unknown as SimpleType[]` cast in the
 *  CONSUMING file does NOT help (the failure happens at import/reference time, before any cast
 *  runs). Computing an explicitly-typed, already-simplified array HERE instead -- in the same
 *  file that already has to resolve `OpDef`/`OpParam`'s full complexity for `OPERATIONS` itself
 *  regardless -- means the consuming file never touches the complex type at all, only this
 *  already-resolved, plainly-typed one. */
export interface SimpleOpParam {
  name: string; label?: string; type: string; default: unknown;
  step?: number | 'any'; width?: string; options?: string[];
}
export interface SimpleOpDef { value: string; label: string; group: string; params?: SimpleOpParam[] }
export const EDIT_OPS_SIMPLE: SimpleOpDef[] = (
  OPERATIONS.filter(op => op.group === 'edit' && op.value !== 'warp_height_map') as unknown as SimpleOpDef[]
);
