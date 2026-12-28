import type { JSX } from 'react';
import { Button, Form } from 'react-bootstrap';
import type { FontLayerMeta } from '../P_Shapes/LayerList/useUnifiedLayers';
import type { FontBaseMetrics, GlyphTransformParams, StyleFallbackConfig, FontStyleFallback } from '../../types';
import { EDIT_OPS_SIMPLE, type SimpleOpParam } from '../P_Shapes/ChainModule/ChainModulesPanel';

interface FontGlobalParamsPanelProps {
  fontLayer: FontLayerMeta;
  onUpdate: (patch: Partial<GlyphTransformParams>) => void;
  onUpdateMetrics: (patch: Partial<FontBaseMetrics>) => void;
  onUpdateStyleFallback: (patch: Partial<FontStyleFallback>) => void;
  onReroll: () => void;
}

// `EDIT_OPS_SIMPLE` (not `OPERATIONS`/`OpParam` directly) -- see that export's own doc comment in
// ChainModulesPanel.tsx: importing the full `OpParam`-typed `OPERATIONS` here pushes TypeScript's
// own union-complexity limit past its threshold ("Expression produces a union type that is too
// complex to represent") the moment it's referenced, and `warp_height_map` is already excluded
// from it (its `height_map_layer_id` param has no meaning for a glyph style-fallback transform).
const EDIT_OPS = EDIT_OPS_SIMPLE;

/** Font-wide settings: metric lines, the plain rotation default, and -- per the conversation on
 *  how real fonts handle bold/italic -- the italic/bold FALLBACK config used only when a glyph
 *  has no dedicated variant tagged for that style (GlyphVariant.style): either run one of the
 *  same shape operations already used elsewhere in this app (`ChainModulesPanel.OPERATIONS`,
 *  reused verbatim, not a second invented list) against a base variant, or just keep showing the
 *  plain default/regular rendering. `boldItalicBasis` picks which variant to start from when
 *  synthesizing the bold+italic combination specifically. */
