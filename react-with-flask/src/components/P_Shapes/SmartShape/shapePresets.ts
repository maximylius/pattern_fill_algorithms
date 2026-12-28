/**
 * Smart-shape PRESETS -- ROADMAP item ("integrate smart shapes into the simple shape browse
 * window ... most dumb shapes are basically sub functions of our smart shapes ... express them
 * as configs of those smart shapes with 'lower degrees of freedom'").
 *
 * A preset is a restricted-parameter view onto a real backend smart-shape generator
 * (`func_interface.py`'s `get_smart_shapes_function_map()` keys -- `baseGeneratorName` below must
 * be one of those exact strings, e.g. `'N-Sided Polygon'`, `'Circle Sectors'`, `'Circle Rays'`).
 * `fixedParams` are baked in (not shown to the user); `exposedParams` names which of the base
 * generator's OWN params this preset surfaces in the (restricted) param form -- the "Generalize"
 * action drops `fixedParams` back into ordinary editable params and shows the base generator's
 * full param set, pre-filled with the preset's current values, with NO geometry change at the
 * moment of conversion (see `useShapeConversion.ts`'s existing "Convert to Smart Ngon" for the
 * established pattern this must mirror both pre-insert, in `SmartShapeForm.tsx`, and post-insert,
 * in `ShapePropsPanel.tsx` -- neither consumer is wired up to this data yet, see ROADMAP/CHANGELOG
 * for what phase this is).
 *
 * Generalization is a GRAPH, not a chain (`GENERALIZES_TO` below): a Square is a Rectangle (ratio 1) AND a
 * Rhombus (angle 90), both are Parallelograms, a Rhombus is also a Kite, a Circle is a superellipse with
 * exponent 2, and so on. Each edge carries a converter that rewrites the arguments so the target reproduces the
 * source shape exactly (verified against the real generators), including across generators. `generalizationOptions`
 * lists every reachable target, ordered so a shape that generalizes to another always comes before it, with the
 * source's raw generator last.
 *
 * Every preset below was verified by calling the REAL generator functions directly (not just
 * eyeballed) -- see the per-preset comment for the exact check and result. Verification ran
 * in-process against `py_patterns.smart_shapes.*` (same code the `/api/load-interface/smart-shapes/
 * generate` route calls into) rather than over real HTTP, since this phase has no frontend/backend
 * wiring yet to round-trip through -- flagged honestly, not a full HTTP round-trip.
 */

export type ShapePresetParamValue = string | number | boolean | number[] | string[] | Record<string, unknown>;

export interface PresetDerivedParam {
    name: string;
    description: string;
    default: number;
    /** Lower bound (exclusive when `exclusiveMin`). */
    min: number;
    exclusiveMin?: boolean;
    /** Omit for an open-ended slider (0 to infinity). */
    max?: number;
    /** `v` is the new value; `args` the current args, for presets whose controls depend on each other. */
    toArgs: (v: number, args: Record<string, unknown>) => Record<string, ShapePresetParamValue>;
    fromArgs: (args: Record<string, unknown>) => number | undefined;
}

export interface ShapePreset {
    id: string;
    label: string;
    /** Exact key from `func_interface.py`'s `get_smart_shapes_function_map()`. */
    baseGeneratorName: string;
    /** Baked-in param values, not shown in this preset's own restricted form. */
    fixedParams: Record<string, ShapePresetParamValue>;
    /** Names of the base generator's own params this preset exposes as user-editable, on top of
     *  the always-present transform group (rotation/scale_x/scale_y/... -- see
     *  `apply_geom_transforms` in `smart_shape_helpers.py`). An empty array means "just size", the
     *  restricted param is conventionally named 'scale' or 'radius' per generator. */
    exposedParams: string[];
    /** Simple controls that stand in for the generator's own, more awkward arguments (a list of side lengths, a
     *  list of angles): the value is never stored itself, it is turned into generator args on every change and
     *  read back from them, so Generalize needs no conversion and the full form shows the real arguments. */
    derivedParams?: PresetDerivedParam[];
    /** Rings / Cuts sections that are always on for this preset: the form shows their list inputs without the
     *  "Enable ..." switch. */
    forcedOn?: ('rings' | 'cuts')[];
    /** The preset restricts the form beyond `fixedParams` (e.g. which side pairs may be striped), so the raw generator is still a real
     *  generalization even when nothing is locked. */
    restrictsUi?: boolean;
    /** A shape the user saved to the library (see `Library/userShapes.ts`): the library item id, and the channels it uses (brought into the
     *  project when the shape is picked). */
    userItemId?: string;
    channels?: Record<string, unknown>;
    /** Extra search words (a library shape's keywords). */
    aliases?: string[];
    tags: string[];
}

const num = (v: unknown, fallback: number) => (typeof v === 'number' && Number.isFinite(v) ? v : fallback);
const listAt = (args: Record<string, unknown>, key: string, i: number): number | undefined => {
    const l = args[key];
    return Array.isArray(l) && typeof l[i] === 'number' ? l[i] as number : undefined;
};
const rad = (deg: number) => (deg * Math.PI) / 180;

