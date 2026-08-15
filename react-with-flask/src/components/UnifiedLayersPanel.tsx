import { useState, useRef } from 'react';
import { Button, Form } from 'react-bootstrap';
import { FaEye, FaEyeSlash, FaTrash, FaCopy, FaArrowUp, FaArrowDown } from 'react-icons/fa';
import { TbPhoto, TbVectorTriangle } from 'react-icons/tb';
import type { UnifiedLayer, ImageLayerEntry, ShapesLayerMeta } from '../hooks/useUnifiedLayers';

function hexToRgbString(hex: string): string {
  const r = parseInt(hex.slice(1, 3), 16);
  const g = parseInt(hex.slice(3, 5), 16);
  const b = parseInt(hex.slice(5, 7), 16);
  return `${r} ${g} ${b}`;
}

function rgbStringToHex(rgb: string): string {
  const [r, g, b] = rgb.split(' ').map(Number);
  return `#${r.toString(16).padStart(2,'0')}${g.toString(16).padStart(2,'0')}${b.toString(16).padStart(2,'0')}`;
}

interface Props {
  layers: UnifiedLayer[];
  activeId: string;
  allHidden: boolean;
  onSetActive: (id: string) => void;
  onAddShapesLayer: () => void;
  onAddImageLayer: () => void;
  onRemoveLayer: (id: string) => void;
  onDuplicateLayer: (id: string) => void;
  onToggleAllVisibility: () => void;
  onUpdateLayerProps: (id: string, props: Partial<UnifiedLayer>) => void;
  onExportLayer: (layer: UnifiedLayer, format: 'png' | 'jpg') => void;
  /** Combines every visible image layer (order + opacity) into one exported image. */
  onExportCombinedLayers?: (format: 'png' | 'jpg') => void;
  onMoveLayer: (id: string, dir: 'up' | 'down') => void;
  /** Sets the viewbox so this image layer fills the canvas. */
  onFitToLayer?: (id: string) => void;
  /** Turns the JSON returned by /api/image/infer-stencil-layers into real shapes on the canvas,
   * positioned/scaled to match this image layer's current svgX/svgY/svgW/svgH placement. */
  onCreateShapesFromStencilLayers?: (layer: ImageLayerEntry, stencilData: StencilResult) => void;
  /** "Use this candidate" on a Detect Pattern result -- opens the existing lattice-insert flow
   * pre-filled from the candidate's detected geometry (see P_Shapes.tsx's
   * `handleUseDetectedCandidate`/`candidateToLatticeSelection` for exactly what's mapped). */
  onUseDetectedCandidate?: (candidate: DetectCandidate) => void;
}

export type DetectCandidate = {
  v1: [number, number]; v2: [number, number];
  length_v1: number; length_v2: number; angle: number;
  lattice_type: string; confidence_score: number;
};

type StencilResult = {
  metadata: { canvas_width: number; canvas_height: number; mode_applied: string; total_layers: number };
  layers: Array<{
    layer_id: number; stack_order: number; hex_color: string;
    polygons: Array<{ polygon_id: string; is_hole: boolean; parent_id: string | null; points: [number, number][] }>;
  }>;
};

