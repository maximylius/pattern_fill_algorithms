import { shapeTypeIcon } from '../VectorShape/shapeTypeIcon';
import { Tip, TipText } from '../../ui/Tooltip';
import React, { useState, useRef, useEffect, useContext } from 'react';
import { cachedFetch } from '../../../apiCache';
import { extractApiErrorMessage } from '../../../utils/apiError';
import { Form } from 'react-bootstrap';
import { GlassButton } from '../GlassForm/GlassButton';
import { GiRollingDices } from 'react-icons/gi';
import { TbRotateClockwise2, TbChecks, TbTarget } from 'react-icons/tb';
import { MdOutlineOpenWith } from 'react-icons/md';
import { type ParamMode, isRandomizerValue, stripConfigIds } from '../../../parameterHelpers';
import { type RandomizersData, RandomizerPicker } from '../SmartShape/SmartShapeForm';
import { ReactivePicker } from '../ParamValueEditors/ReactivePicker';
import { defaultReactiveValue, REACTIVE_REL_LABELS, ReactiveLayersContext, type LayerOption } from '../../../reactiveHelpers';
import ParamEditorModal from '../ParamValueEditors/ParamEditorModal';
import { useDebouncedFetch } from '../ParamValueEditors/useDebouncedFetch';
import { isCalculationValue, defaultCalculationValue } from '../../../calcHelpers';
import { chainNodeToShapeModule } from '../../../shapeModule';
import type { ChainNodeData, ShapeModuleData, ShapeRings } from '../../../types';
import type { ReactiveValue } from '../../../reactiveHelpers';
import { ConfigStoreContext } from '../../../configStoreHelpers';
import { useEditorStore } from '../../../stores/editorStore';
import { findLatticeCellAtPoint } from '../LatticePattern/latticeCellIndex';
import { TooltipLabel } from '../SmartShape/ParameterRenderer';
import { useHeightLayerRegistry } from '../../../stores/heightLayerRegistry';
import type { ChainNode, RandomizerValue } from './chainTypes';
export type { OpDef, OpParam } from './chainTypes';
export { EDIT_OPS_SIMPLE, OPERATIONS } from './chainOperations';
export type { SimpleOpDef, SimpleOpParam } from './chainOperations';
import { buildPreview, chainIsValid, collectChainShapeIds, newChainNode, newChainNodeOp } from './chainNodeHelpers';
import { ChainNodeEditor, type SharedEditorProps } from './ChainNodeEditor';

// ---------------------------------------------------------------------------
// ChainModulesPanel
// ---------------------------------------------------------------------------