// Four-sided shapes on the N-Sided Polygon generator: side_lengths and angles must be given in matching order
// (side i runs between corner i and corner i+1, verified against the generator).
const sidesRatio = (r: number) => (r >= 1 ? [1, 1 / r, 1, 1 / r] : [r, 1, r, 1]);
const ratioFromSides = (args: Record<string, unknown>) => {
    const a = listAt(args, 'side_lengths', 0), b = listAt(args, 'side_lengths', 1);
    return a !== undefined && b ? a / b : undefined;
};
// Every four-sided builder resets the flags and lists the others set, so converting between them never leaves a
// stale `equilateral` or angle list behind. `scale` is explicit: the angles-only path sizes a shape at a tenth of the
// regular one, so a rhombus needs 10000 where the rest need 1000.
const QUAD_RESET = { equiangular: false, equilateral: false, parallel: false, angles: [] as number[], side_lengths: [] as number[] };
const squareArgs = { ...QUAD_RESET, equiangular: true, equilateral: true, parallel: true, scale: 1000 };
const rectangleArgs = (r: number) => ({ ...QUAD_RESET, equiangular: true, parallel: true, side_lengths: sidesRatio(r), scale: 1000 });
const rhombusArgs = (angle: number) => ({ ...QUAD_RESET, equilateral: true, parallel: true, angles: [angle, 180 - angle, angle, 180 - angle], scale: 10000 });
const angleParam = (default_: number, toArgs: PresetDerivedParam['toArgs']): PresetDerivedParam => ({
    name: 'angle', description: 'Acute interior angle in degrees', default: default_, min: 1, max: 89,
    toArgs,
    fromArgs: (args) => listAt(args, 'angles', 0),
});
const parallelogramArgs = (angle: number, ratio: number) => ({ ...QUAD_RESET, parallel: true, side_lengths: sidesRatio(ratio), angles: [angle, 180 - angle, angle, 180 - angle], scale: 1000 });
const trapezoidArgs = (baseAngle: number, top: number) => {
    // Isosceles trapezoid with base 1: legs L = (1 - top) / (2 cos(base angle)).
    const leg = (1 - top) / (2 * Math.cos(rad(baseAngle)));
    return { ...QUAD_RESET, side_lengths: [1, leg, top, leg], angles: [baseAngle, baseAngle, 180 - baseAngle, 180 - baseAngle], scale: 1000 };
};
const kiteHeights = (args: Record<string, unknown>): { h1: number; h2: number } | undefined => {
    const s1 = listAt(args, 'side_lengths', 0), s2 = listAt(args, 'side_lengths', 1);
    return s1 !== undefined && s2 !== undefined && s1 >= 1 && s2 >= 1 ? { h1: Math.sqrt(s1 * s1 - 1), h2: Math.sqrt(s2 * s2 - 1) } : undefined;
};
const kiteAspect = (args: Record<string, unknown>) => { const k = kiteHeights(args); return k ? (k.h1 + k.h2) / 2 : undefined; };
const kiteWaist = (args: Record<string, unknown>) => { const k = kiteHeights(args); return k && k.h1 + k.h2 > 0 ? k.h1 / (k.h1 + k.h2) : undefined; };
const kiteArgs = (aspect: number, waist: number, scale = 1000) => {
    // Half-width 1; total height = 2 * aspect, split by the waist (the widest points) into h1 above and h2 below.
    const h = 2 * aspect, h1 = waist * h, h2 = (1 - waist) * h;
    const s1 = Math.hypot(1, h1), s2 = Math.hypot(1, h2);
    const top = (2 * Math.atan(1 / h1) * 180) / Math.PI, bottom = (2 * Math.atan(1 / h2) * 180) / Math.PI;
    const side = (360 - top - bottom) / 2;
    return { ...QUAD_RESET, side_lengths: [s1, s2, s2, s1], angles: [top, side, bottom, side], scale };
};

// The two single-value controls of the ring / segment matrix (see the presets below).
const INNER_RATIO: PresetDerivedParam = {
    name: 'inner_ratio', description: 'Inner radius as a fraction of the outer radius (0 = no hole)', default: 0.5, min: 0, max: 1,
    toArgs: v => ({ rings: [Math.min(v, 0.999)] }),
    fromArgs: a => listAt(a, 'rings', 0),
};
const CUT_POSITION: PresetDerivedParam = {
    name: 'cut_position', description: 'Where the cut sits across the diameter (0 = no cut, 0.5 = a half, towards 1 = a thin cap)', default: 0.5, min: 0, max: 1,
    toArgs: v => ({ cuts: [1.0, Math.min(v, 0.999)] }),
    fromArgs: a => listAt(a, 'cuts', 1),
};

