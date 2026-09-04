// ---------------------------------------------------------------------------
// Reactive-value types, constants, and the ReactiveLayersContext — split out
// of ReactivePicker.tsx (not exported from there) so that file only exports
// the component, keeping Fast Refresh working for it.
// ---------------------------------------------------------------------------
import { createContext } from 'react';

export type ReactiveValue = {
    __reactive__: true;
    rel: string;
    easing_kwargs?: Record<string, unknown>;
    [key: string]: unknown;
};

export function isReactiveValue(v: unknown): v is ReactiveValue {
    return !!v && typeof v === 'object' && !Array.isArray(v) &&
        (v as Record<string, unknown>).__reactive__ === true;
}

// ---------------------------------------------------------------------------
// Easing config
// ---------------------------------------------------------------------------

export const EASING_FUNCTIONS = [
    'linear', 'ease_in_quad', 'ease_out_quad', 'ease_in_out_sine',
    'exponential', 'step', 'power', 'bias', 'elastic', 'bell',
];

export const EASING_LABELS: Record<string, string> = {
    linear: 'Linear',
    ease_in_quad: 'Ease In (Quad)',
    ease_out_quad: 'Ease Out (Quad)',
    ease_in_out_sine: 'Ease In/Out (Sine)',
    exponential: 'Exponential',
    step: 'Step',
    power: 'Power',
    bias: 'Bias',
    elastic: 'Elastic',
    bell: 'Bell',
};

// Per-function description, shown as each <option>'s title and as a tooltip on the currently
// selected one -- separate from the general "how this pipeline works" tooltip above the select,
// which explains the 3-step pipeline as a whole, not what each individual curve shape does.
export const EASING_DESCRIPTIONS: Record<string, string> = {
    linear: 'Straight line — output scales directly with progress, no curve.',
    ease_in_quad: 'Starts slow, accelerates (parabola) — output stays low for most of the range then rises sharply near the end.',
    ease_out_quad: 'Starts fast, decelerates — output rises sharply at first then flattens out near the end.',
    ease_in_out_sine: 'Smooth start and smooth end (S-curve) — eases in, moves fastest through the middle, eases out.',
    exponential: 'Extreme rise near the end — near-zero for most of the range, then shoots up (good for zoom/growth effects).',
    step: 'Turns the smooth 0-1 input into fixed discrete steps (a staircase) — set how many steps.',
    power: 'Adjustable curvature via an exponent — exponent < 1 is a quick start, > 1 a slow start, = 1 is linear.',
    bias: "Shifts the curve's center of gravity (skewness) — low bias rises very early, high bias rises very late.",
    elastic: 'Rubber-band overshoot effect near the end — set how strong the overshoot/settle is via intensity.',
    bell: 'Bell curve (Gaussian) — highest in the middle (50% progress), lowest at both ends. Set the width via spread.',
};

type EasingExtraParam = { name: string; type: 'int' | 'float'; default: number };

export const EASING_EXTRA_PARAMS: Record<string, EasingExtraParam[]> = {
    step:    [{ name: 'steps',     type: 'int',   default: 5   }],
    power:   [{ name: 'exponent',  type: 'float', default: 2.0 }],
    bias:    [{ name: 'bias',      type: 'float', default: 0.5 }],
    elastic: [{ name: 'intensity', type: 'float', default: 0.3 }],
    bell:    [{ name: 'spread',    type: 'float', default: 0.2 }],
};

// ---------------------------------------------------------------------------
// Operation types
// ---------------------------------------------------------------------------

export const REACTIVE_REL_LABELS: Record<string, string> = {
    pixel: 'Pixel Image',
    index: 'Lattice Index',
    coords: 'Coordinates',
    shape: 'Shape Layer',
    self: 'Shape Itself'
};