export type ChainModulesPanelProps = {
  shapeEntries: { id: string; label: string; shapeClass?: string; icon?: React.ReactNode }[];
  /** Full shape data keyed by ID: {geom: rings} for simple, {origin} for smart/module */
  shapesFullData: Record<string, { id: string; label: string; shapeClass: string; geom?: number[][][]; origin?: import('../../../types').ShapeOriginData; center?: [number, number] }>;
  onInsert: (polygons: number[][][][], label: string, dumb?: boolean, module?: ShapeModuleData, chainNode?: ChainNodeData) => void;
  selectedShapeIds: string[];
  /** Default cell source shape ID for bind_to_cell (e.g. last inserted lattice center ID) */
  defaultBindCellId?: string | null;
  onStartPicking: (onPicked: (id: string | null) => void) => void;
  onHoverShape: (id: string | null) => void;
  /** Pre-filled chain from the currently selected shape module — shows the Update section */
  selectedModuleOrigin?: ChainNodeData;
  /** Called when the user clicks Update in the edit section */
  onUpdateModule?: (polygons: number[][][][], label: string, dumb?: boolean, module?: ShapeModuleData, chainNode?: ChainNodeData) => void;
  /** Called with live-preview polygons whenever the chain changes (debounced 500ms) */
  onPreviewUpdate?: (polygons: number[][][][]) => void;
  /**
   * Re-roll all smart-shape inputs used by this module in one batch request.
   * The caller fetches /api/reroll, updates the affected shapes in-place (same IDs,
   * updated geometry + realizations), then shapesFullData changes and the module
   * preview auto-regenerates.
   */
  onRerollShapes?: (shapes: { id: string; shapeName: string; args: Record<string, unknown>; scale?: [number, number] }[]) => Promise<void>;
  imageLayers?: LayerOption[];
  shapeLayers?: LayerOption[];
  /** Row/col/sub metadata for a shape id, only set for lattice shapes (from
   *  latticeCellPositionsByShapeIdRef) -- a length > 1 marks a real multi-cell lattice (as
   *  opposed to a single already-split cell or lattice "center" element, which also carry this
   *  metadata but with exactly one entry). Powers the "Bind to Cell" lattice + row/col picker. */
  getLatticeCellPositions?: (id: string) => [number, number, number][] | undefined;
  /** Splits the given (row, col) cell out of a lattice shape into its own real shape id, reusing
   *  an already-split cell for the same (lattice, row, col) rather than creating a new one each
   *  time. Used to resolve the lattice + row/col picker to an actual `bind_to_cell` input only
   *  when the chain is actually inserted/updated (not on every dropdown change). */
  materializeLatticeCell?: (latticeId: string, row: number, col: number) => string | null;
  /** Reverse lookup: given a single-cell shape id (e.g. one just produced by a canvas click via
   *  onStartPicking's "Pick cell from canvas"), returns which lattice + (row, col) it came from,
   *  so a canvas-click override can sync the row/col dropdowns instead of only setting a shape id
   *  the user can no longer see the row/col of. */
  getLatticeCellForShapeId?: (cellShapeId: string) => { latticeId: string; row: number; col: number } | undefined;
  /** Shows the given polygons as a hover-highlight overlay on the canvas (the same
   *  single-reusable-overlay mechanism as onPreviewUpdate/ghostPolygons) -- used to highlight the
   *  hovered row/column/cell while browsing the lattice + row/col picker. Pass null/[] to clear. */
  onHoverCells?: (polygons: number[][][][] | null) => void;
};

const SHAPE_MODULES_KEY = 'shape-modules-saved';
const CHAIN_LAST_KEY = 'shape-module-chain-last';
type SavedModule = { id: string; name: string; chain: ChainNode };

function loadSavedModules(): SavedModule[] {
  try { return JSON.parse(localStorage.getItem(SHAPE_MODULES_KEY) || '[]'); } catch { return []; }
}
function loadLastChain(): ChainNode | null {
  try { return JSON.parse(localStorage.getItem(CHAIN_LAST_KEY) ?? 'null'); } catch { return null; }
}