export const SHAPE_PRESETS: ShapePreset[] = [
    // --- Former simple shapes ------------------------------------------------------------------
    // Circle: Circle Sectors with a single full sector. Only its resolution is a property (Advanced);
    // radius/rotation come from the Transform section or drawing. Ellipse is a circle drawn unlocked.
    {
        id: 'circle',
        label: 'Circle',
        baseGeneratorName: 'Circle Sectors',
        fixedParams: { n: 1 },
        exposedParams: ['n_segments'],
        tags: ['circular'],
    },
    {
        id: 'triangle-eq',
        label: 'Equilateral Triangle',
        baseGeneratorName: 'N-Sided Polygon',
        fixedParams: { n: 3, equiangular: true, equilateral: true },
        exposedParams: [],
        tags: ['triangle', 'polygon'],
    },
    // Angles [45, 90, 45] give an exact right isosceles triangle; `scale` is x10 because the custom-angles
    // path sizes the shape at a tenth of the regular one.
    {
        id: 'triangle-right',
        label: '90° Triangle',
        baseGeneratorName: 'N-Sided Polygon',
        fixedParams: { n: 3, angles: [45, 90, 45], scale: 10000 },
        exposedParams: [],
        tags: ['triangle', 'polygon'],
    },
    {
        id: 'regular-polygon',
        label: 'Regular Polygon',
        baseGeneratorName: 'N-Sided Polygon',
        fixedParams: { n: 5, equiangular: true, equilateral: true },
        exposedParams: ['n'],
        tags: ['polygon'],
    },

    // --- Quadrilateral family: Square -> Rectangle -> N-Sided Polygon ------------------------
    // Verified directly: create_ngon(n=4, equiangular=True, equilateral=True, scale=100.0)
    // -> bounds (-5,-5,5,5), i.e. a true 10x10 square centered on its own anchor. Only `scale`
    // needs to be exposed (side length is derived from scale's own 0.1-per-unit convention baked
    // into ngon.py's equilateral fallback -- see that file's comment on why 0.1 is the tuned
    // base-length constant). n=4 always stays fixed for every member of this family.
    {
        id: 'square',
        label: 'Square',
        baseGeneratorName: 'N-Sided Polygon',
        fixedParams: { n: 4, ...squareArgs },
        // Nothing to set: size and rotation come from the Transform section (or from drawing it).
        exposedParams: [],
        tags: ['quadrilateral', 'polygon'],
    },
    // Verified directly: create_ngon(n=4, equiangular=True, parallel=True,
    // side_lengths=[0.2,0.1,0.2,0.1], scale=1000.0) -> bounds (-100,-50,100,50), a true 200x100
    // rectangle. NOTE: unlike circle_sectors/circle_rays, `create_ngon` OWNS `scale_x`/`scale_y`
    // for its own per-vertex step scaling (apply_geom_transforms skips injecting its whole-shape
    // scale_x/scale_y for any generator that already declares those names -- see
    // `smart_shape_helpers.py`'s `apply_geom_transforms`), so Rectangle-as-ngon must vary
    // `side_lengths` (a 2-value width/height pair, cycled to 4 by `parallel`), NOT scale_x/scale_y.
    // A rectangle is the N-Sided Polygon with four equal angles and parallel sides; its only property is the side
    // length ratio (width / height, an open-ended slider from 0 upward). Size comes from the Transform section or
    // from drawing.
    {
        id: 'rectangle',
        label: 'Rectangle',
        baseGeneratorName: 'N-Sided Polygon',
        fixedParams: { n: 4, ...rectangleArgs(2) },
        exposedParams: [],
        derivedParams: [{
            name: 'ratio', description: 'Side length ratio: width divided by height (1 = square, 2 = twice as wide as high)',
            default: 2, min: 0, exclusiveMin: true,
            toArgs: (v) => rectangleArgs(v),
            fromArgs: ratioFromSides,
        }],
        tags: ['quadrilateral', 'polygon'],
    },
    {
        id: 'parallelogram',
        label: 'Parallelogram',
        baseGeneratorName: 'N-Sided Polygon',
        fixedParams: { n: 4, ...parallelogramArgs(70, 2) },
        exposedParams: [],
        derivedParams: [
            angleParam(70, (v, args) => parallelogramArgs(v, ratioFromSides(args) ?? 2)),
            {
                name: 'ratio', description: 'Side length ratio: long side divided by short side', default: 2, min: 0, exclusiveMin: true,
                toArgs: (v, args) => parallelogramArgs(listAt(args, 'angles', 0) ?? 70, v),
                fromArgs: ratioFromSides,
            },
        ],
        tags: ['quadrilateral', 'polygon'],
    },
    {
        id: 'trapezoid',
        label: 'Trapezoid',
        baseGeneratorName: 'N-Sided Polygon',
        fixedParams: { n: 4, ...trapezoidArgs(60, 0.5) },
        exposedParams: [],
        derivedParams: [
            {
                name: 'base_angle', description: 'Interior angle at the base in degrees', default: 60, min: 1, max: 89,
                toArgs: (v, args) => trapezoidArgs(v, num(listAt(args, 'side_lengths', 2), 0.5)),
                fromArgs: (args) => listAt(args, 'angles', 0),
            },
            {
                name: 'top_ratio', description: 'Length of the top side relative to the base (towards 0 = a triangle)',
                default: 0.5, min: 0, exclusiveMin: true, max: 0.999,
                toArgs: (v, args) => trapezoidArgs(num(listAt(args, 'angles', 0), 60), v),
                fromArgs: (args) => listAt(args, 'side_lengths', 2),
            },
        ],
        tags: ['quadrilateral', 'polygon'],
    },
    {
        id: 'kite',
        label: 'Kite',
        baseGeneratorName: 'N-Sided Polygon',
        fixedParams: { n: 4, ...kiteArgs(1.2, 0.35) },
        exposedParams: [],
        derivedParams: [
            {
                name: 'aspect', description: 'Total height relative to the total width (1 = as high as wide)', default: 1.2, min: 0, exclusiveMin: true,
                toArgs: (v, args) => kiteArgs(v, kiteWaist(args) ?? 0.35),
                fromArgs: (args) => kiteAspect(args),
            },
            {
                name: 'waist', description: 'Where the widest points sit between top and bottom (0.5 = a rhombus)', default: 0.35, min: 0, exclusiveMin: true, max: 0.999,
                toArgs: (v, args) => kiteArgs(kiteAspect(args) ?? 1.2, v),
                fromArgs: (args) => kiteWaist(args),
            },
        ],
        tags: ['quadrilateral', 'polygon'],
    },
    // Verified directly: create_ngon(n=4, equilateral=True, parallel=True,
    // angles=[70,110,70,110], scale=1000.0) -> bounds symmetric around origin, area 9396.9 (a
    // proper rhombus with two acute/two obtuse vertex angles, all 4 sides equal). Exposes one
    // "acute angle" value (0-90); the other 3 angles are algebraically derived
    // (`[a, 180-a, a, 180-a]`) by the preset UI, not stored as 4 independent numbers.
    {
        id: 'rhombus',
        label: 'Rhombus / Lozenge',
        baseGeneratorName: 'N-Sided Polygon',
        fixedParams: { n: 4, ...rhombusArgs(70) },
        exposedParams: [],
        derivedParams: [angleParam(70, (v) => rhombusArgs(v))],
        tags: ['quadrilateral', 'polygon'],
    },

    // --- Circle-sector family: Semicircle / Quarter-Circle / general Circle Sector / Ring -----
    // Verified directly: create_circle_sectors(n=1, radius=500, cuts=[1.0, 0.5]) -> bounds
    // (-500,0,500,500), area 392679 vs. an exact half-circle's 392698.75 (0.005% off, pure polygon-
    // approximation error at n_segments=360, not a formula bug). IMPORTANT finding from
    // verification: `apply_linear_cuts` (smart_shape_helpers.py) only actually cuts when
    // `len(cuts_list) > 1` -- a single cuts value (e.g. `cuts=[0.5]`) is silently a no-op (confirmed:
    // produced the FULL circle, not a half). Semicircle's fixedParams therefore bakes the
    // two-value pair `cuts: [1.0, 0.5]`, not a single value.
    {
        id: 'semicircle',
        label: 'Semicircle',
        baseGeneratorName: 'Circle Sectors',
        fixedParams: { n: 1, cuts: [1.0, 0.5], cut_angles: [0.0] },
        // cut_axis rotates which side is the flat edge (exposed so the user can spin it); radius
        // is the size control.
        exposedParams: ['radius', 'cut_axis'],
        tags: ['circular'],
    },
    // Verified directly: create_circle_sectors(n=4, radius=500, every_nth=[4], keep_nth=True,
    // center_sector=False) -> bounds (0,0,500,500), area 196339.5 vs exact quarter 196349.4
    // (same ~0.005% polygon-approximation error). A DEAD END worth recording: tried a
    // two-differently-rotated-`cut_angles` "wedge" via `cuts=[1.0,0.5], cut_angles=[0,90]` hoping
    // it would intersect down to a quarter -- it did NOT (came back as a half-circle-area shape,
    // 392679, not a quarter) -- `apply_linear_cuts` composes cut boundaries as alternating
    // solid/gap STRIPES along one shared axis, not independent wedge half-planes, so it can't
    // produce an arbitrary angular wedge this way. The `every_nth`/`regularity` sector-selection
    // path (below, general Circle Sector) is the real, verified mechanism for angular spans.
    {
        id: 'quarter-circle',
        label: 'Quarter Circle',
        baseGeneratorName: 'Circle Sectors',
        fixedParams: { n: 4, every_nth: [4], keep_nth: true, center_sector: false },
        exposedParams: ['radius'],
        tags: ['circular'],
    },
    // General 0-360 degree circle sector. Verified directly across the full range: span in
    // {10,90,180,270,350} degrees via create_circle_sectors(n=2, radius=500,
    // regularity=[span/360, 1-span/360], every_nth=[2], keep_nth=True, center_sector=False) all
    // matched the exact expected sector area (pi*r^2*span/360) to within ~0.005-0.15%, the same
    // small polygon-approximation error seen throughout, confirming the formula holds continuously,
    // not just at the 90/180 special cases. `exposedParams` surfaces a single 'span_degrees'
    // (0-360) that the preset UI algebraically expands into `regularity: [span/360, 1-span/360]`
    // -- NOT a raw exposure of `regularity` itself, since the raw param is a 2-list whose second
    // value is dependent on the first for this preset to make sense as "one angle knob".
    // NOTE on exposedParams here: the design doc originally envisioned a single derived
    // "span_degrees" knob (algebraically expanding to `regularity`) -- Phase 2's generic preset
    // mechanism (`SmartShapeForm.tsx`) only filters the REAL param list down to real param names,
    // it doesn't yet support a derived/synthetic exposed param with its own two-way mapping. Until
    // that's built, this preset exposes the real `regularity` param directly (a 2-value list, the
    // first entry being the fraction of 360 degrees to keep) -- a real, working restriction, just
    // one step short of the friendlier single-angle-slider UX originally envisioned. Flagged in
    // CHANGELOG/ROADMAP as the concrete remaining gap for this preset specifically.
    {
        id: 'circle-sector',
        label: 'Circle Sector',
        baseGeneratorName: 'Circle Sectors',
        fixedParams: { n: 2, every_nth: [2], keep_nth: true, center_sector: false },
        exposedParams: ['regularity', 'radius', 'cut_axis'],
        tags: ['circular'],
    },
    // The ring / segment family of the circle: a 2 x 2 matrix, each axis either ONE value or a list. Rings are concentric bands (a ring is
    // the inner radius as a fraction of the outer one), segments are parallel chord cuts (a cut is where the chord sits across the diameter).
    // A single ring or cut is one slider where 0 means none, so a plain circle, a ring and a circle segment are special cases of these four
    // (verified: rings [0.5] gives the annulus, cuts [1, v] the cap above the chord; `rings` of 1 degenerates, hence the cap just below it).
    //                  one cut           cuts list
    //   one ring   Ring Segment     Ring Segments
    //   rings      Rings Segment    Rings Segments
    {
        id: 'ring-segment',
        label: 'Ring Segment',
        baseGeneratorName: 'Circle Sectors',
        fixedParams: { n: 1, rings: [0.5], cuts: [1.0, 0.5], cut_angles: [0.0] },
        exposedParams: ['radius', 'cut_axis'],
        derivedParams: [INNER_RATIO, CUT_POSITION],
        tags: ['circular'],
    },
    {
        id: 'ring-segments',
        label: 'Ring Segments',
        baseGeneratorName: 'Circle Sectors',
        fixedParams: { n: 1, rings: [0.5], cuts: [0.9, 0.7, 0.5, 0.3], cut_angles: [0.0] },
        exposedParams: ['cuts', 'cut_angles', 'cut_axis', 'radius'],
        derivedParams: [INNER_RATIO],
        forcedOn: ['cuts'],
        tags: ['circular'],
    },
    {
        id: 'rings-segment',
        label: 'Rings Segment',
        baseGeneratorName: 'Circle Sectors',
        fixedParams: { n: 1, rings: [0.7, 0.4], cuts: [1.0, 0.5], cut_angles: [0.0] },
        exposedParams: ['rings', 'ring_keep_first', 'cut_axis', 'radius'],
        derivedParams: [CUT_POSITION],
        forcedOn: ['rings'],
        tags: ['circular'],
    },
    {
        id: 'rings-segments',
        label: 'Rings Segments',
        baseGeneratorName: 'Circle Sectors',
        fixedParams: { n: 1, rings: [0.7, 0.4], cuts: [0.9, 0.7, 0.5, 0.3], cut_angles: [0.0] },
        exposedParams: ['rings', 'ring_keep_first', 'cuts', 'cut_angles', 'cut_axis', 'radius'],
        forcedOn: ['rings', 'cuts'],
        tags: ['circular'],
    },

    // --- Circle Cluster family: circles combined by intersection / union / hull / difference ----------------
    // `distance` is the gap between adjacent centres as a fraction of the first circle's radius; 1 = each
    // circle passes through its neighbours' centres (the classic vesica piscis / Reuleaux construction).
    {
        id: 'vesica-piscis',
        label: 'Vesica Piscis',
        baseGeneratorName: 'Circle Cluster',
        fixedParams: { mode: 'intersection', n: 2, distance: 1, radius_ratio: 1 },
        exposedParams: ['distance', 'radius_ratio'],
        tags: ['circular'],
    },
    {
        id: 'reuleaux-triangle',
        label: 'Reuleaux Triangle',
        baseGeneratorName: 'Circle Cluster',
        fixedParams: { mode: 'intersection', n: 3, distance: 1, radius_ratio: 1 },
        exposedParams: [],
        tags: ['circular'],
    },
    {
        id: 'circle-intersection',
        label: 'Circle Intersection',
        baseGeneratorName: 'Circle Cluster',
        fixedParams: { mode: 'intersection', n: 4, distance: 1, radius_ratio: 1 },
        exposedParams: ['n', 'distance', 'radius_ratio'],
        tags: ['circular'],
    },
    {
        id: 'foil',
        label: 'Foil (Trefoil, Quatrefoil...)',
        baseGeneratorName: 'Circle Cluster',
        fixedParams: { mode: 'union', n: 4, distance: 1.4, radius_ratio: 1, center_circle: true },
        exposedParams: ['n', 'distance'],
        tags: ['circular'],
    },
    {
        id: 'stadium',
        label: 'Stadium',
        baseGeneratorName: 'Circle Cluster',
        fixedParams: { mode: 'hull', n: 2, distance: 2, radius_ratio: 1 },
        exposedParams: ['distance'],
        tags: ['circular'],
    },
    // The crescent: the first circle minus a second one on the same y whose radius follows from its shift (r1 = r0 -
    // shift), so it comes as close to the outer edge as floating point allows. `touch` off stops a hair short (a
    // hairline-thin closed ring), on crosses the edge by that margin (a true open crescent).
    {
        id: 'crescent',
        label: 'Crescent',
        baseGeneratorName: 'Circle Cluster',
        fixedParams: { mode: 'crescent', distance: 0.5 },
        exposedParams: ['touch'],
        // Shift of the inner circle as a fraction of the radius; 100% (the inner circle's radius shrinks to 0) is the end.
        derivedParams: [{
            name: 'distance', description: "Shift of the cut-out circle, as a fraction of the radius", default: 0.5, min: 0, max: 1,
            toArgs: v => ({ distance: v }),
            fromArgs: a => (typeof a.distance === 'number' ? a.distance : undefined),
        }],
        tags: ['circular'],
    },
    {
        id: 'circle-difference',
        label: 'Circle Difference',
        baseGeneratorName: 'Circle Cluster',
        fixedParams: { mode: 'difference', n: 2 },
        exposedParams: ['distance', 'radius_ratio'],
        tags: ['circular'],
    },

    // --- Curves: every family is its own generator (`py_patterns/smart_shapes/curves.py`) -------------------------
    { id: 'heart', label: 'Heart', baseGeneratorName: 'Heart', fixedParams: {}, exposedParams: [], tags: ['curve'] },
    { id: 'teardrop', label: 'Teardrop', baseGeneratorName: 'Teardrop', fixedParams: {}, exposedParams: ['sharpness'], tags: ['curve'] },
    { id: 'egg', label: 'Egg', baseGeneratorName: 'Egg', fixedParams: {}, exposedParams: ['skew'], tags: ['curve'] },
    { id: 'superellipse', label: 'Superellipse / Squircle', baseGeneratorName: 'Superellipse', fixedParams: {}, exposedParams: ['exponent'], tags: ['curve'] },
    { id: 'lemniscate', label: 'Lemniscate (Infinity)', baseGeneratorName: 'Lemniscate', fixedParams: {}, exposedParams: [], tags: ['curve'] },
    // A cardioid is an epicycloid with one cusp (and a limacon with loop 1): two ways to generalize.
    { id: 'cardioid', label: 'Cardioid', baseGeneratorName: 'Epicycloid', fixedParams: { cusps: 1 }, exposedParams: [], tags: ['curve'] },
    { id: 'limacon', label: 'Limacon', baseGeneratorName: 'Limacon', fixedParams: {}, exposedParams: ['loop'], tags: ['curve'] },
    { id: 'hypocycloid', label: 'Hypocycloid / Astroid', baseGeneratorName: 'Hypocycloid', fixedParams: {}, exposedParams: ['cusps'], tags: ['curve'] },
    { id: 'epicycloid', label: 'Epicycloid', baseGeneratorName: 'Epicycloid', fixedParams: {}, exposedParams: ['cusps'], tags: ['curve'] },
    { id: 'rose', label: 'Rose / Flower', baseGeneratorName: 'Rose', fixedParams: {}, exposedParams: ['petals'], tags: ['curve'] },
    { id: 'superformula', label: 'Superformula', baseGeneratorName: 'Superformula', fixedParams: {}, exposedParams: ['m', 'n1', 'n2', 'n3', 'a', 'b'], tags: ['curve'] },
    { id: 'spiral', label: 'Spiral', baseGeneratorName: 'Spiral', fixedParams: {}, exposedParams: ['spiral_type', 'turns', 'thickness'], tags: ['curve'] },

    // --- Striped polygons: Striped Polygon is the generator; the Even Polygon (stripes only between directly opposite sides) and the
    // Trapezoid (half a regular hexagon) are its restricted views. The form shows opposite-side toggles for `connections` in both.
    {
        id: 'striped-trapezoid',
        label: 'Striped Trapezoid',
        baseGeneratorName: 'Striped Polygon',
        fixedParams: { n: 4, ...trapezoidArgs(60, 0.5), connections: ['0-2'], sync_stripes: true, pair_settings: {} },
        exposedParams: ['connections', 'sync_stripes', 'positions', 'separate_edges', 'positions_b', 'widths', 'separate_widths', 'widths_b', 'width_mode', 'pair_settings', 'only_stripes'],
        restrictsUi: true,
        tags: ['symbol'],
    },
    {
        id: 'striped-even-polygon',
        label: 'Striped Even Polygon',
        baseGeneratorName: 'Striped Polygon',
        fixedParams: { n: 6, connections: ['0-3'], sync_stripes: true, pair_settings: {} },
        exposedParams: ['scale', 'equiangular', 'angles', 'equilateral', 'side_lengths', 'parallel', 'connections', 'sync_stripes', 'positions', 'separate_edges', 'positions_b', 'widths', 'separate_widths', 'widths_b', 'width_mode', 'pair_settings', 'only_stripes'],
        restrictsUi: true,
        derivedParams: [{
            name: 'sides', description: 'Number of sides (even)', default: 6, min: 4, max: 24,
            toArgs: v => ({ n: Math.max(4, 2 * Math.round(v / 2)) }),
            fromArgs: a => (typeof a.n === 'number' ? a.n : undefined),
        }],
        tags: ['symbol'],
    },

    // --- Circle-rays family: Plus / Cross --------------------------------------------------
    // Verified directly: create_circle_rays(n=4, radius=500, width=[300]) -> bounds
    // (-500,-500,500,500), area 500858.96 (a true 4-armed plus/cross shape -- default `regularity`
    // already spaces the 4 rays evenly at 90 degrees apart, no extra fixedParam needed for that).
    // `width` (a single value, cycled to all 4 rays) is the one exposed "arm thickness" control
    // beyond size.
    {
        id: 'plus',
        label: 'Plus / Cross',
        baseGeneratorName: 'Circle Rays',
        fixedParams: { n: 4, flat_ends: true },
        exposedParams: ['radius', 'flat_ends'],
        derivedParams: [{
            name: 'width', description: 'Width of the arms, as a fraction of the radius', default: 0.05, min: 0, max: 1,
            toArgs: (v) => ({ width: [v] }),
            fromArgs: (args) => listAt(args, 'width', 0),
        }],
        tags: ['symbol'],
    },
];