export const SUBTYPE_LABELS = {
    pixel: {
        // Wire values ('unit'/'rgb') kept as-is (persisted projects reference them literally) --
        // only the UI labels changed to reflect what these subtypes actually compute, see
        // PIXEL_SUBTYPE_INFO below and `_resolve_pixel_input` (pattern_module.py).
        unit: 'Brightness',
        rgb: 'Color Distance',
    },
    index: {
        row_col_index: 'Row & Column Index',
        row_index: 'Row Index',
        col_index: 'Column Index',
        cell_index: 'Cell Index',
    },
    coords: {
        xy: 'X-Y Coordinates',
        x:  'X Coordinates',
        y:  'Y Coordinates',
    },
    shape: {
        intersection: 'Intersection',
        difference: 'Difference'
    },
    self: {
        default: 'Default' // Vermeide leere Objekte, falls möglich
    }
} as const;

// Hilfstyp, um die Subtypen einer bestimmten Kategorie zu bekommen
export type SubtypeCategory = keyof typeof SUBTYPE_LABELS;

export type ReactiveOp = keyof typeof REACTIVE_REL_LABELS;

export type LayerOption = { id: string; name: string };

export const ReactiveLayersContext = createContext<{ imageLayers: LayerOption[]; shapeLayers: LayerOption[] }>({
    imageLayers: [],
    shapeLayers: [],
});

/** "Pixel Image" relation's two subtypes both resolve to a single scalar in a KNOWN, fixed range
 *  (`models/pattern_module.py::_resolve_pixel_input`) -- shown as a tooltip next to the subtype
 *  picker, and used to pre-fill the easing section's lowerbound/upperbound whenever the subtype
 *  changes (same "reseed dependent fields on a type-changing selector" convention `EasingSection`'s
 *  own `setEasing` already uses for its extra params).
 *
 *  "Brightness" (wire subtype `'unit'`) and "Color Distance" (wire subtype `'rgb'`) are genuinely
 *  different measurements, not two views of the same number: Brightness is ITU BT.601 perceptual
 *  luminance (no color input at all -- purely how light/dark the sampled area is); Color Distance
 *  is a real LAB-space distance between the sampled area's actual color and a target `color`
 *  (default white), normalized against the fixed black<->white LAB distance so the same real color
 *  difference always maps to the same number regardless of what else is in the picture -- 0 = the
 *  sampled color exactly matches the target, 1 = the largest distance this scale recognizes.
 *  (Earlier design had "RGB Values" bypass the image entirely whenever a debug `color` was set,
 *  returning that color directly -- removed once the original intent turned out to always have
 *  been a real distance metric, not a bypass.) */
export const PIXEL_SUBTYPE_INFO: Record<string, { range: [number, number]; description: string; usesColor: boolean }> = {
    unit: {
        range: [0, 1],
        usesColor: false,
        description: 'Perceptual grayscale brightness of the sampled area (ITU BT.601 luminance: '
            + '0.299·R + 0.587·G + 0.114·B, averaged over every covered pixel) -- weighted toward '
            + 'green to match how the eye perceives brightness. Does not use a target color. '
            + '0 = black, 1 = white.',
    },
    rgb: {
        range: [0, 1],
        usesColor: true,
        description: 'How different the sampled area\'s actual color is from the target Color '
            + 'below (LAB-space distance, normalized against the black-white distance so the '
            + 'scale never depends on what else is in the picture). 0 = matches the target color '
            + 'exactly, 1 = as different as this scale gets. Use the Distance Exponent to reshape '
            + 'the curve if it saturates near 1 too quickly: greater than 1 dampens it (needs a '
            + 'bigger real difference before the number climbs), less than 1 sharpens it '
            + '(reaches near 1 sooner).',
    },
};

export function defaultReactiveValue(op: ReactiveOp): ReactiveValue {
    const base = {
        __reactive__: true as const,
        rel: op,
        progress: 1.0,
        start_val: 0.0,
        factor: 1.0,
        geo_ref: 'cell',
        layer_id: null as string | null,
        color: null as [number, number, number] | null,
        anchor: [0,0],
        default: 0.5,
        res_order: 1.0,
        easing_fun: 'linear',
        easing_kwargs: {lowerbound: 0, upperbound: 1}
    };
    switch (op) {
        case 'pixel':
            return { ...base, subtype: 'unit', };
        case 'index':
            return { ...base, subtype: 'row_index', };
        case 'coords':
            return { ...base, subtype: 'xy', };
        case 'shape':
        case 'self':
            return { ...base, subtype: 'intersection', };
        default:
            return { ...base, subtype: 'unit', };
    }
}