export default function UnifiedLayersPanel({
  layers, activeId, allHidden,
  onSetActive, onAddShapesLayer, onAddImageLayer,
  onRemoveLayer, onDuplicateLayer, onToggleAllVisibility,
  onUpdateLayerProps, onExportLayer, onExportCombinedLayers, onMoveLayer, onFitToLayer,
  onCreateShapesFromStencilLayers, onUseDetectedCandidate,
}: Props) {
  const [editingId, setEditingId]     = useState<string | null>(null);
  const [editingName, setEditingName] = useState('');
  const [detectingId, setDetectingId] = useState<string | null>(null);
  const [detectError, setDetectError] = useState<string | null>(null);
  const [detectResults, setDetectResults] = useState<Record<string, DetectCandidate[]>>({});
  const [stencilingId, setStencilingId] = useState<string | null>(null);
  const [stencilError, setStencilError] = useState<string | null>(null);
  const [stencilInfo, setStencilInfo] = useState<Record<string, { total_layers: number; polygons: number }>>({});
  const [stencilNumColors, setStencilNumColors] = useState(4);
  const [stencilMinArea, setStencilMinArea] = useState(150);
  const [stencilMode, setStencilMode] = useState<'overlap' | 'jigsaw'>('overlap');

  const runInferStencilLayers = async (layer: ImageLayerEntry) => {
    if (!layer.dataUrl) return;
    setStencilingId(layer.id);
    setStencilError(null);
    try {
      const res = await fetch('/api/image/infer-stencil-layers', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          image: layer.dataUrl,
          num_colors: stencilNumColors,
          min_area_pixels: stencilMinArea,
          mode: stencilMode,
        }),
      });
      const data = await res.json();
      if (!res.ok || data.error) {
        setStencilError(data.error ?? `Request failed (${res.status})`);
      } else {
        const stencilData = data as StencilResult;
        const polyCount = stencilData.layers.reduce((n, l) => n + l.polygons.length, 0);
        setStencilInfo(prev => ({ ...prev, [layer.id]: { total_layers: stencilData.metadata.total_layers, polygons: polyCount } }));
        onCreateShapesFromStencilLayers?.(layer, stencilData);
      }
    } catch (e) {
      setStencilError(String(e));
    } finally {
      setStencilingId(null);
    }
  };

  const runDetectPattern = async (layer: ImageLayerEntry) => {
    if (!layer.dataUrl) return;
    setDetectingId(layer.id);
    setDetectError(null);
    try {
      const res = await fetch('/api/image/detect-pattern', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ image: layer.dataUrl }),
      });
      const data = await res.json();
      if (!res.ok || data.error) {
        setDetectError(data.error ?? `Request failed (${res.status})`);
      } else {
        setDetectResults(prev => ({ ...prev, [layer.id]: data.candidates ?? [] }));
      }
    } catch (e) {
      setDetectError(String(e));
    } finally {
      setDetectingId(null);
    }
  };
  const [addMenuOpen, setAddMenuOpen] = useState(false);
  const addBtnRef = useRef<HTMLDivElement>(null);
  const [exportMenuOpen, setExportMenuOpen] = useState(false);
  const exportBtnRef = useRef<HTMLDivElement>(null);
  // Remembers the last non-null color per layer so the swatch toggle can restore it
  const lastColorRef = useRef<Record<string, string>>({});

  // Displayed order: reversed (top layer = foreground = last in array)
  const displayed = [...layers].reverse();

  return (
    <div style={{ display: 'flex', flexDirection: 'column', height: '100%', minHeight: 0 }}>

      {/* ── Header ── */}
      <div className="d-flex justify-content-between align-items-center px-2 py-1 border-bottom bg-white"
        style={{ flexShrink: 0 }}>
        <span style={{ fontSize: '0.82rem', fontWeight: 600 }}>
          Layers{' '}
          <span className="badge bg-secondary" style={{ fontSize: '0.6rem' }}>{layers.length}</span>
        </span>
        <div className="d-flex align-items-center gap-1">
          {/* Add layer dropdown */}
          <div ref={addBtnRef} style={{ position: 'relative' }}>
            <Button size="sm" variant="outline-secondary"
              style={{ padding: '1px 6px', lineHeight: 1, fontSize: '0.72rem' }}
              onClick={() => setAddMenuOpen(v => !v)}>
              + Add ▾
            </Button>
            {addMenuOpen && (
              <div style={{
                position: 'absolute', right: 0, top: '100%', zIndex: 1050,
                background: 'white', border: '1px solid #ccc', borderRadius: '4px',
                boxShadow: '0 2px 8px rgba(0,0,0,0.15)', minWidth: '150px', padding: '4px 0',
              }}>
                <button
                  style={{ display: 'flex', alignItems: 'center', gap: '8px', width: '100%', padding: '5px 12px', border: 'none', background: 'none', cursor: 'pointer', fontSize: '0.8rem' }}
                  onClick={() => { onAddShapesLayer(); setAddMenuOpen(false); }}>
                  <TbVectorTriangle /> Shapes Layer
                </button>
                <button
                  style={{ display: 'flex', alignItems: 'center', gap: '8px', width: '100%', padding: '5px 12px', border: 'none', background: 'none', cursor: 'pointer', fontSize: '0.8rem' }}
                  onClick={() => { onAddImageLayer(); setAddMenuOpen(false); }}>
                  <TbPhoto /> Image Layer
                </button>
              </div>
            )}
          </div>

          {/* Hide/Show all toggle */}
          <Button size="sm" variant="outline-secondary"
            style={{ padding: '1px 6px', lineHeight: 1, fontSize: '0.72rem' }}
            onClick={onToggleAllVisibility}
            title={allHidden ? 'Show all layers' : 'Hide all layers'}>
            {allHidden
              ? <><FaEye size={10} /><span style={{ fontSize: '0.65rem', marginLeft: 2 }}>All</span></>
              : <><FaEyeSlash size={10} /><span style={{ fontSize: '0.65rem', marginLeft: 2 }}>All</span></>
            }
          </Button>

          {/* Export combined layers dropdown */}
          {onExportCombinedLayers && (
            <div ref={exportBtnRef} style={{ position: 'relative' }}>
              <Button size="sm" variant="outline-secondary"
                style={{ padding: '1px 6px', lineHeight: 1, fontSize: '0.72rem' }}
                title="Export every visible image layer combined into one image"
                onClick={() => setExportMenuOpen(v => !v)}>
                Export ▾
              </Button>
              {exportMenuOpen && (
                <div style={{
                  position: 'absolute', right: 0, top: '100%', zIndex: 1050,
                  background: 'white', border: '1px solid #ccc', borderRadius: '4px',
                  boxShadow: '0 2px 8px rgba(0,0,0,0.15)', minWidth: '130px', padding: '4px 0',
                }}>
                  <button
                    style={{ display: 'block', width: '100%', padding: '5px 12px', border: 'none', background: 'none', cursor: 'pointer', fontSize: '0.8rem', textAlign: 'left' }}
                    onClick={() => { onExportCombinedLayers('png'); setExportMenuOpen(false); }}>
                    Combined PNG
                  </button>
                  <button
                    style={{ display: 'block', width: '100%', padding: '5px 12px', border: 'none', background: 'none', cursor: 'pointer', fontSize: '0.8rem', textAlign: 'left' }}
                    onClick={() => { onExportCombinedLayers('jpg'); setExportMenuOpen(false); }}>
                    Combined JPG
                  </button>
                </div>
              )}
            </div>
          )}
        </div>
      </div>

      {/* ── Layer list ── */}
      {/* minHeight: 0 is required here, not just flex: 1 -- flex items default to min-height:
          auto (grow to fit content) even with flex: 1, so without this the list pushes past its
          allotted space instead of actually scrolling, hiding whatever's below the visible part. */}
      <div style={{ overflowY: 'auto', flex: 1, minHeight: 0 }}>
        {displayed.map((layer, displayIdx) => {
          const isActive = activeId === layer.id;
          const isImg = layer.kind === 'image';
          // Index in the original (non-reversed) array
          const origIdx = layers.length - 1 - displayIdx;
          const canMoveUp   = origIdx < layers.length - 1;  // up in z-order = higher index = up in display
          const canMoveDown = origIdx > 0;

          return (
            <div key={layer.id}
              className={isActive ? 'bg-primary bg-opacity-10' : 'bg-white'}
              style={{ borderBottom: '1px solid #e9ecef', cursor: 'pointer' }}
              onClick={() => onSetActive(layer.id)}>

              {/* ── Row ── */}
              <div className="d-flex align-items-center gap-1 px-1 py-1" style={{ minWidth: 0 }}>

                {/* Kind icon */}
                <span style={{ fontSize: '0.85rem', color: isImg ? '#0d6efd' : '#198754', flexShrink: 0 }}>
                  {isImg ? <TbPhoto /> : <TbVectorTriangle />}
                </span>

                {/* Visibility */}
                <Button size="sm" variant="link" style={{ padding: 0, color: '#777', lineHeight: 1, flexShrink: 0 }}
                  onClick={e => { e.stopPropagation(); onUpdateLayerProps(layer.id, { visible: !layer.visible }); }}>
                  {layer.visible ? <FaEye size={11} /> : <FaEyeSlash size={11} />}
                </Button>

                {/* Name */}
                {editingId === layer.id ? (
                  <Form.Control size="sm" autoFocus
                    value={editingName}
                    onChange={e => setEditingName(e.target.value)}
                    onBlur={() => {
                      const name = editingName.trim() || layer.name;
                      if (name !== layer.name) onUpdateLayerProps(layer.id, { name });
                      setEditingId(null);
                    }}
                    onKeyDown={e => { if (e.key === 'Enter' || e.key === 'Escape') (e.target as HTMLInputElement).blur(); }}
                    onClick={e => e.stopPropagation()}
                    style={{ fontSize: '0.75rem', padding: '0 4px', height: '1.4rem', flex: 1, minWidth: 0 }} />
                ) : (
                  <span
                    style={{ flex: 1, fontSize: '0.78rem', fontWeight: isActive ? 600 : 400, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap', minWidth: 0 }}
                    title="Double-click to rename"
                    onDoubleClick={e => { e.stopPropagation(); setEditingId(layer.id); setEditingName(layer.name); }}>
                    {layer.name}
                  </span>
                )}

                {/* Image pixel size */}
                {isImg && (layer as ImageLayerEntry).pixels && (
                  <span style={{ fontSize: '0.58rem', color: '#bbb', flexShrink: 0, whiteSpace: 'nowrap' }}>
                    {(layer as ImageLayerEntry).pixels!.width}×{(layer as ImageLayerEntry).pixels!.height}
                  </span>
                )}

                {/* Shapes layer color swatch — click to toggle color on/off */}
                {!isImg && (() => {
                  const layerColor = (layer as ShapesLayerMeta).color;
                  const lastColor = lastColorRef.current[layer.id];
                  const displayColor = layerColor ?? lastColor ?? '136 136 136';
                  const isOn = !!layerColor;
                  return (
                    <span
                      title={isOn ? `Click to disable color (${layerColor})` : 'Click to enable color'}
                      onClick={e => {
                        e.stopPropagation();
                        if (isOn) {
                          lastColorRef.current[layer.id] = layerColor!;
                          onUpdateLayerProps(layer.id, { color: null });
                        } else {
                          onUpdateLayerProps(layer.id, { color: lastColor ?? '136 136 136' });
                        }
                      }}
                      style={{
                        width: 12, height: 12, borderRadius: '50%', flexShrink: 0,
                        background: isOn ? `rgb(${displayColor.replace(/ /g, ',')})` : 'transparent',
                        border: `1.5px solid rgb(${displayColor.replace(/ /g, ',')})`,
                        display: 'inline-block',
                        cursor: 'pointer',
                      }}
                    />
                  );
                })()}

                {/* Move up/down */}
                <Button size="sm" variant="link"
                  style={{ padding: 0, color: canMoveUp ? '#555' : '#ccc', lineHeight: 1, flexShrink: 0 }}
                  title="Move up (towards foreground)"
                  disabled={!canMoveUp}
                  onClick={e => { e.stopPropagation(); onMoveLayer(layer.id, 'up'); }}>
                  <FaArrowUp size={9} />
                </Button>
                <Button size="sm" variant="link"
                  style={{ padding: 0, color: canMoveDown ? '#555' : '#ccc', lineHeight: 1, flexShrink: 0 }}
                  title="Move down (towards background)"
                  disabled={!canMoveDown}
                  onClick={e => { e.stopPropagation(); onMoveLayer(layer.id, 'down'); }}>
                  <FaArrowDown size={9} />
                </Button>

                {/* Duplicate */}
                <Button size="sm" variant="link" style={{ padding: 0, color: '#888', lineHeight: 1, flexShrink: 0 }}
                  title="Duplicate" onClick={e => { e.stopPropagation(); onDuplicateLayer(layer.id); }}>
                  <FaCopy size={10} />
                </Button>

                {/* Remove */}
                <Button size="sm" variant="link" style={{ padding: 0, color: '#dc3545', lineHeight: 1, flexShrink: 0 }}
                  title="Remove" onClick={e => { e.stopPropagation(); onRemoveLayer(layer.id); }}>
                  <FaTrash size={10} />
                </Button>

                {/* Collapse toggle */}
                <Button size="sm" variant="link" style={{ padding: 0, color: '#555', lineHeight: 1, flexShrink: 0 }}
                  onClick={e => { e.stopPropagation(); onUpdateLayerProps(layer.id, { collapsed: !layer.collapsed }); }}>
                  {layer.collapsed ? '▸' : '▾'}
                </Button>
              </div>

              {/* ── Expanded controls ── */}
              {isActive && !layer.collapsed && (
                <div className="px-2 pb-2" onClick={e => e.stopPropagation()}>
                  {isImg && (
                    <>
                      <div className="d-flex align-items-center gap-1 mb-1">
                        <span style={{ fontSize: '0.68rem', color: '#666', width: '3.5rem', flexShrink: 0 }}>Opacity</span>
                        <Form.Range min={0} max={1} step={0.01}
                          value={(layer as ImageLayerEntry).opacity}
                          onChange={e => onUpdateLayerProps(layer.id, { opacity: parseFloat(e.target.value) })}
                          style={{ flex: 1 }} />
                        <span style={{ fontSize: '0.68rem', width: '2.5rem', textAlign: 'right' }}>
                          {Math.round((layer as ImageLayerEntry).opacity * 100)}%
                        </span>
                      </div>
                      <div className="d-flex align-items-center gap-1 mb-1">
                        <span style={{ fontSize: '0.68rem', color: '#666', width: '3.5rem', flexShrink: 0 }}>Rotation</span>
                        <Form.Range min={-180} max={180} step={1}
                          value={(layer as ImageLayerEntry).rotation ?? 0}
                          onChange={e => onUpdateLayerProps(layer.id, { rotation: parseFloat(e.target.value) })}
                          style={{ flex: 1 }} />
                        <span style={{ fontSize: '0.68rem', width: '2.5rem', textAlign: 'right' }}>
                          {Math.round((layer as ImageLayerEntry).rotation ?? 0)}°
                        </span>
                      </div>
                      <div className="d-flex align-items-center gap-1 mb-1">
                        <span style={{ fontSize: '0.68rem', color: '#666', width: '3.5rem', flexShrink: 0 }}>SVG W</span>
                        <Form.Control size="sm" type="number"
                          value={Math.round((layer as ImageLayerEntry).svgW)} step={100}
                          onChange={e => {
                            const w = Number(e.target.value) || (layer as ImageLayerEntry).svgW;
                            const ratio = (layer as ImageLayerEntry).svgH / (layer as ImageLayerEntry).svgW;
                            onUpdateLayerProps(layer.id, { svgW: w, svgH: w * ratio });
                          }}
                          style={{ fontSize: '0.68rem' }} />
                      </div>
                      {onFitToLayer && (
                        <Button size="sm" variant="outline-secondary" style={{ fontSize: '0.68rem', width: '100%' }}
                          onClick={() => onFitToLayer(layer.id)}>Fit to Size</Button>
                      )}
                      {(layer as ImageLayerEntry).pixels && (
                        <div className="d-flex gap-1 mt-1">
                          <Button size="sm" variant="outline-secondary" style={{ fontSize: '0.68rem', flex: 1 }}
                            onClick={() => onExportLayer(layer, 'png')}>PNG</Button>
                          <Button size="sm" variant="outline-secondary" style={{ fontSize: '0.68rem', flex: 1 }}
                            onClick={() => onExportLayer(layer, 'jpg')}>JPG</Button>
                        </div>
                      )}
                      {(layer as ImageLayerEntry).dataUrl && (
                        <>
                          <Button size="sm" variant="outline-secondary" style={{ fontSize: '0.68rem', width: '100%', marginTop: '4px' }}
                            disabled={detectingId === layer.id}
                            onClick={() => runDetectPattern(layer as ImageLayerEntry)}>
                            {detectingId === layer.id ? 'Detecting…' : 'Detect Pattern'}
                          </Button>
                          {detectError && detectingId === null && (
                            <div style={{ fontSize: '0.65rem', color: '#dc3545', marginTop: '2px' }}>{detectError}</div>
                          )}
                          {detectResults[layer.id] && (
                            <div style={{ marginTop: '4px', border: '1px solid #e5e5e5', borderRadius: '4px', padding: '4px', maxHeight: '160px', overflowY: 'auto' }}>
                              {detectResults[layer.id].length === 0 && (
                                <div style={{ fontSize: '0.65rem', color: '#888' }}>No repeating lattice detected.</div>
                              )}
                              {detectResults[layer.id].map((c, i) => (
                                <div key={i} style={{ fontSize: '0.65rem', padding: '2px 0', borderBottom: i < detectResults[layer.id].length - 1 ? '1px solid #f0f0f0' : undefined, display: 'flex', alignItems: 'center', gap: '4px', justifyContent: 'space-between' }}>
                                  <span>
                                    <strong>{c.lattice_type}</strong> — {c.length_v1.toFixed(0)}×{c.length_v2.toFixed(0)}px, {c.angle.toFixed(0)}°
                                    <span style={{ color: '#999' }}> (score {c.confidence_score.toExponential(1)})</span>
                                  </span>
                                  {onUseDetectedCandidate && (
                                    <Button size="sm" variant="outline-primary" style={{ fontSize: '0.6rem', padding: '1px 5px', flexShrink: 0 }}
                                      onClick={() => onUseDetectedCandidate(c)}>
                                      Use
                                    </Button>
                                  )}
                                </div>
                              ))}
                            </div>
                          )}
                          <div style={{ marginTop: '6px', paddingTop: '6px', borderTop: '1px solid #e5e5e5' }}>
                            <div className="d-flex align-items-center gap-1 mb-1">
                              <span style={{ fontSize: '0.65rem', color: '#666', width: '3.8rem', flexShrink: 0 }}>Colors</span>
                              <Form.Control size="sm" type="number" min={2} max={12}
                                value={stencilNumColors}
                                onChange={e => setStencilNumColors(Math.max(2, Math.min(12, Number(e.target.value) || 4)))}
                                style={{ fontSize: '0.65rem' }} />
                              <span style={{ fontSize: '0.65rem', color: '#666', width: '3.2rem', flexShrink: 0, marginLeft: '4px' }}>Min area</span>
                              <Form.Control size="sm" type="number" min={0} step={10}
                                value={stencilMinArea}
                                onChange={e => setStencilMinArea(Math.max(0, Number(e.target.value) || 0))}
                                style={{ fontSize: '0.65rem' }} />
                            </div>
                            <div className="d-flex align-items-center gap-1 mb-1">
                              <span style={{ fontSize: '0.65rem', color: '#666', width: '3.8rem', flexShrink: 0 }}>Mode</span>
                              <Form.Select size="sm" value={stencilMode}
                                onChange={e => setStencilMode(e.target.value as 'overlap' | 'jigsaw')}
                                style={{ fontSize: '0.65rem' }}>
                                <option value="overlap">Overlap</option>
                                <option value="jigsaw">Jigsaw</option>
                              </Form.Select>
                            </div>
                            <Button size="sm" variant="outline-secondary" style={{ fontSize: '0.68rem', width: '100%' }}
                              disabled={stencilingId === layer.id}
                              onClick={() => runInferStencilLayers(layer as ImageLayerEntry)}>
                              {stencilingId === layer.id ? 'Extracting…' : 'Extract Stencil Layers'}
                            </Button>
                            {stencilError && stencilingId === null && (
                              <div style={{ fontSize: '0.65rem', color: '#dc3545', marginTop: '2px' }}>{stencilError}</div>
                            )}
                            {stencilInfo[layer.id] && (
                              <div style={{ fontSize: '0.65rem', color: '#666', marginTop: '2px' }}>
                                Created {stencilInfo[layer.id].total_layers} layer(s), {stencilInfo[layer.id].polygons} shape(s).
                              </div>
                            )}
                          </div>
                        </>
                      )}
                    </>
                  )}
                  {!isImg && (
                    <>
                    <div className="d-flex align-items-center gap-1 mt-1">
                      <span style={{ fontSize: '0.68rem', color: '#666', width: '3.5rem', flexShrink: 0 }}>Color</span>
                      <input
                        type="color"
                        value={(layer as ShapesLayerMeta).color
                          ? rgbStringToHex((layer as ShapesLayerMeta).color!)
                          : rgbStringToHex(lastColorRef.current[layer.id] ?? '136 136 136')}
                        onChange={e => {
                          const c = hexToRgbString(e.target.value);
                          lastColorRef.current[layer.id] = c;
                          onUpdateLayerProps(layer.id, { color: c });
                        }}
                        style={{ width: 28, height: 22, padding: 1, border: '1px solid #ccc', borderRadius: 3, cursor: 'pointer', background: 'none' }}
                      />
                    </div>
                    <div className="d-flex align-items-center gap-1 mb-1">
                      <span style={{ fontSize: '0.68rem', color: '#666', width: '3.5rem', flexShrink: 0 }}>Opacity</span>
                      <Form.Range min={0} max={1} step={0.01}
                        value={(layer as ShapesLayerMeta).opacity ?? 1}
                        onChange={e => onUpdateLayerProps(layer.id, { opacity: parseFloat(e.target.value) })}
                        style={{ flex: 1 }} />
                      <span style={{ fontSize: '0.68rem', width: '2.5rem', textAlign: 'right' }}>
                        {Math.round(((layer as ShapesLayerMeta).opacity ?? 1) * 100)}%
                      </span>
                    </div>
                    </>
                  )}
                </div>
              )}
            </div>
          );
        })}
      </div>
    </div>
  );
}