// Shapes the user saved to the library act as presets of their generator: same lookup, browse entry, restricted form and Generalize path.
let userPresets: ShapePreset[] = [];
export function setUserShapePresets(list: ShapePreset[]): void { userPresets = list; }
/** The built-in presets followed by the user's own. */
export function allShapePresets(): ShapePreset[] { return [...SHAPE_PRESETS, ...userPresets]; }

export function getShapePreset(id: string): ShapePreset | undefined {
    return SHAPE_PRESETS.find((p) => p.id === id) ?? userPresets.find((p) => p.id === id);
}

// ---------------------------------------------------------------------------------------------------------------
// Generalization graph
// ---------------------------------------------------------------------------------------------------------------
type Args = Record<string, unknown>;

/** Args every generator shares (the transform group from `apply_geom_transforms` plus the anchor): carried over
 *  untouched when a shape generalizes to a DIFFERENT generator. */
const SHARED_ARG_KEYS = ['rotation', 'scale_x', 'scale_y', 'skew_x', 'skew_y', 'buffer', 'rotation_origin', 'scale_origin', 'skew_origin',
    'transform_steps', 'anchor_mode', 'anchor_x', 'anchor_y', 'seed'];
const carry = (a: Args): Args => Object.fromEntries(SHARED_ARG_KEYS.filter(k => k in a).map(k => [k, a[k]]));
const pick = (a: Args, ...keys: string[]): Args => Object.fromEntries(keys.filter(k => k in a).map(k => [k, a[k]]));