export default function FontGlobalParamsPanel({ fontLayer, onUpdate, onUpdateMetrics, onUpdateStyleFallback, onReroll }: FontGlobalParamsPanelProps): JSX.Element {
  const p = fontLayer.globalParameters;
  const m = fontLayer.baseFont;
  const sf = fontLayer.styleFallback;

  const metricColors: Record<keyof FontBaseMetrics, string> = {
    ascender: '#e83e8c', capHeight: '#fd7e14', xHeight: '#28a745', descender: '#e83e8c',
    sourceFamilyName: '#666', sourceStyleName: '#666', unitsPerEm: '#666',
  };
  const metric = (key: keyof FontBaseMetrics, label: string) => (
    <div className="d-flex align-items-center gap-1 mb-1" key={key}>
      <span style={{ fontSize: '0.7rem', width: '4rem', flexShrink: 0, color: metricColors[key], fontWeight: 600 }}>{label}</span>
      <Form.Control type="number" size="sm" step={10} value={(m?.[key] as number) ?? 0}
        disabled={!m}
        onChange={e => onUpdateMetrics({ [key]: parseFloat(e.target.value) || 0 })}
        style={{ fontSize: '0.72rem', padding: '1px 6px' }} />
    </div>
  );

  const updateAxis = (axis: 'italic' | 'bold', patch: Partial<StyleFallbackConfig>) =>
    onUpdateStyleFallback({ [axis]: { ...sf[axis], ...patch } });

  // ROADMAP item 1: rotation/position had `*Randomization` bags in the type and a shared resolver
  // (`fontRandom.ts`'s `resolveRandomized`) that was written but never actually called anywhere --
  // now consumed by the style-resolution effect in P_Shapes.tsx, seeded per-glyph off the font's
  // own `randomSeed` so "Re-roll" changes it deterministically. This is the editor for it: a base
  // value + an optional min/max random range around it.
  const randomizableField = (label: string, key: 'rotation' | 'positionX' | 'positionY') => {
    const randKey = `${key}Randomization` as const;
    const rand = p[randKey] ?? { enabled: false, min: 0, max: 0, distribution: 'uniform' as const };
    return (
      <div className="mb-2" key={key}>
        <div className="d-flex align-items-center gap-1">
          <span className="text-muted" style={{ fontSize: '0.7rem', width: '4.5rem', flexShrink: 0 }}>{label}</span>
          <Form.Control type="number" size="sm" value={p[key]}
            onChange={e => onUpdate({ [key]: parseFloat(e.target.value) || 0 } as Partial<GlyphTransformParams>)}
            style={{ fontSize: '0.72rem', padding: '1px 6px', width: '4.5rem' }} />
          <Form.Check type="checkbox" label="random" checked={rand.enabled}
            onChange={e => onUpdate({ [randKey]: { ...rand, enabled: e.target.checked } } as Partial<GlyphTransformParams>)}
            style={{ fontSize: '0.62rem' }} />
        </div>
        {rand.enabled && (
          <div className="d-flex align-items-center gap-1 ms-2 mt-1">
            <span style={{ fontSize: '0.6rem', color: '#888' }}>min</span>
            <Form.Control type="number" size="sm" value={rand.min}
              onChange={e => onUpdate({ [randKey]: { ...rand, min: parseFloat(e.target.value) || 0 } } as Partial<GlyphTransformParams>)}
              style={{ fontSize: '0.65rem', padding: '1px 4px', width: '4rem' }} />
            <span style={{ fontSize: '0.6rem', color: '#888' }}>max</span>
            <Form.Control type="number" size="sm" value={rand.max}
              onChange={e => onUpdate({ [randKey]: { ...rand, max: parseFloat(e.target.value) || 0 } } as Partial<GlyphTransformParams>)}
              style={{ fontSize: '0.65rem', padding: '1px 4px', width: '4rem' }} />
          </div>
        )}
      </div>
    );
  };

  const paramRow = (axis: 'italic' | 'bold', param: SimpleOpParam) => {
    const config = sf[axis];
    const current = config.params?.[param.name] ?? param.default;
    const setParam = (value: unknown) => updateAxis(axis, { params: { ...config.params, [param.name]: value } });
    if (param.type === 'enum') {
      return (
        <Form.Select key={param.name} size="sm" value={String(current)} onChange={e => setParam(e.target.value)}
          style={{ fontSize: '0.68rem', padding: '1px 4px', width: '5.5rem' }}>
          {(param.options ?? []).map(o => <option key={o} value={o}>{param.label ?? param.name}: {o}</option>)}
        </Form.Select>
      );
    }
    if (param.type === 'bool') {
      return (
        <Form.Check key={param.name} type="checkbox" label={param.label ?? param.name} checked={!!current}
          onChange={e => setParam(e.target.checked)} style={{ fontSize: '0.68rem' }} />
      );
    }
    if (param.type === 'text') {
      // Not a real use case for the style-fallback picker (no OPERATIONS entry using 'text' is
      // wired into italic/bold fallback config) -- plain passthrough so the type union stays
      // exhaustive without silently misrendering a number input for it.
      return (
        <Form.Control key={param.name} type="text" size="sm" value={(current as string) ?? param.default}
          onChange={e => setParam(e.target.value)}
          style={{ fontSize: '0.68rem', padding: '1px 4px', width: param.width ?? '7rem' }} />
      );
    }
    return (
      <div key={param.name} className="d-flex align-items-center gap-1">
        <span style={{ fontSize: '0.62rem', color: '#888' }}>{param.label ?? param.name}</span>
        <Form.Control type="number" size="sm" step={param.step === 'any' ? 'any' : (param.step ?? 1)} value={current as number}
          onChange={e => setParam(parseFloat(e.target.value) || 0)}
          style={{ fontSize: '0.68rem', padding: '1px 4px', width: param.width ?? '4rem' }} />
      </div>
    );
  };

  const axisSection = (axis: 'italic' | 'bold', label: string) => {
    const config = sf[axis];
    const opDef = EDIT_OPS.find(o => o.value === config.operation);
    return (
      <div className="mb-2">
        <small className="text-muted fw-semibold d-block">{label} (no dedicated variant)</small>
        <div className="d-flex gap-1 mb-1">
          <Form.Select size="sm" value={config.mode}
            onChange={e => updateAxis(axis, { mode: e.target.value as StyleFallbackConfig['mode'] })}
            style={{ fontSize: '0.7rem', flex: 1 }}>
            <option value="transform">Apply transform</option>
            <option value="defaultFont">Fall back to default font</option>
          </Form.Select>
          {config.mode === 'transform' && (
            <Form.Select size="sm" value={config.operation ?? ''}
              onChange={e => updateAxis(axis, { operation: e.target.value, params: {} })}
              style={{ fontSize: '0.7rem', flex: 1 }}>
              {EDIT_OPS.map(op => <option key={op.value} value={op.value}>{op.label}</option>)}
            </Form.Select>
          )}
        </div>
        {config.mode === 'transform' && opDef?.params && (
          <div className="d-flex flex-wrap gap-1 ms-2">
            {opDef.params.map(param => paramRow(axis, param))}
          </div>
        )}
      </div>
    );
  };

  return (
    <div style={{ padding: '0.5rem', borderBottom: '1px solid #e9ecef' }}>
      <div className="d-flex justify-content-between align-items-center mb-2">
        <small className="text-muted fw-semibold">Global options</small>
        <Button size="sm" variant="outline-secondary" style={{ fontSize: '0.65rem', padding: '1px 6px' }}
          onClick={onReroll} title="Re-roll every glyph's grid-displayed variant from a new seed">
          Re-roll (seed {fontLayer.randomSeed})
        </Button>
      </div>
      <small className="text-muted d-block mb-1">Metric lines (drawn on every glyph cell)</small>
      {metric('ascender', 'Ascender')}
      {metric('capHeight', 'Cap height')}
      {metric('xHeight', 'x-height')}
      {metric('descender', 'Descender')}

      <small className="text-muted d-block mt-2 mb-1">Rotation / position defaults (with optional random range)</small>
      {randomizableField('Rotation', 'rotation')}
      {randomizableField('Position X', 'positionX')}
      {randomizableField('Position Y', 'positionY')}

      <small className="text-muted d-block mt-1 mb-1">
        Stroke (independent fill/stroke rendering, §15) -- 0 = solid fill only, as today.
      </small>
      <div className="d-flex align-items-center gap-1 mb-2">
        <span className="text-muted" style={{ fontSize: '0.7rem', width: '4.5rem', flexShrink: 0 }}>Width</span>
        <Form.Control type="number" size="sm" min={0} value={p.stroke.width}
          onChange={e => onUpdate({ stroke: { ...p.stroke, width: Math.max(0, parseFloat(e.target.value) || 0) } })}
          style={{ fontSize: '0.72rem', padding: '1px 6px', width: '4.5rem' }} />
      </div>
      <div className="text-muted mb-2" style={{ fontSize: '0.6rem' }}>
        `wiggle` not editable yet -- needs real geometry perturbation (a path-resampling pass), not
        just a style attribute like `width`.
      </div>

      {/* ROADMAP: "where do we best define underline/strikethrough for a font layer?" -- here,
          as a font-wide default (like stroke/rotation/position above), consumed only when this
          font layer's text is laid out via the Text tool (a run-level property, not a single grid
          cell's own preview -- see `layoutFontLayerText`'s comment). `wiggle`/`startShape`/
          `endShape` (a real brush-stroke-textured line instead of a flat bar, per the original
          ask) are NOT editable yet -- flagged below, a separate, larger piece reusing the Brush
          tool's own line-polygon machinery. */}
      {(['underline', 'strikethrough'] as const).map(key => {
        const cfg = p[key];
        const patch = (fields: Partial<GlyphTransformParams['underline']>) => onUpdate({ [key]: { ...cfg, ...fields } });
        return (
          <div key={key} className="mb-2">
            <Form.Check type="switch" id={`font-global-${key}-enabled`} checked={cfg.enabled}
              onChange={e => patch({ enabled: e.target.checked })}
              label={<span style={{ fontSize: '0.7rem', fontWeight: 600, textTransform: 'capitalize' }}>{key}</span>} />
            {cfg.enabled && (
              <div className="d-flex flex-wrap gap-2 mt-1" style={{ paddingLeft: '0.5rem' }}>
                {(['offsetY', 'thickness', 'startX', 'endX'] as const).map(field => (
                  <div key={field} className="d-flex align-items-center gap-1">
                    <span className="text-muted" style={{ fontSize: '0.62rem', width: '3.4rem', flexShrink: 0 }}>{field}</span>
                    <Form.Control type="number" size="sm" value={cfg[field]}
                      onChange={e => patch({ [field]: parseFloat(e.target.value) || 0 } as Partial<GlyphTransformParams['underline']>)}
                      style={{ fontSize: '0.68rem', padding: '1px 4px', width: '3.6rem' }} />
                  </div>
                ))}
              </div>
            )}
          </div>
        );
      })}

      <small className="text-muted d-block mb-1">
        Italic/Bold fallback -- used when the I/B buttons on a glyph's box are toggled on but that
        glyph has no dedicated italic/bold/bold-italic variant drawn.
      </small>
      {axisSection('italic', 'Italic')}
      {axisSection('bold', 'Bold')}
      <div className="d-flex align-items-center gap-1">
        <span className="text-muted" style={{ fontSize: '0.68rem' }}>Bold+Italic starts from</span>
        <Form.Select size="sm" value={sf.boldItalicBasis}
          onChange={e => onUpdateStyleFallback({ boldItalicBasis: e.target.value as FontStyleFallback['boldItalicBasis'] })}
          style={{ fontSize: '0.7rem', width: '7rem' }}>
          <option value="regular">Regular</option>
          <option value="bold">Bold</option>
          <option value="italic">Italic</option>
        </Form.Select>
      </div>
      <div className="text-muted mt-1" style={{ fontSize: '0.6rem' }}>
        Only affine operations (Move/Rotate/Scale/Skew) actually apply live right now -- Buffer and
        other topology-changing ops are stored but not yet executed (need a backend geometry call).
        Per-parameter randomization, stroke/underline settings, and per-glyph overrides of any of
        this aren't editable here yet.
      </div>
    </div>
  );
}