export default function ChainModulesPanel({ shapeEntries, shapesFullData, onInsert, selectedShapeIds, defaultBindCellId, onStartPicking, onHoverShape, selectedModuleOrigin, onUpdateModule, onPreviewUpdate, onRerollShapes, imageLayers = [], shapeLayers = [], getLatticeCellPositions, materializeLatticeCell, getLatticeCellForShapeId, onHoverCells }: ChainModulesPanelProps) {
  const [collapsed, setCollapsed] = useState(false);
  const [chain, setChain] = useState<ChainNode>(() => {
    const saved = loadLastChain();
    if (saved) return { ...saved, shapes: selectedShapeIds };
    return { ...newChainNode(), shapes: selectedShapeIds };
  });
  const [savedModules, setSavedModules] = useState<SavedModule[]>(loadSavedModules);
  const [randomizersData, setRandomizersData] = useState<RandomizersData>({});
  const [executing, setExecuting] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [editChain, setEditChain] = useState<ChainNode | null>(() =>
    selectedModuleOrigin ? (selectedModuleOrigin as ChainNode) : null
  );
  const [editChainExpanded, setEditChainExpanded] = useState(false);
  const [editExecuting, setEditExecuting] = useState(false);
  const [editError, setEditError] = useState<string | null>(null);
  const [rerolling, setRerolling] = useState(false);

  // Label map: id → label for use in buildPreview and expression display
  const labelMap = React.useMemo(
    () => Object.fromEntries(shapeEntries.map(e => [e.id, e.label])),
    [shapeEntries]
  );

  // "Warp by Height Map" op's `height_map_layer_id` param resolves against this at build time --
  // same `{id: specs}` wire shape `/api/pattern-projection/warp`'s own `layers` field already
  // uses, just keyed by layer id here (api.py's `set_current_height_layer_registry_from_request`
  // resolves masks + builds the real HeightLayer stack per id, once per chain-execution request).
  // Sent on every chain-execute request below regardless of whether the chain actually uses the
  // op, same "send the full current state" convention `shapes: shapesFullData` already follows.
  const heightMapLayersForRequest = useHeightLayerRegistry(s => s.layers);
  const heightMapLayersPayload = React.useMemo(
    () => Object.fromEntries(heightMapLayersForRequest.map(l => [l.id, l.specs])),
    [heightMapLayersForRequest]
  );

  // Sync editChain when selectedModuleOrigin changes (different shape module selected)
  useEffect(() => {
    setEditChain(selectedModuleOrigin ? (selectedModuleOrigin as ChainNode) : null);
  }, [selectedModuleOrigin]);

  // Persist chain (ops only — shapes come from current selection)
  useEffect(() => {
    localStorage.setItem(CHAIN_LAST_KEY, JSON.stringify(chain));
  }, [chain]);

  useEffect(() => {
    cachedFetch<RandomizersData>('/api/load-interface/randomizers').then(setRandomizersData).catch(console.error);
  }, []);

  // Subscribe to linked config updates — propagate to any op.params with matching __config_id__
  const configStore = useContext(ConfigStoreContext);
  useEffect(() => {
    return configStore.subscribeToUpdate((id, newValue) => {
      const updateLinkedParams = (node: ChainNode): ChainNode => ({
        ...node,
        ops: node.ops.map(op => {
          const updatedParams = { ...op.params };
          let changed = false;
          for (const key of Object.keys(updatedParams)) {
            const v = updatedParams[key];
            if (v && typeof v === 'object' && !Array.isArray(v) &&
                (v as Record<string, unknown>).__config_id__ === id) {
              updatedParams[key] = { ...(newValue as RandomizerValue | ReactiveValue), __config_id__: id };
              changed = true;
            }
          }
          const updatedOp = changed ? { ...op, params: updatedParams } : op;
          return { ...updatedOp, secondaryInput: updateLinkedParams(op.secondaryInput) };
        }),
      });
      setChain(prev => updateLinkedParams(prev));
      setEditChain(prev => prev ? updateLinkedParams(prev) : prev);
    });
  }, [configStore.subscribeToUpdate]);

  const debouncedFetch = useDebouncedFetch<number[][][][]>();
  const onPreviewUpdateRef = useRef(onPreviewUpdate);
  useEffect(() => { onPreviewUpdateRef.current = onPreviewUpdate; }, [onPreviewUpdate]);
  // Clear the ghost preview on unmount — otherwise a stale preview from the last fetched chain
  // stays visible on the canvas after this panel closes.
  useEffect(() => () => { onPreviewUpdateRef.current?.([]); }, []);
  useEffect(() => {
    if (!onPreviewUpdate) return;
    if (!chainIsValid(chain)) { debouncedFetch.reset(); return; } // don't fetch with missing shape inputs
    debouncedFetch.trigger(
      () => {
        // ROADMAP #41: channels included in the dedup key too, not just the request body --
        // otherwise a channel's value changing (e.g. a re-roll) without chain/shapesFullData
        // also changing would be invisible to this cache and incorrectly reuse a stale result.
        const bodyObj = { chain, shapes: shapesFullData, channels: useEditorStore.getState().channels, height_map_layers: heightMapLayersPayload };
        let key: string;
        try { key = JSON.stringify(stripConfigIds(bodyObj)); } catch { key = ''; }
        return {
          key,
          fetch: (signal: AbortSignal) => fetch('/api/chain/execute', {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            signal,
            body: key || JSON.stringify(stripConfigIds(bodyObj)),
          }).then(async res => {
            if (!res.ok) return null;
            const data = await res.json();
            return data.polygons?.length > 0 ? data.polygons as number[][][][] : null;
          }).catch(() => null),
        };
      },
      {
        delayMs: 500,
        onResult: (result) => { if (result) onPreviewUpdate(result); },
      },
    );
  // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [chain, shapesFullData]);

  // The pickers show each shape's type icon in front of its name.
  const entriesWithIcons = React.useMemo(
    () => shapeEntries.map(e => ({ ...e, icon: shapeTypeIcon({ shapeClass: e.shapeClass ?? shapesFullData[e.id]?.shapeClass ?? '', origin: shapesFullData[e.id]?.origin }) })),
    [shapeEntries, shapesFullData]
  );
  const shared: SharedEditorProps = { shapeEntries: entriesWithIcons, randomizersData, selectedShapeIds, onStartPicking, onHoverShape };

  const bindSkeleton = () => {
    const op = newChainNodeOp();
    op.operation = 'generate_skeleton';
    op.params = { progress: 0.01, join_style: 'mitre', mitre_limit: 5.0, simplify_tolerance: 0.001 };
    setChain(prev => ({ ...prev, ops: [...prev.ops, op] }));
  };

  // bind_to_cell is applied automatically whenever bindCellSource is non-empty
  const [bindCellSource, setBindCellSource] = useState<string[]>(() => {
    if (defaultBindCellId) return [defaultBindCellId];
    return [];
  });
  const bindToCellEnabled = bindCellSource.length > 0;

  // ── Lattice + row/col cell picker ───────────────────────────────────────────────────────────
  // An alternative way to fill bindCellSource with a *specific cell* of a lattice, instead of
  // picking an already-split cell shape or clicking the canvas: pick the lattice itself from the
  // same dropdown above, then a row/col pair (auto-preselected by centroid, hover-highlighted,
  // click-on-canvas-overridable) appears below it. The actual `bind_to_cell` input is only
  // materialized into a real shape id at Insert time (see handleInsert), not on every dropdown
  // change, so browsing cells doesn't spam the canvas with split-out shapes.
  const bindLatticeId = bindCellSource.length === 1 ? bindCellSource[0] : '';
  const bindLatticePositions = bindLatticeId ? getLatticeCellPositions?.(bindLatticeId) : undefined;
  // A length > 1 marks a real multi-cell lattice -- a single already-split cell or a lattice
  // "center" element also carry this row/col/sub metadata, but with exactly one entry, and
  // should behave like any other plain shape pick (no row/col picker shown for those).
  const isLatticeCellMode = (bindLatticePositions?.length ?? 0) > 1;

  const [bindRow, setBindRow] = useState(0);
  const [bindCol, setBindCol] = useState(0);

  /** Rings (one per cell, order-aligned with bindLatticePositions) for the picked lattice, cast
   *  from shapesFullData's `geom` -- for a multi-cell lattice this is really an array of one
   *  {exterior, holes}-shaped polygon per cell (see P_Shapes.tsx's shapesDataForPattern), just
   *  loosely typed as `number[][][]` there since single-ring dumb shapes share the same field. */
  const bindLatticeRings = React.useMemo(() => {
    if (!isLatticeCellMode) return null;
    const geom = shapesFullData[bindLatticeId]?.geom;
    if (!geom) return null;
    const cells = geom as unknown as number[][][][];
    return cells.map(g => ({ exterior: g[0], holes: g.slice(1) })) as ShapeRings;
  }, [isLatticeCellMode, shapesFullData, bindLatticeId]);

  const bindLatticeDims = React.useMemo(() => {
    if (!bindLatticePositions || bindLatticePositions.length === 0) return null;
    let maxRow = 0, maxCol = 0;
    for (const [r, c] of bindLatticePositions) { if (r > maxRow) maxRow = r; if (c > maxCol) maxCol = c; }
    return { nrows: maxRow + 1, ncols: maxCol + 1 };
  }, [bindLatticePositions]);

  /** Centroid of the chain's primary input shapes -- used to auto-preselect the row/col cell the
   *  module actually falls in when a lattice is first picked. Only works for shapes with static
   *  geometry (dumb shapes); smart/module inputs are skipped (no static rings to average). */
  const primaryShapesCentroid = (): [number, number] | null => {
    let sx = 0, sy = 0, n = 0;
    for (const id of chain.shapes) {
      const geom = shapesFullData[id]?.geom;
      const exterior = geom?.[0] as unknown as number[][] | undefined;
      if (!exterior) continue;
      for (const [x, y] of exterior) { sx += x; sy += y; n++; }
    }
    return n > 0 ? [sx / n, sy / n] : null;
  };

  // Auto-preselect the cell the module centroid falls in, whenever a lattice is (re)picked --
  // "the centroid mode works great" is the existing per-request bind_to_cell behavior; this just
  // seeds the row/col dropdowns with the same guess instead of leaving them at (0, 0).
  useEffect(() => {
    if (!isLatticeCellMode || !bindLatticeRings || !bindLatticePositions) return;
    const centroid = primaryShapesCentroid();
    if (!centroid) return;
    const found = findLatticeCellAtPoint(bindLatticeRings, bindLatticePositions, centroid);
    if (found) { setBindRow(found[0]); setBindCol(found[1]); }
  // eslint-disable-next-line react-hooks/exhaustive-deps -- only re-run when the lattice selection itself changes, not on every chain edit
  }, [bindLatticeId, isLatticeCellMode]);

  /** Polygon(s) to show as the hover overlay for a row/col highlight request -- a single cell if
   *  both are given, else every cell in that whole row or that whole column. */
  const cellHighlightPolygons = (row: number | null, col: number | null): number[][][][] | null => {
    if (!bindLatticeRings || !bindLatticePositions) return null;
    const polys: number[][][][] = [];
    bindLatticePositions.forEach((pos, i) => {
      const rowMatch = row == null || pos[0] === row;
      const colMatch = col == null || pos[1] === col;
      if (rowMatch && colMatch) {
        const ring = bindLatticeRings[i];
        if (ring) polys.push([ring.exterior, ...ring.holes]);
      }
    });
    return polys.length ? polys : null;
  };
  const hoverCell = (row: number | null, col: number | null) => onHoverCells?.(cellHighlightPolygons(row, col));
  const clearCellHover = () => onHoverCells?.(null);

  /** "Hexagon Lattice El(row,col,el)"-style display string for the currently picked cell. */
  const latticeCellDisplayLabel = (): string => {
    const latticeLabel = labelMap[bindLatticeId] ?? bindLatticeId;
    const sub = bindLatticePositions?.find(p => p[0] === bindRow && p[1] === bindCol)?.[2] ?? 0;
    return `${latticeLabel} El(${bindRow},${bindCol},${sub})`;
  };

  const handleReroll = async () => {
    if (!onRerollShapes) return;
    // Collect all smart-shape IDs referenced anywhere in the chain tree
    const inputIds = collectChainShapeIds(chain);
    const toReroll = inputIds
      .map(id => {
        const entry = shapesFullData[id];
        if (!entry?.origin || entry.origin.type !== 'smart') return null;
        const { shapeName, args } = entry.origin as { shapeName: string; args: Record<string, unknown> };
        return { id, shapeName, args };
      })
      .filter((x): x is { id: string; shapeName: string; args: Record<string, unknown> } => x !== null);
    if (toReroll.length === 0) return;
    setRerolling(true);
    try {
      await onRerollShapes(toReroll);
    } finally {
      setRerolling(false);
    }
  };

  const handleSave = () => {
    const name = window.prompt('Module name:');
    if (!name) return;
    const entry: SavedModule = { id: Date.now().toString(), name, chain };
    const updated = [...savedModules, entry];
    localStorage.setItem(SHAPE_MODULES_KEY, JSON.stringify(updated));
    setSavedModules(updated);
  };

  const handleUpdate = async (dumb: boolean) => {
    if (!editChain) return;
    setEditExecuting(true);
    setEditError(null);
    try {
      const res = await fetch('/api/chain/execute', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(stripConfigIds({ chain: editChain, shapes: shapesFullData, channels: useEditorStore.getState().channels, height_map_layers: heightMapLayersPayload })),
      });
      if (!res.ok) {
        setEditError(await extractApiErrorMessage(res));
        return;
      }
      const data = await res.json();
      if (data.error) {
        setEditError(data.error);
      } else if (data.polygons?.length > 0) {
        const module = dumb ? undefined : chainNodeToShapeModule(editChain);
        const chainNode = dumb ? undefined : editChain as unknown as import('../../../types').ChainNodeData;
        onUpdateModule?.(data.polygons, 'Shape Module', dumb, module, chainNode);
      }
    } catch (e) {
      setEditError(String(e));
    } finally {
      setEditExecuting(false);
    }
  };

  const handleInsert = async (dumb: boolean) => {
    setExecuting(true);
    setError(null);
    try {
      // Build the chain metadata (with bind_to_cell if enabled). In lattice + row/col mode,
      // bindCellSource holds the *lattice's* id, not a cell -- materialize the actual (row, col)
      // cell into a real shape id only now, at Insert time, rather than on every dropdown change.
      let chainToSend = chain;
      if (bindToCellEnabled) {
        const cellId = isLatticeCellMode
          ? materializeLatticeCell?.(bindLatticeId, bindRow, bindCol)
          : bindCellSource[0];
        if (cellId) {
          const op = newChainNodeOp();
          op.operation = 'bind_to_cell';
          op.secondaryInput = { ...newChainNode(), shapes: [cellId] };
          chainToSend = { ...chain, ops: [...chain.ops, op] };
        }
      }

      // Reuse cached preview result if the base chain hasn't changed
      const currentChannels = useEditorStore.getState().channels;
      const cacheKey = JSON.stringify(stripConfigIds({ chain, shapes: shapesFullData, channels: currentChannels, height_map_layers: heightMapLayersPayload }));
      let polygons: number[][][][] | null = null;

      if (debouncedFetch.lastKeyRef.current === cacheKey && debouncedFetch.lastResultRef.current) {
        polygons = debouncedFetch.lastResultRef.current;
      } else {
        const res = await fetch('/api/chain/execute', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify(stripConfigIds({ chain: chainToSend, shapes: shapesFullData, channels: currentChannels, height_map_layers: heightMapLayersPayload })),
        });
        if (!res.ok) {
          setError(await extractApiErrorMessage(res));
          return;
        }
        const data = await res.json();
        if (data.error) {
          setError(data.error + (data.traceback ? '\n' + data.traceback : ''));
          return;
        }
        if (data.polygons?.length > 0) {
          polygons = data.polygons;
        }
      }

      if (polygons && polygons.length > 0) {
        const module = dumb ? undefined : chainNodeToShapeModule(chainToSend);
        const chainNode = dumb ? undefined : chainToSend as unknown as import('../../../types').ChainNodeData;
        onInsert(polygons, 'Shape Module', dumb, module, chainNode);
      } else {
        setError('No geometry produced. Check that input shapes are selected and the operation is valid.');
      }
    } catch (e) {
      setError(String(e));
    } finally {
      setExecuting(false);
    }
  };

  return (
    <ReactiveLayersContext.Provider value={{ imageLayers, shapeLayers }}>
    <div className="border-bottom" style={{ fontSize: '0.8rem' }}>
      {/* Header */}
      <div className="d-flex justify-content-between align-items-center mb-2">
        <div className="d-flex gap-1">
          <GlassButton variant="outline-secondary" size="sm"
            title={onRerollShapes ? 'Re-roll all randomizers in input shapes' : 'Re-roll (no handler provided)'}
            disabled={!onRerollShapes || rerolling || !chainIsValid(chain)}
            onClick={handleReroll}
            style={{ lineHeight: 1, padding: '1px 6px', color: (!onRerollShapes || !chainIsValid(chain)) ? '#ccc' : undefined }}>
            <GiRollingDices />
          </GlassButton>
        </div>
      </div>

      {!collapsed && (
        <>
          {/* Recursive chain editor starting at depth 0 */}
          <ChainNodeEditor
            node={chain}
            onUpdate={setChain}
            depth={0}
            shared={shared}
          />

          {/* Bind Skeleton shortcut — top-level only */}
          <div className="d-flex align-items-center gap-1 mb-2">
            <span style={{ color: 'rgba(0,0,0,0.33)', fontSize: '0.85rem' }}>→</span>
            <GlassButton variant="outline-secondary" size="sm" onClick={bindSkeleton}
              title="Add a Skeleton operation bound to the primary input shapes"
              style={{ fontSize: '0.72rem', padding: '1px 8px', lineHeight: 1.6 }}>
              + Bind Skeleton
            </GlassButton>
          </div>

          {/* Expression preview */}
          <div className="border rounded p-1 mb-2"
            style={{ fontSize: '0.7rem', color: 'rgba(0,0,0,0.67)', fontFamily: 'monospace', background: '#f8f9fa', wordBreak: 'break-all', lineHeight: 1.5 }}>
            {(() => {
              const base = buildPreview(chain, labelMap) || '—';
              if (!bindToCellEnabled) return base;
              const getL = (id: string) => labelMap[id] ?? id;
              const cell = isLatticeCellMode
                ? latticeCellDisplayLabel()
                : (bindCellSource.length === 1
                    ? getL(bindCellSource[0])
                    : `union(${bindCellSource.map(getL).join(', ')})`);
              return `bind_to_cell(${base}, cell=${cell})`;
            })()}
          </div>

          {/* Error display */}
          {error && (
            <div className="text-danger mb-1" style={{ fontSize: '0.7rem', wordBreak: 'break-all' }}>{error}</div>
          )}

          {/* Bind to Cell — applied automatically when a cell is entered */}
          <div className="d-flex align-items-start gap-1 mb-2 pt-1 border-top">
            <span style={{ color: 'rgba(0,0,0,0.33)', fontSize: '0.85rem', paddingTop: '4px' }}>→</span>
            <div className="d-flex flex-column gap-1 flex-grow-1">
              <span
                style={{
                  fontSize: '0.72rem', lineHeight: 1.6,
                  color: bindToCellEnabled ? '#0d6efd' : '#888',
                  fontWeight: bindToCellEnabled ? 600 : 400,
                  cursor: isLatticeCellMode ? 'default' : undefined,
                }}
                // Hovering the lattice-name text itself highlights whichever cell is currently
                // picked (the centroid guess, or whatever row/col was last chosen/clicked).
                onMouseEnter={() => { if (isLatticeCellMode) hoverCell(bindRow, bindCol); }}
                onMouseLeave={() => { if (isLatticeCellMode) clearCellHover(); }}>
                <TbTarget style={{ verticalAlign: 'middle', marginRight: '3px' }} />
                Bind to Cell{isLatticeCellMode ? `: ${latticeCellDisplayLabel()}` : ''}
              </span>
              <div className="d-flex align-items-center gap-1">
                <Form.Select
                  size="sm"
                  value={bindCellSource[0] ?? ''}
                  onChange={e => setBindCellSource(e.target.value ? [e.target.value] : [])}
                  style={{ fontSize: '0.75rem' }}>
                  <option value="">— none —</option>
                  {shapeEntries.map(e => (
                    <option key={e.id} value={e.id}>{e.label}</option>
                  ))}
                </Form.Select>
                <button title="Pick cell from canvas"
                  style={{
                    border: '1px solid #ccc', borderRadius: '3px', background: 'none',
                    padding: '2px 4px', lineHeight: 1, cursor: 'pointer', fontSize: '0.85rem',
                    display: 'flex', alignItems: 'center', flexShrink: 0, color: 'rgba(0,0,0,0.67)',
                  }}
                  onClick={() => onStartPicking(id => {
                    if (!id) return;
                    // Clicking a background lattice element resolves (via P_Shapes' pick handler)
                    // to a freshly-split single-cell shape. If we can trace that cell back to its
                    // parent lattice, switch to lattice + row/col mode and sync the dropdowns to
                    // it -- click-on-canvas then visibly overrides the centroid guess instead of
                    // only silently changing an id the user can't see the row/col of.
                    const info = getLatticeCellForShapeId?.(id);
                    if (info) {
                      setBindCellSource([info.latticeId]);
                      setBindRow(info.row);
                      setBindCol(info.col);
                    } else {
                      setBindCellSource([id]);
                    }
                  })}>
                  <TbTarget />
                </button>
              </div>
              {/* Row/Column pickers -- only shown once a real multi-cell lattice is selected
                  above. Auto-preselected to the centroid-matched cell; hovering either dropdown
                  (or its options) highlights the corresponding whole row/column, and clicking the
                  canvas (target button above) overrides the guess directly. */}
              {isLatticeCellMode && bindLatticeDims && (
                <div className="d-flex align-items-center gap-1 mt-1">
                  <Form.Select
                    size="sm"
                    value={bindRow}
                    onChange={e => setBindRow(Number(e.target.value))}
                    onMouseEnter={() => hoverCell(bindRow, null)}
                    onMouseLeave={clearCellHover}
                    style={{ fontSize: '0.75rem' }}
                    title="Row">
                    {Array.from({ length: bindLatticeDims.nrows }, (_, r) => (
                      <option key={r} value={r}>row {r}</option>
                    ))}
                  </Form.Select>
                  <Form.Select
                    size="sm"
                    value={bindCol}
                    onChange={e => setBindCol(Number(e.target.value))}
                    onMouseEnter={() => hoverCell(null, bindCol)}
                    onMouseLeave={clearCellHover}
                    style={{ fontSize: '0.75rem' }}
                    title="Column">
                    {Array.from({ length: bindLatticeDims.ncols }, (_, c) => (
                      <option key={c} value={c}>col {c}</option>
                    ))}
                  </Form.Select>
                </div>
              )}
            </div>
          </div>

          {/* Save + Insert */}
          {(() => {
            const isValid = chainIsValid(chain);
            return (
              <div className="d-flex gap-1">
                <GlassButton variant="outline-secondary" size="sm" style={{ flexShrink: 0 }} onClick={handleSave}
                  disabled={!isValid}
                  title="Save module to library">
                  Save
                </GlassButton>
                <GlassButton variant="primary" size="sm" className="flex-grow-1"
                  disabled={executing || !isValid}
                  title="Insert" hint="Create the module and insert its result as a smart shape." onClick={() => handleInsert(false)}>
                  {executing ? '…' : 'Insert'}
                </GlassButton>
                <GlassButton variant="outline-primary" size="sm" className="flex-grow-1"
                  disabled={executing || !isValid}
                  title="Insert as plain polygons" hint="Insert the result without the link to the module." onClick={() => handleInsert(true)}>
                  {executing ? '…' : 'Insert Dumb'}
                </GlassButton>
              </div>
            );
          })()}

          {/* Edit chain shape — collapsible, only when a chain-origin shape is selected */}
          {editChain && (
            <div className="border-top mt-2 pt-1">
              <div className="d-flex align-items-center gap-1" style={{ cursor: 'pointer' }}
                onClick={() => setEditChainExpanded(x => !x)}>
                <span style={{ fontSize: '0.72rem', color: 'rgba(0,0,0,0.6)', fontWeight: 600 }}>Edit Shape Module</span>
                <span style={{ fontSize: '0.7rem', color: 'rgba(0,0,0,0.33)', marginLeft: 'auto' }}>{editChainExpanded ? '−' : '+'}</span>
              </div>
              {editChainExpanded && (
                <div className="mt-1">
                  <ChainNodeEditor
                    node={editChain}
                    onUpdate={setEditChain}
                    depth={0}
                    shared={shared}
                  />
                  {editError && (
                    <div className="text-danger mb-1" style={{ fontSize: '0.7rem', wordBreak: 'break-all' }}>{editError}</div>
                  )}
                  <div className="d-flex gap-1 mt-1">
                    <GlassButton variant="primary" size="sm" className="flex-grow-1"
                      disabled={editExecuting}
                      onClick={() => handleUpdate(false)}>
                      {editExecuting ? '…' : 'Update'}
                    </GlassButton>
                    <GlassButton variant="outline-primary" size="sm" className="flex-grow-1"
                      disabled={editExecuting}
                      onClick={() => handleUpdate(true)}>
                      {editExecuting ? '…' : 'Update Dumb'}
                    </GlassButton>
                  </div>
                </div>
              )}
            </div>
          )}
        </>
      )}
    </div>
    </ReactiveLayersContext.Provider>
  );
}