export interface PresetGeneralization {
    /** The more general preset this one is a special case of. */
    to: string;
    /** Rewrites this preset's args into args of the target (and its generator) that reproduce the same shape exactly.
     *  Omitted when the current args already are valid, unchanged, for the target. */
    convert?: (args: Args) => Args;
}

const circleTo = (patch: Args) => (a: Args): Args => ({ ...carry(a), ...pick(a, 'radius', 'n_segments'), ...patch });
const rhombusAngle = (a: Args) => listAt(a, 'angles', 0) ?? 90;

/** Direct generalizations only (the closure is computed). Every edge was checked against the real generators: the
 *  converted recipe reproduces the source shape (IoU >= 0.9999 after centring and equalizing the area). */
const GENERALIZES_TO: Record<string, PresetGeneralization[]> = {
    // Striped shapes: the trapezoid is an even polygon (4 sides, opposite pairs), which is a polygon with any side pairs.
    'striped-trapezoid': [{ to: 'striped-even-polygon' }],
    // Regular polygons and quadrilaterals (all N-Sided Polygon)
    'triangle-eq': [{ to: 'regular-polygon' }],
    'square': [
        { to: 'regular-polygon' },
        { to: 'rectangle', convert: (a) => ({ ...a, ...rectangleArgs(1) }) },
        { to: 'rhombus', convert: (a) => ({ ...a, ...rhombusArgs(90) }) },
    ],
    'rectangle': [{ to: 'parallelogram', convert: (a) => ({ ...a, ...parallelogramArgs(90, ratioFromSides(a) ?? 1) }) }],
    'rhombus': [
        { to: 'parallelogram', convert: (a) => ({ ...a, ...parallelogramArgs(rhombusAngle(a), 1) }) },
        {
            to: 'kite',
            convert: (a) => {
                // The rhombus is a kite whose widest points sit halfway; its height follows from the angle.
                const h = 1 / Math.tan(rad(rhombusAngle(a) / 2));
                return { ...a, ...kiteArgs(h, 0.5, 1000 / Math.hypot(1, h)) };
            },
        },
    ],
    // Circle Sectors
    'semicircle': [{ to: 'ring-segment', convert: a => ({ ...a, rings: [0] }) }, { to: 'circle-sector' }],
    'ring-segment': [{ to: 'ring-segments' }, { to: 'rings-segment' }],
    'ring-segments': [{ to: 'rings-segments' }],
    'rings-segment': [{ to: 'rings-segments' }],
    'quarter-circle': [{ to: 'circle-sector' }],
    'circle': [
        // A ring with no hole and a segment with no cut are the whole circle.
        // A circle is a ring segment with no hole and no cut.
        { to: 'ring-segment', convert: a => ({ ...a, rings: [0], cuts: [1.0, 0], cut_angles: [0.0] }) },
        { to: 'circle-sector' },
        { to: 'stadium', convert: circleTo({ mode: 'hull', n: 2, distance: 0, radius_ratio: 1 }) },
        { to: 'egg', convert: circleTo({ skew: 0 }) },
        { to: 'limacon', convert: circleTo({ loop: 0 }) },
        { to: 'superellipse', convert: circleTo({ exponent: 2 }) },
        { to: 'superformula', convert: circleTo({ m: 0 }) },
    ],
    // Circle Cluster
    'vesica-piscis': [{ to: 'circle-intersection' }],
    'reuleaux-triangle': [{ to: 'circle-intersection' }],
    // The tied radius becomes an explicit ratio (r1 = r0 - shift, so 1 - distance).
    'crescent': [{ to: 'circle-difference', convert: a => ({ ...a, mode: 'difference', n: 2, radius_ratio: 1 - (typeof a.distance === 'number' ? a.distance : 0.5) }) }],
    // Curves
    'cardioid': [{ to: 'epicycloid' }, { to: 'limacon', convert: (a) => ({ ...carry(a), ...pick(a, 'radius', 'n_segments'), loop: 1 }) }],
    'superellipse': [{
        to: 'superformula',
        // |x|^e + |y|^e = 1 in polar form is the superformula with m = 4 and n1 = n2 = n3 = e.
        convert: (a) => { const e = num(a.exponent, 4); return { ...carry(a), ...pick(a, 'radius', 'n_segments'), m: 4, n1: e, n2: e, n3: e }; },
    }],
};

