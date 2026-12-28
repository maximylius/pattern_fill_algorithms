import type { LinePenOptions } from '../utils/line-polygon';
import { DEFAULT_PEN_OPTIONS } from '../utils/line-polygon';

// ---------------------------------------------------------------------------
// Brush presets: 4 factory configs. Switching presets keeps each one's tweaks (see
// `selectBrushPreset`); only Restore resets the selected preset to these values.
// ---------------------------------------------------------------------------
export const BRUSH_PRESET_NAMES = ['Default', 'Fountain Pen', 'Marker', 'Calligraphy', 'Pencil'] as const;

export const BRUSH_PRESET_HINTS: Record<typeof BRUSH_PRESET_NAMES[number], string> = {
    'Default': 'The plain brush.',
    'Fountain Pen': 'Classic tapered ink line with a moderate pressure response.',
    'Marker': 'Bold, constant width, crisp edges.',
    'Calligraphy': 'Flat angled nib with a strong pressure swing.',
    'Pencil': 'Thin and sketchy, with a light pressure response.',
};

export const BRUSH_PRESET_FACTORY_DEFAULTS: LinePenOptions[] = [
    // Default -- the brush's plain starting configuration.
    { ...DEFAULT_PEN_OPTIONS },
    // Fountain Pen -- classic tapered ink line, moderate pressure response, smoothed.
    {
        ...DEFAULT_PEN_OPTIONS, penScaleX: 60, penScaleYPercent: 100, tipShape: 'circle', tipAngle: 0,
        pressureDynamics: 0.8, referenceSpeed: 1, taperStart: 0.3, taperEnd: 0.3,
        jitterFilterMs: 40, smoothSimplifyTolerance: 0, smoothBufferDistance: 8,
    },
    // Marker -- bold, constant width, crisp edges, no dynamics/taper at all.
    {
        ...DEFAULT_PEN_OPTIONS, penScaleX: 100, penScaleYPercent: 100, tipShape: 'square', tipAngle: 0,
        pressureDynamics: 0, referenceSpeed: 1, taperStart: 0, taperEnd: 0,
        jitterFilterMs: 10, smoothSimplifyTolerance: 0, smoothBufferDistance: 0,
    },
    // Calligraphy -- flat angled nib (square tip, rotated + squashed), dramatic pressure swing.
    {
        ...DEFAULT_PEN_OPTIONS, penScaleX: 80, penScaleYPercent: 30, tipShape: 'square', tipAngle: 45,
        pressureDynamics: 1.2, referenceSpeed: 1, taperStart: 0.4, taperEnd: 0.4,
        jitterFilterMs: 50, smoothSimplifyTolerance: 0, smoothBufferDistance: 6,
    },
    // Pencil -- thin, light pressure response, jitter left in (unfiltered) for a sketchy texture,
    // no smoothing pass so small natural wobbles stay visible.
    {
        ...DEFAULT_PEN_OPTIONS, penScaleX: 40, penScaleYPercent: 100, tipShape: 'circle', tipAngle: 0,
        pressureDynamics: 0.3, referenceSpeed: 1, taperStart: 0.1, taperEnd: 0.1,
        jitterFilterMs: 0, smoothSimplifyTolerance: 0, smoothBufferDistance: 0,
    },
];

export const BRUSH_PRESETS_STORAGE_KEY = 'brushPresets';

export function loadBrushPresets(): LinePenOptions[] {
    try {
        const raw = localStorage.getItem(BRUSH_PRESETS_STORAGE_KEY);
        if (!raw) return BRUSH_PRESET_FACTORY_DEFAULTS.map(p => ({ ...p }));
        const parsed = JSON.parse(raw);
        if (!Array.isArray(parsed) || parsed.length !== BRUSH_PRESET_FACTORY_DEFAULTS.length) {
            return BRUSH_PRESET_FACTORY_DEFAULTS.map(p => ({ ...p }));
        }
        // Merge onto the factory defaults so a preset saved before some later LinePenOptions field
        // was added still gets a sane value for it, rather than `undefined`.
        return parsed.map((saved, i) => ({ ...BRUSH_PRESET_FACTORY_DEFAULTS[i], ...saved }));
    } catch {
        return BRUSH_PRESET_FACTORY_DEFAULTS.map(p => ({ ...p }));
    }
}

export function saveBrushPresets(presets: LinePenOptions[]): void {
    try {
        localStorage.setItem(BRUSH_PRESETS_STORAGE_KEY, JSON.stringify(presets));
    } catch { /* best-effort -- a full/blocked localStorage just means presets aren't remembered */ }
}
