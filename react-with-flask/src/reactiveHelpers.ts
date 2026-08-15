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
        unit: 'Unit Values',
        rgb: 'RGB Values',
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