export interface GeneralizationOption {
    /** The target preset; absent for the final step to the source's raw generator. */
    presetId?: string;
    generatorName: string;
    label: string;
    /** Rewrites the source args into args of `generatorName` that reproduce the same shape. */
    convert: (args: Args) => Args;
}

/** Every shape the given preset can be generalized to, most specific first: a shape that generalizes to another
 *  always stands above it. The source's raw generator (all parameters) closes the list. */
export function generalizationOptions(presetId: string): GeneralizationOption[] {
    const source = getShapePreset(presetId);
    if (!source) return [];
    // Reachable targets with the converter composed along the first path found (all paths give the same shape).
    const reach = new Map<string, (a: Args) => Args>();
    const visit = (id: string, conv: (a: Args) => Args) => {
        for (const g of GENERALIZES_TO[id] ?? []) {
            if (reach.has(g.to)) continue;
            const composed = (a: Args) => (g.convert ? g.convert(conv(a)) : conv(a));
            reach.set(g.to, composed);
            visit(g.to, composed);
        }
    };
    visit(presetId, (a) => a);
    // Topological order over the reachable subgraph (Kahn): sources of an edge come before its targets.
    const ids = [...reach.keys()];
    const indegree = new Map(ids.map(i => [i, 0]));
    for (const i of ids) for (const g of GENERALIZES_TO[i] ?? []) if (indegree.has(g.to)) indegree.set(g.to, indegree.get(g.to)! + 1);
    const queue = ids.filter(i => indegree.get(i) === 0);
    const order: string[] = [];
    while (queue.length) {
        const i = queue.shift()!;
        order.push(i);
        for (const g of GENERALIZES_TO[i] ?? []) {
            if (!indegree.has(g.to)) continue;
            indegree.set(g.to, indegree.get(g.to)! - 1);
            if (indegree.get(g.to) === 0) queue.push(g.to);
        }
    }
    const options: GeneralizationOption[] = order.map(id => {
        const p = getShapePreset(id)!;
        return { presetId: id, generatorName: p.baseGeneratorName, label: p.label, convert: reach.get(id)! };
    });
    // Unless the raw generator offers nothing more: the preset locks nothing (every fixed value is also exposed), or
    // a more general preset of the same generator is already in the list and locks nothing either.
    const locksNothing = (p: ShapePreset) => !p.restrictsUi && Object.keys(p.fixedParams).every(k => p.exposedParams.includes(k));
    const rawAddsNothing = locksNothing(source)
        || options.some(o => o.presetId && o.generatorName === source.baseGeneratorName && locksNothing(getShapePreset(o.presetId)!));
    if (!rawAddsNothing)
        options.push({ generatorName: source.baseGeneratorName, label: source.baseGeneratorName, convert: (a) => a });
    return options;
}

/** Other names a shape goes by, matched by the Browse Shapes search but never shown. */
export const PRESET_ALIASES: Record<string, string[]> = {
    'circle': ['round', 'disc', 'disk', 'ellipse', 'oval'],
    'triangle-eq': ['triangle', 'equilateral', 'trigon', 'delta', 'pyramid'],
    'triangle-right': ['right triangle', 'right-angled triangle', 'set square', 'wedge', 'ramp'],
    'regular-polygon': ['ngon', 'n-gon', 'pentagon', 'hexagon', 'heptagon', 'octagon', 'nonagon', 'decagon'],
    'square': ['quad', 'box', 'tile', 'block'],
    'rectangle': ['oblong', 'brick', 'card', 'banner', 'frame'],
    'parallelogram': ['slanted rectangle', 'rhomboid', 'skewed rectangle'],
    'trapezoid': ['trapezium', 'lamp shade', 'bucket'],
    'striped-trapezoid': ['stripes', 'bars', 'grille', 'barcode', 'trapezium'],
    'striped-even-polygon': ['stripes', 'bars', 'opposite sides'],
    'kite': ['dart', 'deltoid', 'diamond', 'arrowhead'],
    'rhombus': ['diamond', 'lozenge', 'rhomb'],
    'semicircle': ['half circle', 'half disc', 'half moon', 'dome', 'protractor'],
    'quarter-circle': ['quadrant', 'quarter disc', 'pie slice', 'fan'],
    'circle-sector': ['pie', 'pizza slice', 'wedge', 'pacman', 'cake slice', 'fan'],
    'ring-segment': ['ring', 'donut', 'doughnut', 'annulus', 'washer', 'halo', 'chord', 'cap', 'slice', 'dome', 'circle segment', 'arc band'],
    'ring-segments': ['ring', 'donut', 'annulus', 'chords', 'caps', 'slices', 'stripes', 'banded ring', 'circle segments'],
    'rings-segment': ['rings', 'concentric circles', 'bullseye', 'target', 'tree rings', 'bands', 'chord', 'cap', 'slice'],
    'rings-segments': ['rings', 'concentric circles', 'bullseye', 'target', 'bands', 'chords', 'stripes', 'annular segments', 'segment and ring'],
    'vesica-piscis': ['lens', 'almond', 'mandorla', 'eye', 'fish', 'leaf', 'lemon'],
    'reuleaux-triangle': ['curved triangle', 'guitar pick', 'plectrum', 'constant width'],
    'circle-intersection': ['lens', 'overlap', 'venn', 'circle overlap'],
    'foil': ['trefoil', 'quatrefoil', 'cinquefoil', 'clover', 'gothic', 'four leaf', 'flower'],
    'stadium': ['capsule', 'pill', 'discorectangle', 'obround', 'racetrack', 'slot'],
    'crescent': ['moon', 'lune', 'new moon', 'sickle', 'banana', 'half moon'],
    'circle-difference': ['bite', 'cutout', 'cookie bite', 'subtract', 'notched circle'],
    'heart': ['love', 'valentine', 'affection'],
    'teardrop': ['drop', 'water drop', 'raindrop', 'droplet', 'tear', 'pear'],
    'egg': ['oval', 'ovoid', 'ellipse'],
    'superellipse': ['squircle', 'lame curve', 'rounded square', 'app icon', 'gielis'],
    'lemniscate': ['infinity', 'figure eight', 'figure 8', 'bernoulli', 'bowtie', 'loop'],
    'cardioid': ['heart', 'snail', 'apple', 'limacon'],
    'limacon': ['snail', 'dimple', 'loop', 'pascal', 'cardioid'],
    'hypocycloid': ['astroid', 'deltoid', 'star curve', 'ninja star', 'spirograph', 'concave star'],
    'epicycloid': ['nephroid', 'spirograph', 'rolling circle', 'gear curve'],
    'rose': ['rhodonea', 'flower', 'petals', 'daisy', 'rose curve'],
    'superformula': ['gielis', 'blob', 'organic', 'star', 'flower', 'shell'],
    'spiral': ['swirl', 'coil', 'snail', 'whirl', 'helix', 'archimedes'],
    'plus': ['cross', 'addition', 'medical cross', 'red cross', 'swiss cross'],
};

/** Browse Shapes tags and hidden search aliases of the raw generators (by their registered name). */
export const GENERATOR_BROWSE_INFO: Record<string, { tags: string[]; aliases: string[] }> = {
    'Arrow': { tags: ['symbol'], aliases: ['pointer', 'direction', 'cursor', 'right arrow'] },
    'Chevron': { tags: ['symbol'], aliases: ['v shape', 'angle bracket', 'caret', 'greater than', 'rank', 'stripe'] },
    'Circle Cluster': { tags: ['circular'], aliases: ['circles', 'venn', 'lens', 'intersection', 'union', 'crescent', 'stadium', 'foil'] },
    'Voronoi Pattern': { tags: ['pattern', 'organic', 'image'], aliases: ['voronoi', 'cells', 'cellular', 'mosaic', 'stained glass', 'irregular tiling'] },
    'Vein Network': { tags: ['pattern', 'organic', 'image'], aliases: ['veins', 'leaf', 'cracks', 'rivers', 'network', 'branches', 'noise', 'contour', 'lines'] },
    'Circle Rays': { tags: ['circular'], aliases: ['sun', 'rays', 'spokes', 'burst', 'cross', 'plus', 'asterisk'] },
    'Circle Sectors': { tags: ['circular'], aliases: ['pie', 'circle', 'ring', 'segments', 'slices', 'wheel', 'donut'] },
    'Heart': { tags: ['curve', 'symbol'], aliases: ['love', 'valentine', 'affection'] },
    'Teardrop': { tags: ['curve'], aliases: ['drop', 'water drop', 'raindrop', 'droplet', 'tear', 'pear'] },
    'Egg': { tags: ['curve'], aliases: ['oval', 'ovoid', 'ellipse'] },
    'Superellipse': { tags: ['curve'], aliases: ['squircle', 'lame curve', 'rounded square', 'app icon'] },
    'Lemniscate': { tags: ['curve'], aliases: ['infinity', 'figure eight', 'figure 8', 'bernoulli', 'bowtie'] },
    'Limacon': { tags: ['curve'], aliases: ['cardioid', 'snail', 'apple', 'dimple', 'loop'] },
    'Hypocycloid': { tags: ['curve'], aliases: ['astroid', 'deltoid', 'star curve', 'ninja star', 'spirograph'] },
    'Epicycloid': { tags: ['curve'], aliases: ['cardioid', 'nephroid', 'spirograph', 'rolling circle'] },
    'Rose': { tags: ['curve'], aliases: ['rhodonea', 'flower', 'petals', 'daisy', 'rose curve'] },
    'Superformula': { tags: ['curve'], aliases: ['gielis', 'blob', 'organic', 'star', 'flower', 'shell'] },
    'Spiral': { tags: ['curve'], aliases: ['swirl', 'coil', 'snail', 'whirl', 'helix', 'archimedes'] },
    'Gear': { tags: ['symbol', 'circular'], aliases: ['cog', 'cogwheel', 'sprocket', 'teeth', 'machine'] },
    'N-Sided Polygon': { tags: ['polygon'], aliases: ['ngon', 'n-gon', 'triangle', 'square', 'rectangle', 'quadrilateral', 'pentagon', 'hexagon', 'custom polygon'] },
    'Star': { tags: ['polygon', 'symbol'], aliases: ['pointed star', 'spiky', 'sparkle', 'asterisk', 'pentagram', 'burst'] },
    'Striped Polygon': { tags: ['symbol'], aliases: ['stripes', 'bars', 'striped', 'side pairs'] },
    'Tunnel': { tags: ['symbol'], aliases: ['arch', 'doorway', 'gate', 'archway', 'window', 'portal'] },
};
