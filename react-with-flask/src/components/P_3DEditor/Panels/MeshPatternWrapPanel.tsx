import { useEffect, useRef, useState } from 'react';
import { Form } from 'react-bootstrap';
import { Button } from '../../ui/Button';
import { useScene3DStore } from '../store/scene3DStore';
import { useEditorStore } from '../../../stores/editorStore';
import { useLayerNamesRegistry } from '../../../stores/layerNamesRegistry';
import { computeLayerBounds, shapesDictToWirePayload } from '../import2DLayer';
import { subdivideRing, computeGridCellAreaRatios, areaRatioColor, mlsAffineDeform } from '../meshSampling';
import type { Point } from '../../../types';

const PREVIEW_SIZE = 220;
const GRID_RESOLUTION = 24;
const MLS_CANVAS_SIZE = 220;
const MLS_GRID_SIZE = 5;
const MLS_NODE_HIT_RADIUS = 10; // canvas pixels
const MLS_NODE_RADIUS = 5;

/** Real area of the mesh's own UV footprint (sum of triangle areas in UV space) -- NOT the same as
 *  its bounding box area whenever that footprint doesn't fill its own bbox (a circular cap's UV
 *  shape is a classic case: its bbox is a square it only fills to ~78.5%). Used to size the
 *  pattern by actual usable space instead of the cruder bbox, see `mapLayerPointToUV`'s doc
 *  comment for why that matters. */
function uvAreaOf(mesh: { uv: [number, number][]; faces: [number, number, number][] }): number {
  let area = 0;
  for (const [a, b, c] of mesh.faces) {
    const [ax, ay] = mesh.uv[a], [bx, by] = mesh.uv[b], [cx, cy] = mesh.uv[c];
    area += Math.abs((bx - ax) * (cy - ay) - (cx - ax) * (by - ay)) / 2;
  }
  return area;
}

/** The default fit scale: matches the pattern's own bbox AREA to the mesh's REAL UV footprint area
 *  (not its bbox area) -- verified live before adopting this: for a circle inscribed in its own
 *  bounding square (the exact "grid corners fall outside the circle" case reported), this cuts the
 *  fraction of the pattern that lands outside the mesh's real footprint from 21.5% to 9.1%, a real
 *  measured improvement, not a hunch. Falls back to the cruder bbox-fit (old behavior) if `uvArea`
 *  is unavailable or degenerate (e.g. a completely flat/zero-area mesh).
 *
 *  DEFERRED, CONFIRMED-REAL GAP (not fixed here, noted for later): `mesh_uv.py`'s
 *  `normalize_uv_scale` already gives every mesh a CONSISTENT real-world UV scale (1 UV unit ≈ 1
 *  real-world unit, verified earlier this session across differently-sized meshes). This function
 *  works against that: it derives its scale from EACH mesh's own UV footprint area, so the same SVG
 *  pattern gets a bigger scale factor on a bigger object -- "fit this motif onto this object," the
 *  opposite of "the same SVG units mean the same real-world size everywhere." Fine for placing one
 *  motif on one object (today's only real use case); wrong for wrapping ONE pattern consistently
 *  across several differently-sized objects and expecting their density to match. Confirmed true by
 *  direct ask, not fixed yet -- needs an alternate placement mode with a fixed, explicit SVG-units-
 *  to-real-world-units conversion that ignores each mesh's own UV area entirely. */
function computeFitScale(
  layerBounds: { minX: number; minY: number; maxX: number; maxY: number },
  uvBounds: { uMin: number; uMax: number; vMin: number; vMax: number },
  uvArea: number,
): number {
  const layerW = layerBounds.maxX - layerBounds.minX || 1;
  const layerH = layerBounds.maxY - layerBounds.minY || 1;
  const patternArea = layerW * layerH;
  if (uvArea > 1e-9 && patternArea > 1e-9) return Math.sqrt(uvArea / patternArea);
  const uvW = uvBounds.uMax - uvBounds.uMin;
  const uvH = uvBounds.vMax - uvBounds.vMin;
  return Math.min(uvW / layerW, uvH / layerH);
}

/** Maps a real 2D-editor layer's own point space into the unwrapped mesh's UV space, centered on
 *  the mesh's own UV bounds, at the given `scale` (see `computeFitScale`) -- the BASELINE placement
 *  (`placement` in `applyPlacement` below adjusts it further; identity placement reproduces this
 *  exactly). Flips Y (the 2D editor's own coordinate space grows downward like screen/canvas
 *  coordinates; UV space has no such inherent convention, so flipping just makes the preview read
 *  "right side up"). */
function mapLayerPointToUV(
  [x, y]: Point,
  layerBounds: { minX: number; minY: number; maxX: number; maxY: number },
  uvBounds: { uMin: number; uMax: number; vMin: number; vMax: number },
  scale: number,
): [number, number] {
  const uvCenterU = (uvBounds.uMin + uvBounds.uMax) / 2;
  const uvCenterV = (uvBounds.vMin + uvBounds.vMax) / 2;
  const layerCenterX = (layerBounds.minX + layerBounds.maxX) / 2;
  const layerCenterY = (layerBounds.minY + layerBounds.maxY) / 2;
  return [
    uvCenterU + (x - layerCenterX) * scale,
    uvCenterV - (y - layerCenterY) * scale,
  ];
}

interface MeshWrapPlacement {
  offsetU: number;
  offsetV: number;
  scale: number;
  rotationDeg: number;
}

/** The real drag/resize/rotate placement control, applied on top of `mapLayerPointToUV`'s baseline
 *  fit-to-contain-and-center mapping, pivoting around the mesh's own UV-bounds center -- `{offsetU:
 *  0, offsetV: 0, scale: 1, rotationDeg: 0}` is an identity transform, exactly reproducing the
 *  baseline placement unchanged. Applies uniformly to both the real pattern and the debug grid, so
 *  moving/resizing/rotating is testable with either. */
function applyPlacement(
  [u, v]: [number, number],
  uvBounds: { uMin: number; uMax: number; vMin: number; vMax: number },
  placement: MeshWrapPlacement,
): [number, number] {
  const centerU = (uvBounds.uMin + uvBounds.uMax) / 2;
  const centerV = (uvBounds.vMin + uvBounds.vMax) / 2;
  const relU = u - centerU;
  const relV = v - centerV;
  const rad = (placement.rotationDeg * Math.PI) / 180;
  const cos = Math.cos(rad);
  const sin = Math.sin(rad);
  const rotU = relU * cos - relV * sin;
  const rotV = relU * sin + relV * cos;
  return [
    centerU + rotU * placement.scale + placement.offsetU,
    centerV + rotV * placement.scale + placement.offsetV,
  ];
}

/** Eligible the same way `BooleanOpsPanel` restricts itself: ordinary single-mesh solids only
 *  (primitives/CSG results/meshes) -- `MeshPatternWrapHandler.tsx` needs exactly one `THREE.Mesh`
 *  per selected object. Unlike `BooleanOpsPanel`, any count >= 1 is allowed (a single object still
 *  needs merge's own cleanup pass; `mesh_prep.merge_meshes` only runs the real boolean union for
 *  2+). */
export default function MeshPatternWrapPanel() {
  const selectedObjectIds = useScene3DStore(s => s.selectedObjectIds);
  const objects = useScene3DStore(s => s.objects);
  const layerNames = useLayerNamesRegistry(s => s.layers);

  const merging = useScene3DStore(s => s.meshWrapMerging);
  const mergedMesh = useScene3DStore(s => s.meshWrapMergedMesh);
  const seamPicking = useScene3DStore(s => s.meshWrapSeamPicking);
  const seamPath = useScene3DStore(s => s.meshWrapSeamPath);
  const unwrapping = useScene3DStore(s => s.meshWrapUnwrapping);
  const unwrapped = useScene3DStore(s => s.meshWrapUnwrapped);
  const unwrapDirty = useScene3DStore(s => s.meshWrapUnwrapDirty);
  const projecting = useScene3DStore(s => s.meshWrapProjecting);
  const projectResult = useScene3DStore(s => s.meshWrapProjectResult);
  const worldPoints = useScene3DStore(s => s.meshWrapWorldPoints);
  const materializing = useScene3DStore(s => s.meshWrapMaterializing);
  const materializeResult = useScene3DStore(s => s.meshWrapMaterializeResult);
  const cameraPosition = useScene3DStore(s => s.meshWrapCameraPosition);
  const error = useScene3DStore(s => s.meshWrapError);
  const correctAreaDistortion = useScene3DStore(s => s.meshWrapCorrectAreaDistortion);
  const farFraction = useScene3DStore(s => s.meshWrapFarFraction);
  const anchorStrength = useScene3DStore(s => s.meshWrapAnchorStrength);
  const placementOffsetU = useScene3DStore(s => s.meshWrapPlacementOffsetU);
  const placementOffsetV = useScene3DStore(s => s.meshWrapPlacementOffsetV);
  const placementScale = useScene3DStore(s => s.meshWrapPlacementScale);
  const placementRotationDeg = useScene3DStore(s => s.meshWrapPlacementRotationDeg);
  const painting = useScene3DStore(s => s.meshWrapPainting);
  const paintBrushValue = useScene3DStore(s => s.meshWrapPaintBrushValue);
  const paintBrushRadius = useScene3DStore(s => s.meshWrapPaintBrushRadius);
  const paintedWeights = useScene3DStore(s => s.meshWrapPaintedWeights);
  const mlsGrid = useScene3DStore(s => s.meshWrapMlsGrid);
  const mlsEnabled = useScene3DStore(s => s.meshWrapMlsEnabled);

  const requestMeshWrapMerge = useScene3DStore(s => s.requestMeshWrapMerge);
  const setMeshWrapSeamPicking = useScene3DStore(s => s.setMeshWrapSeamPicking);
  const clearMeshWrapSeam = useScene3DStore(s => s.clearMeshWrapSeam);
  const requestMeshWrapUnwrap = useScene3DStore(s => s.requestMeshWrapUnwrap);
  const requestMeshWrapProject = useScene3DStore(s => s.requestMeshWrapProject);
  const computeMeshWrapWorldPoints = useScene3DStore(s => s.computeMeshWrapWorldPoints);
  const clearMeshWrapPreview = useScene3DStore(s => s.clearMeshWrapPreview);
  const requestMeshWrapMaterialize = useScene3DStore(s => s.requestMeshWrapMaterialize);
  const requestCaptureMeshWrapCamera = useScene3DStore(s => s.requestCaptureMeshWrapCamera);
  const requestGoToMeshWrapCamera = useScene3DStore(s => s.requestGoToMeshWrapCamera);
  const resetMeshWrap = useScene3DStore(s => s.resetMeshWrap);
  const switchMeshWrapSession = useScene3DStore(s => s.switchMeshWrapSession);
  const setMeshWrapCorrectAreaDistortion = useScene3DStore(s => s.setMeshWrapCorrectAreaDistortion);
  const setMeshWrapFarFraction = useScene3DStore(s => s.setMeshWrapFarFraction);
  const setMeshWrapAnchorStrength = useScene3DStore(s => s.setMeshWrapAnchorStrength);
  const setMeshWrapPlacement = useScene3DStore(s => s.setMeshWrapPlacement);
  const resetMeshWrapPlacement = useScene3DStore(s => s.resetMeshWrapPlacement);
  const setMeshWrapPainting = useScene3DStore(s => s.setMeshWrapPainting);
  const setMeshWrapPaintBrushValue = useScene3DStore(s => s.setMeshWrapPaintBrushValue);
  const setMeshWrapPaintBrushRadius = useScene3DStore(s => s.setMeshWrapPaintBrushRadius);
  const clearMeshWrapPaintedWeights = useScene3DStore(s => s.clearMeshWrapPaintedWeights);
  const initMeshWrapMlsGrid = useScene3DStore(s => s.initMeshWrapMlsGrid);
  const dragMeshWrapMlsPoint = useScene3DStore(s => s.dragMeshWrapMlsPoint);
  const resetMeshWrapMlsPoint = useScene3DStore(s => s.resetMeshWrapMlsPoint);
  const clearMeshWrapMlsGrid = useScene3DStore(s => s.clearMeshWrapMlsGrid);
  const setMeshWrapMlsEnabled = useScene3DStore(s => s.setMeshWrapMlsEnabled);

  const [pickedLayerId, setPickedLayerId] = useState('');
  const [outputLayerId, setOutputLayerId] = useState('');
  const [patternError, setPatternError] = useState<string | null>(null);
  // Which preview was asked for while the unwrap it needs was stale/missing -- resolved by the
  // effect below once a fresh `unwrapped` actually lands, so "Preview" always uses the CURRENT
  // seam/area-distortion settings' own UV space, never a precomputed one that's gone stale by the
  // time unwrap finishes.
  const pendingPreviewRef = useRef<'grid' | 'pattern' | null>(null);
  // True while what is previewed is the real pattern layer (not the debug grid): then the preview follows that layer's shapes (see the effect below).
  const livePatternRef = useRef(false);

  const eligible = selectedObjectIds
    .map(id => objects.find(o => o.id === id))
    .filter((o): o is NonNullable<typeof o> => !!o && (o.kind === 'primitive' || o.kind === 'csg' || o.kind === 'mesh'));
  const eligibleIds = eligible.map(o => o.id);
  const eligibleKey = [...eligibleIds].sort().join('|');

  // Real fix for "I wrapped shape A, then selected a new shape B, and it still wanted to draw the
  // seam on A": each distinct object/group gets its own independent mesh-wrap progress, swapped in
  // by `switchMeshWrapSession` whenever the eligible selection actually changes to a different set
  // -- so selecting a brand-new shape starts fresh (unblocking seam-picking on it), and reselecting
  // a previously-wrapped shape or group instantly restores its own saved seam/unwrap/pattern state.
  useEffect(() => {
    livePatternRef.current = false;
    if (eligibleIds.length > 0) switchMeshWrapSession(eligibleIds);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [eligibleKey]);

  const canvasRef = useRef<HTMLCanvasElement>(null);
  const mlsCanvasRef = useRef<HTMLCanvasElement>(null);
  const draggingMlsIndexRef = useRef<number | null>(null);

  const uvBoundsOf = (mesh: { uv: [number, number][] }) => {
    const us = mesh.uv.map(p => p[0]);
    const vs = mesh.uv.map(p => p[1]);
    return { uMin: Math.min(...us), uMax: Math.max(...us), vMin: Math.min(...vs), vMax: Math.max(...vs) };
  };

  const placement: MeshWrapPlacement = { offsetU: placementOffsetU, offsetV: placementOffsetV, scale: placementScale, rotationDeg: placementRotationDeg };

  // A proper (GRID_RESOLUTION+1) x (GRID_RESOLUTION+1) lattice of VERTICES (not cell centers) over
  // the unwrapped mesh's own UV bounding box -- a real connected grid, not a disconnected dot
  // cloud, so it reads as an actual grid pattern and its cells can be colored by area distortion
  // (see `MeshWrapLiveOverlay`/the flat preview's own drawing code for that part). Row-major
  // flattened: vertex (i, j) lives at index `i * (GRID_RESOLUTION + 1) + j`.
  const debugGridPoints = (mesh: { uv: [number, number][] }): [number, number][] => {
    const uvBounds = uvBoundsOf(mesh);
    const { uMin, uMax, vMin, vMax } = uvBounds;
    const n = GRID_RESOLUTION + 1;
    const points: [number, number][] = [];
    for (let i = 0; i < n; i++) {
      for (let j = 0; j < n; j++) {
        const base: [number, number] = [uMin + (i / GRID_RESOLUTION) * (uMax - uMin), vMin + (j / GRID_RESOLUTION) * (vMax - vMin)];
        points.push(applyPlacement(base, uvBounds, placement));
      }
    }
    return points;
  };

  const realPatternPoints = (mesh: { uv: [number, number][]; faces: [number, number, number][] }): { points: [number, number][]; ringLengths: number[] } | null => {
    const uvBounds = uvBoundsOf(mesh);
    const shapesDict = useEditorStore.getState().shapesPerLayer[pickedLayerId];
    const layerBounds = computeLayerBounds(shapesDict);
    if (!layerBounds || !shapesDict) {
      setPatternError('That layer has no visible shapes to project.');
      return null;
    }
    const scale = computeFitScale(layerBounds, uvBounds, uvAreaOf(mesh));
    const shapes = shapesDictToWirePayload(shapesDict);
    // Fine enough to make a straight edge crossing the mesh's own UV boundary (e.g. a rectangular
    // grid corner landing outside a circular UV footprint) read as clipped at that edge instead of
    // vanishing whole -- see `subdivideRing`'s own doc comment. Scaled to the mesh's own UV extent,
    // same granularity the debug grid already uses.
    const maxSegmentLength = ((uvBounds.uMax - uvBounds.uMin) + (uvBounds.vMax - uvBounds.vMin)) / 2 / GRID_RESOLUTION;
    const points: [number, number][] = [];
    const ringLengths: number[] = [];
    for (const shape of shapes) {
      for (const ring of shape.rings) {
        for (const poly of [ring.exterior, ...ring.holes]) {
          if (poly.length < 2) continue;
          const uvPoly = poly.map(p => applyPlacement(mapLayerPointToUV(p, layerBounds, uvBounds, scale), uvBounds, placement));
          const subdivided = subdivideRing(uvPoly, maxSegmentLength);
          points.push(...subdivided);
          ringLengths.push(subdivided.length);
        }
      }
    }
    if (points.length === 0) {
      setPatternError('That layer has no ring geometry to project (empty shapes?).');
      return null;
    }
    return { points, ringLengths };
  };

  const createMlsGrid = () => {
    if (!unwrapped) return;
    initMeshWrapMlsGrid(MLS_GRID_SIZE, uvBoundsOf(unwrapped));
  };

  // Shared UV<->canvas-pixel transform for the MLS grid editor, fit to the GRID's own original
  // extent (not the mesh's current UV bounds) so the view stays stable regardless of what's
  // currently unwrapped -- used by both the draw effect and the mouse handlers, so they can never
  // drift out of sync with each other.
  const mlsTransform = () => {
    if (!mlsGrid || mlsGrid.length === 0) return null;
    const us = mlsGrid.map(p => p.original[0]);
    const vs = mlsGrid.map(p => p.original[1]);
    const uMin = Math.min(...us), uMax = Math.max(...us);
    const vMin = Math.min(...vs), vMax = Math.max(...vs);
    const span = Math.max(uMax - uMin, vMax - vMin, 1e-6);
    const pad = 20;
    const scale = (MLS_CANVAS_SIZE - 2 * pad) / span;
    return {
      toCanvas: ([u, v]: [number, number]): [number, number] => [pad + (u - uMin) * scale, MLS_CANVAS_SIZE - (pad + (v - vMin) * scale)],
      fromCanvas: (px: number, py: number): [number, number] => [uMin + (px - pad) / scale, vMin + (MLS_CANVAS_SIZE - py - pad) / scale],
    };
  };

  useEffect(() => {
    const canvas = mlsCanvasRef.current;
    if (!canvas) return;
    const ctx = canvas.getContext('2d');
    if (!ctx) return;
    ctx.clearRect(0, 0, MLS_CANVAS_SIZE, MLS_CANVAS_SIZE);
    if (!mlsGrid || mlsGrid.length === 0) return;
    ctx.fillStyle = '#f8f9fa';
    ctx.fillRect(0, 0, MLS_CANVAS_SIZE, MLS_CANVAS_SIZE);

    const t = mlsTransform();
    if (!t) return;
    const n = MLS_GRID_SIZE;

    const drawGridLines = (key: 'original' | 'current', style: string, width: number) => {
      ctx.strokeStyle = style;
      ctx.lineWidth = width;
      for (let i = 0; i < n; i++) {
        for (let j = 0; j < n; j++) {
          const idx = i * n + j;
          if (i + 1 < n) {
            const [ax, ay] = t.toCanvas(mlsGrid[idx][key]);
            const [bx, by] = t.toCanvas(mlsGrid[(i + 1) * n + j][key]);
            ctx.beginPath(); ctx.moveTo(ax, ay); ctx.lineTo(bx, by); ctx.stroke();
          }
          if (j + 1 < n) {
            const [ax, ay] = t.toCanvas(mlsGrid[idx][key]);
            const [bx, by] = t.toCanvas(mlsGrid[i * n + j + 1][key]);
            ctx.beginPath(); ctx.moveTo(ax, ay); ctx.lineTo(bx, by); ctx.stroke();
          }
        }
      }
    };
    drawGridLines('original', 'rgba(0,0,0,0.15)', 1);
    drawGridLines('current', '#2b6a8f', 1.5);

    for (const node of mlsGrid) {
      const [px, py] = t.toCanvas(node.current);
      const dragged = node.current[0] !== node.original[0] || node.current[1] !== node.original[1];
      ctx.fillStyle = dragged ? '#e67e22' : '#2b6a8f';
      ctx.beginPath();
      ctx.arc(px, py, MLS_NODE_RADIUS, 0, Math.PI * 2);
      ctx.fill();
      ctx.strokeStyle = 'white';
      ctx.lineWidth = 1;
      ctx.stroke();
    }
  }, [mlsGrid]);

  const mlsNodeAt = (px: number, py: number): number | null => {
    if (!mlsGrid) return null;
    const t = mlsTransform();
    if (!t) return null;
    let best: number | null = null;
    let bestDist = MLS_NODE_HIT_RADIUS;
    for (let i = 0; i < mlsGrid.length; i++) {
      const [nx, ny] = t.toCanvas(mlsGrid[i].current);
      const d = Math.hypot(nx - px, ny - py);
      if (d < bestDist) { bestDist = d; best = i; }
    }
    return best;
  };

  const handleMlsPointerDown: React.PointerEventHandler<HTMLCanvasElement> = e => {
    const rect = e.currentTarget.getBoundingClientRect();
    const px = e.clientX - rect.left, py = e.clientY - rect.top;
    const idx = mlsNodeAt(px, py);
    if (idx === null) return;
    draggingMlsIndexRef.current = idx;
    e.currentTarget.setPointerCapture(e.pointerId);
  };

  const handleMlsPointerMove: React.PointerEventHandler<HTMLCanvasElement> = e => {
    const idx = draggingMlsIndexRef.current;
    if (idx === null) return;
    const t = mlsTransform();
    if (!t) return;
    const rect = e.currentTarget.getBoundingClientRect();
    const px = e.clientX - rect.left, py = e.clientY - rect.top;
    dragMeshWrapMlsPoint(idx, t.fromCanvas(px, py));
  };

  const handleMlsPointerUp: React.PointerEventHandler<HTMLCanvasElement> = e => {
    draggingMlsIndexRef.current = null;
    e.currentTarget.releasePointerCapture(e.pointerId);
  };

  const handleMlsDoubleClick: React.MouseEventHandler<HTMLCanvasElement> = e => {
    const rect = e.currentTarget.getBoundingClientRect();
    const idx = mlsNodeAt(e.clientX - rect.left, e.clientY - rect.top);
    if (idx !== null) resetMeshWrapMlsPoint(idx);
  };

  // Applied AFTER placement, BEFORE sampling/projection -- the helper grid (direct ask: "a helper
  // grid projected over the pattern... drag reposition its nodes") fine-tunes the ALREADY-placed
  // pattern, it doesn't replace placement. A no-op when disabled/no grid exists yet, so every
  // existing call site behaves exactly as before until a grid is actually created and enabled.
  const applyMlsIfEnabled = (points: [number, number][]): [number, number][] => {
    if (!mlsEnabled || !mlsGrid || mlsGrid.length === 0) return points;
    return points.map(p => mlsAffineDeform(mlsGrid, p));
  };

  // Fires BOTH the flat side-panel preview (`requestMeshWrapProject`, still a backend round-trip)
  // and the camera-independent bake the LIVE viewport overlay reprojects from every frame
  // (`computeMeshWrapWorldPoints`, now purely client-side -- see `meshSampling.ts`) -- same source
  // points feed both.
  const runPreview = (kind: 'grid' | 'pattern', mesh: { uv: [number, number][]; faces: [number, number, number][] }) => {
    livePatternRef.current = kind === 'pattern';
    if (kind === 'grid') {
      const points = applyMlsIfEnabled(debugGridPoints(mesh));
      requestMeshWrapProject(points, { gridResolution: GRID_RESOLUTION });
      computeMeshWrapWorldPoints(points, { gridResolution: GRID_RESOLUTION });
    } else {
      const result = realPatternPoints(mesh);
      if (!result) return;
      const points = applyMlsIfEnabled(result.points);
      requestMeshWrapProject(points, { ringLengths: result.ringLengths });
      computeMeshWrapWorldPoints(points, { ringLengths: result.ringLengths });
    }
  };

  // The one thing the "Preview" buttons call: unwraps first if the current unwrap is stale/missing
  // (seam or area-distortion settings changed since it last ran), otherwise previews immediately --
  // no separate "Unwrap" step for the user to remember.
  const preview = (kind: 'grid' | 'pattern') => {
    setPatternError(null);
    if (unwrapDirty || !unwrapped) {
      pendingPreviewRef.current = kind;
      requestMeshWrapUnwrap();
      return;
    }
    runPreview(kind, unwrapped);
  };

  // The preview follows the pattern layer: a shape deleted, added or moved in the 2D editor re-bakes it (debounced), so the painted-on pattern never shows shapes that
  // are gone or sit where they used to. Only while a pattern preview is shown on an up-to-date unwrap; a layer left without shapes clears the preview.
  const liveRef = useRef({ unwrapped, unwrapDirty, pickedLayerId, runPreview });
  liveRef.current = { unwrapped, unwrapDirty, pickedLayerId, runPreview };
  useEffect(() => {
    let timer: number | null = null;
    const unsub = useEditorStore.subscribe((s, prev) => {
      const id = liveRef.current.pickedLayerId;
      if (!livePatternRef.current || !id || s.shapesPerLayer[id] === prev.shapesPerLayer[id]) return;
      if (timer !== null) window.clearTimeout(timer);
      timer = window.setTimeout(() => {
        const { unwrapped: u, unwrapDirty: dirty, pickedLayerId: lid, runPreview: run } = liveRef.current;
        if (!u || dirty || !useScene3DStore.getState().meshWrapWorldPoints) return;
        if (!computeLayerBounds(useEditorStore.getState().shapesPerLayer[lid])) { clearMeshWrapPreview(); return; }
        run('pattern', u);
      }, 300);
    });
    return () => { unsub(); if (timer !== null) window.clearTimeout(timer); };
  // eslint-disable-next-line react-hooks/exhaustive-deps -- reads everything else through liveRef
  }, []);

  useEffect(() => {
    if (unwrapping || !unwrapped || !pendingPreviewRef.current) return;
    const kind = pendingPreviewRef.current;
    pendingPreviewRef.current = null;
    runPreview(kind, unwrapped);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [unwrapping, unwrapped]);

  useEffect(() => {
    const canvas = canvasRef.current;
    if (!canvas || !projectResult) return;
    const ctx = canvas.getContext('2d');
    if (!ctx) return;
    ctx.clearRect(0, 0, PREVIEW_SIZE, PREVIEW_SIZE);
    ctx.fillStyle = '#f8f9fa';
    ctx.fillRect(0, 0, PREVIEW_SIZE, PREVIEW_SIZE);

    const validPts = projectResult.screenPoints.filter((_, i) => projectResult.valid[i]);
    if (validPts.length === 0) return;
    const xs = validPts.map(p => p[0]), ys = validPts.map(p => p[1]);
    const xMin = Math.min(...xs), xMax = Math.max(...xs);
    const yMin = Math.min(...ys), yMax = Math.max(...ys);
    const span = Math.max(xMax - xMin, yMax - yMin, 1e-6);
    const pad = 10;
    const scale = (PREVIEW_SIZE - 2 * pad) / span;
    // Screen Y grows downward on canvas -- flip so "up" in the projected space reads as up.
    const toCanvas = ([x, y]: [number, number]): [number, number] => [pad + (x - xMin) * scale, PREVIEW_SIZE - (pad + (y - yMin) * scale)];
    const isVisible = (i: number) => {
      const faceIdx = projectResult.faceIndices[i];
      return faceIdx >= 0 && projectResult.visibleFaces[faceIdx];
    };

    const ringLengths = projectResult.ringLengths;
    if (ringLengths && ringLengths.length > 0) {
      // Real vector-shape rings: draw each as a connected, closed polyline instead of a dot cloud
      // -- a segment is only drawn where BOTH endpoints are valid, colored by whether its starting
      // point's face is visible (a coarse per-segment approximation, not a true clipped visibility
      // split of the segment itself -- fine for "does the pattern look right," not exact). Two
      // passes (occluded first, then visible) so overlapping front/back geometry -- which land on
      // the SAME screen position by definition of occlusion -- reads as "visible wins," matching
      // how it'd actually look rendered, instead of whichever happened to be drawn last.
      for (const wantVisible of [false, true]) {
        let offset = 0;
        for (const len of ringLengths) {
          for (let k = 0; k < len; k++) {
            const i = offset + k;
            const j = offset + ((k + 1) % len);
            if (!projectResult.valid[i] || !projectResult.valid[j]) continue;
            if (isVisible(i) !== wantVisible) continue;
            const [ax, ay] = toCanvas(projectResult.screenPoints[i]);
            const [bx, by] = toCanvas(projectResult.screenPoints[j]);
            ctx.strokeStyle = wantVisible ? '#2b6a8f' : '#c9c3b0';
            ctx.lineWidth = 1.5;
            ctx.beginPath();
            ctx.moveTo(ax, ay);
            ctx.lineTo(bx, by);
            ctx.stroke();
          }
          offset += len;
        }
      }
    } else if (projectResult.gridResolution) {
      // Synthetic debug grid: a REAL connected lattice, cells filled and colored by their own
      // UV-vs-real-world area ratio (see `computeGridCellAreaRatios`'s doc comment) -- needs
      // `worldPoints` (computed alongside via `computeMeshWrapWorldPoints`, same source points) for
      // the ratio itself; `projectResult.screenPoints` only supplies where to actually draw each
      // vertex. Falls back to a plain grid of dots if `worldPoints` hasn't landed yet/doesn't match.
      const res = projectResult.gridResolution;
      const n = res + 1;
      const ratios = worldPoints?.uvPoints && worldPoints.worldPoints.length === projectResult.screenPoints.length
        ? computeGridCellAreaRatios(worldPoints.uvPoints, worldPoints.worldPoints, projectResult.valid, res)
        : null;

      for (const wantVisible of [false, true]) {
        for (let i = 0; i < res; i++) {
          for (let j = 0; j < res; j++) {
            const idx00 = i * n + j, idx10 = (i + 1) * n + j, idx11 = (i + 1) * n + (j + 1), idx01 = i * n + (j + 1);
            if (![idx00, idx10, idx11, idx01].every(idx => projectResult.valid[idx])) continue;
            const cellVisible = [idx00, idx10, idx11, idx01].some(isVisible);
            if (cellVisible !== wantVisible) continue;
            const corners = [idx00, idx10, idx11, idx01].map(idx => toCanvas(projectResult.screenPoints[idx]));
            const ratio = ratios?.[i * res + j] ?? null;
            ctx.fillStyle = ratio !== null ? areaRatioColor(ratio) : (wantVisible ? '#2b6a8f' : '#c9c3b0');
            ctx.globalAlpha = wantVisible ? 1 : 0.4;
            ctx.strokeStyle = wantVisible ? 'rgba(0,0,0,0.25)' : 'rgba(0,0,0,0.1)';
            ctx.lineWidth = 1;
            ctx.beginPath();
            ctx.moveTo(corners[0][0], corners[0][1]);
            for (const c of corners.slice(1)) ctx.lineTo(c[0], c[1]);
            ctx.closePath();
            ctx.fill();
            ctx.stroke();
          }
        }
      }
      ctx.globalAlpha = 1;
    }
  }, [projectResult, worldPoints]);

  // Safety net for the same "stranded in seam-picking mode" bug the `onPointerMissed` suppression
  // above targets -- if the eligible selection ever becomes empty by some OTHER path (undo,
  // deleting the object) while still mid-pick, keep at least an exit affordance visible instead of
  // the whole panel (and its "Done Picking" button) vanishing with no way back.
  if (eligible.length === 0) {
    if (!seamPicking && !painting) return null;
    return (
      <div style={{ padding: '0 0.25rem', marginBottom: '0.5rem' }}>
        <div style={{ fontSize: '0.8em', color: '#dc3545', marginBottom: '0.25rem' }}>
          {seamPicking ? 'Seam picking' : 'Painting'} is active but no object is selected anymore.
        </div>
        {seamPicking && (
          <Button variant="outline-secondary" size="sm" onClick={() => setMeshWrapSeamPicking(false)}>
            Exit Seam Picking
          </Button>
        )}
        {painting && (
          <Button variant="outline-secondary" size="sm" onClick={() => setMeshWrapPainting(false)}>
            Exit Painting
          </Button>
        )}
      </div>
    );
  }

  return (
    <div style={{ padding: '0 0.25rem', marginBottom: '0.5rem' }}>
      <div style={{ fontSize: '0.875em', color: '#6c757d', marginBottom: '0.25rem' }}>
        Mesh Pattern Wrap ({eligible.map(o => o.name).join(' · ')})
      </div>

      {error && <div style={{ fontSize: '0.8em', color: '#dc3545', marginBottom: '0.25rem' }}>{error}</div>}

      {!mergedMesh && (
        <Button variant="outline-secondary" size="sm" disabled={merging} onClick={() => requestMeshWrapMerge(eligible.map(o => o.id))}>
          {merging ? 'Merging…' : eligible.length > 1 ? 'Merge Selected' : 'Prepare Mesh'}
        </Button>
      )}

      {mergedMesh && (
        <div>
          <div style={{ fontSize: '0.8em', marginBottom: '0.25rem' }}>
            Merged: {mergedMesh.vertices.length} vertices, {mergedMesh.faces.length} faces
            {mergedMesh.hasBoundary ? ' (already open, no seam needed)' : ' (closed -- needs a seam)'}
          </div>

          {!mergedMesh.hasBoundary && (
            <>
              <div style={{ fontSize: '0.75em', color: '#6c757d', marginBottom: '0.25rem' }}>
                A closed mesh (like this sphere) has to be cut open somewhere before it can be
                flattened into a 2D pattern space -- like slicing an orange peel so it lies flat.
                The seam is where that cut runs; pattern continuity is worst right along it, so
                pick a path that stays on a side of the object that won&apos;t usually be seen (the
                back, the underside, between two overlapping folds, etc).
                {seamPicking
                  ? ` Click points on the mesh in the viewport, in order, to trace that path (${seamPath.length} picked so far) -- the shortest real path along the mesh's own edges between each pair of clicks is used automatically, so you don't need to click every point along the way. Click "Done Picking" when finished (at least 2 points total). You can also drag any existing marker to nudge it.`
                  : ` Seam points so far: ${seamPath.length} (need at least 2). Drag any existing marker in the viewport to nudge it instead of starting over.`}
              </div>
              <div style={{ display: 'flex', gap: '0.25rem', marginBottom: '0.25rem' }}>
                <Button
                  variant="outline-secondary"
                  size="sm"
                  title="Click points on the object in the viewport to trace where the mesh should be cut open before unwrapping. Needs at least 2 points."
                  onClick={() => setMeshWrapSeamPicking(!seamPicking)}
                >
                  {seamPicking ? 'Done Picking' : 'Pick Seam Points'}
                </Button>
                <Button variant="outline-secondary" size="sm" title="Remove all picked seam points (keeps the merged mesh -- just re-pick and Unwrap again)" onClick={clearMeshWrapSeam} disabled={seamPath.length === 0}>
                  Clear Seam
                </Button>
              </div>
            </>
          )}

          <div style={{ marginBottom: '0.25rem' }}>
            <Form.Check
              type="checkbox"
              id="mesh-wrap-correct-area-distortion"
              label="Correct area distortion"
              checked={correctAreaDistortion}
              onChange={e => setMeshWrapCorrectAreaDistortion(e.target.checked)}
              title="Keeps the pattern at its true real-world size away from the seam, at the cost of dumping the unavoidable distortion right next to the seam instead of spreading it evenly. Recommended on."
              style={{ fontSize: '0.8em' }}
            />
            {correctAreaDistortion && (
              <div style={{ display: 'flex', gap: '0.75rem', marginTop: '0.25rem', fontSize: '0.75em' }}>
                <label title="How much of the mesh (as a fraction of the farthest boundary-to-seam distance) counts as 'far enough' to hold true size. Lower = a bigger, more forgiving zone around the seam that absorbs distortion, but a smaller true-to-size region.">
                  Far fraction
                  <input
                    type="number" min={0.05} max={0.95} step={0.05}
                    value={farFraction}
                    onChange={e => setMeshWrapFarFraction(Number(e.target.value))}
                    style={{ width: '4em', marginLeft: '0.3em' }}
                  />
                </label>
                <label title="How strongly the far region is pinned to its true size vs. allowed to blend/smooth. Higher = sticks closer to true size out there; lower = more smoothing even far from the seam.">
                  Anchor strength
                  <input
                    type="number" min={0.1} max={100} step={0.5}
                    value={anchorStrength}
                    onChange={e => setMeshWrapAnchorStrength(Number(e.target.value))}
                    style={{ width: '4.5em', marginLeft: '0.3em' }}
                  />
                </label>
              </div>
            )}
          </div>

          <div style={{ marginBottom: '0.5rem' }}>
            <div style={{ fontSize: '0.8em', marginBottom: '0.25rem' }}>Paint stretch weight</div>
            <div style={{ fontSize: '0.7em', color: '#6c757d', marginBottom: '0.25rem' }}>
              Directly overrides the automatic far/near-seam rule above for specific vertices you
              paint yourself -- brush "Hold true size" onto a small detail near the seam you don't
              want distorted, or "Let it stretch" onto a far region you don't care about (freeing up
              its share of the distortion budget for elsewhere). {Object.keys(paintedWeights).length}{' '}
              vertices painted.
            </div>
            <div style={{ display: 'flex', flexWrap: 'wrap', gap: '0.5rem', alignItems: 'center', marginBottom: '0.25rem' }}>
              <Button
                variant={painting ? 'primary' : 'outline-secondary'}
                size="sm"
                title="Click or drag on the mesh in the viewport to paint the current brush value."
                onClick={() => setMeshWrapPainting(!painting)}
              >
                {painting ? 'Done Painting' : 'Paint on Mesh'}
              </Button>
              <label style={{ fontSize: '0.75em' }} title="What newly-painted vertices get set to.">
                <select
                  value={paintBrushValue}
                  onChange={e => setMeshWrapPaintBrushValue(Number(e.target.value))}
                >
                  <option value={1}>Hold true size</option>
                  <option value={0}>Let it stretch</option>
                </select>
              </label>
              <label style={{ fontSize: '0.75em' }} title="World-space brush radius -- every merged-mesh vertex within this distance of a click/drag gets painted.">
                Radius
                <input
                  type="number" min={0.01} step={0.05}
                  value={paintBrushRadius}
                  onChange={e => setMeshWrapPaintBrushRadius(Number(e.target.value))}
                  style={{ width: '4em', marginLeft: '0.3em' }}
                />
              </label>
              <Button
                variant="link"
                size="sm"
                onClick={clearMeshWrapPaintedWeights}
                disabled={Object.keys(paintedWeights).length === 0}
                style={{ padding: 0, fontSize: '0.75em' }}
              >
                Clear painted weights
              </Button>
            </div>
          </div>

          <div style={{ marginBottom: '0.5rem' }}>
            <div style={{ fontSize: '0.8em', marginBottom: '0.25rem' }}>Helper grid (puppet warp)</div>
            <div style={{ fontSize: '0.7em', color: '#6c757d', marginBottom: '0.25rem' }}>
              A {MLS_GRID_SIZE}x{MLS_GRID_SIZE} control grid over the pattern's own UV space --
              drag a node to pull nearby pattern content along with it (like Photoshop's Puppet
              Warp), double-click a node to snap it back. An undragged node acts as a natural
              anchor. Edited here in flat UV space, not the camera-projected preview -- applied on
              top of the placement above, before Preview.
            </div>
            {!mlsGrid ? (
              <Button variant="outline-secondary" size="sm" disabled={!unwrapped} onClick={createMlsGrid}>
                Create Grid
              </Button>
            ) : (
              <>
                <div style={{ display: 'flex', gap: '0.5rem', alignItems: 'center', marginBottom: '0.25rem' }}>
                  <Form.Check
                    type="checkbox"
                    id="mesh-wrap-mls-enabled"
                    label="Enabled"
                    checked={mlsEnabled}
                    onChange={e => setMeshWrapMlsEnabled(e.target.checked)}
                    style={{ fontSize: '0.8em' }}
                  />
                  <Button variant="link" size="sm" onClick={clearMeshWrapMlsGrid} style={{ padding: 0, fontSize: '0.75em' }}>
                    Delete grid
                  </Button>
                </div>
                <canvas
                  ref={mlsCanvasRef}
                  width={MLS_CANVAS_SIZE}
                  height={MLS_CANVAS_SIZE}
                  style={{ border: '1px solid #dee2e6', borderRadius: 4, touchAction: 'none', cursor: 'grab' }}
                  onPointerDown={handleMlsPointerDown}
                  onPointerMove={handleMlsPointerMove}
                  onPointerUp={handleMlsPointerUp}
                  onDoubleClick={handleMlsDoubleClick}
                />
              </>
            )}
          </div>

          <div style={{ fontSize: '0.75em', color: '#6c757d', marginBottom: '0.25rem' }}>
            {unwrapped && !unwrapDirty
              ? `Unwrapped: ${unwrapped.vertices.length} vertices.`
              : unwrapping
                ? 'Unwrapping…'
                : 'Not unwrapped yet -- hitting Preview below will unwrap first automatically.'}
          </div>

          <div style={{ marginBottom: '0.5rem' }}>
            <div style={{ fontSize: '0.75em', color: '#6c757d', marginBottom: '0.25rem' }}>
              {cameraPosition
                ? 'Camera captured -- "Preview Pattern" and "Insert as Shapes" use this exact viewpoint, not wherever you\'ve since orbited to.'
                : 'No camera captured yet -- "Preview Pattern" and "Insert as Shapes" use whatever the viewport is pointed at when clicked. Orbit to the angle you want, then capture it here to make that stick.'}
            </div>
            <div style={{ display: 'flex', gap: '0.25rem' }}>
              <Button
                variant="outline-secondary"
                size="sm"
                title="Save the viewport's current camera position/direction as this object's own stable wrap camera."
                onClick={requestCaptureMeshWrapCamera}
              >
                Capture Current View
              </Button>
              <Button
                variant="outline-secondary"
                size="sm"
                title="Move the viewport's camera to the captured wrap camera, so you can see exactly what Preview/Insert will use."
                onClick={requestGoToMeshWrapCamera}
                disabled={!cameraPosition}
              >
                Look Through
              </Button>
            </div>
          </div>

          <div style={{ marginBottom: '0.5rem' }}>
            <div style={{ fontSize: '0.8em', marginBottom: '0.25rem' }}>Placement</div>
            <div style={{ fontSize: '0.7em', color: '#6c757d', marginBottom: '0.25rem' }}>
              Moves/resizes/rotates the pattern within the mesh's own UV space, on top of the
              default fit-to-contain-and-center placement -- re-click Preview to see the change.
            </div>
            <div style={{ display: 'flex', flexWrap: 'wrap', gap: '0.6rem', fontSize: '0.75em', marginBottom: '0.25rem' }}>
              <label title="Shifts the pattern left/right within the mesh's UV space.">
                Offset U
                <input
                  type="number" step={0.05}
                  value={placementOffsetU}
                  onChange={e => setMeshWrapPlacement({ offsetU: Number(e.target.value) })}
                  style={{ width: '4.5em', marginLeft: '0.3em' }}
                />
              </label>
              <label title="Shifts the pattern up/down within the mesh's UV space.">
                Offset V
                <input
                  type="number" step={0.05}
                  value={placementOffsetV}
                  onChange={e => setMeshWrapPlacement({ offsetV: Number(e.target.value) })}
                  style={{ width: '4.5em', marginLeft: '0.3em' }}
                />
              </label>
              <label title="Resizes the pattern uniformly (1 = default fit-to-contain size).">
                Scale
                <input
                  type="number" min={0.05} max={20} step={0.05}
                  value={placementScale}
                  onChange={e => setMeshWrapPlacement({ scale: Number(e.target.value) })}
                  style={{ width: '4.5em', marginLeft: '0.3em' }}
                />
              </label>
              <label title="Rotates the pattern around its own center, in degrees.">
                Rotation°
                <input
                  type="number" step={5}
                  value={placementRotationDeg}
                  onChange={e => setMeshWrapPlacement({ rotationDeg: Number(e.target.value) })}
                  style={{ width: '4.5em', marginLeft: '0.3em' }}
                />
              </label>
            </div>
            <Button variant="link" size="sm" onClick={resetMeshWrapPlacement} style={{ padding: 0, fontSize: '0.75em' }}>
              Reset placement
            </Button>
          </div>

          <div className="d-flex align-items-center gap-2 mb-2">
            <Form.Select size="sm" style={{ maxWidth: 180 }} value={pickedLayerId} onChange={e => setPickedLayerId(e.target.value)}>
              <option value="">— pick a 2D shapes layer —</option>
              {layerNames.map(l => <option key={l.id} value={l.id}>{l.name}</option>)}
            </Form.Select>
            <Button
              variant="outline-primary"
              size="sm"
              disabled={projecting || unwrapping || !pickedLayerId || (!mergedMesh.hasBoundary && seamPath.length < 2)}
              onClick={() => preview('pattern')}
            >
              {unwrapping ? 'Unwrapping…' : projecting ? 'Projecting…' : 'Preview Pattern'}
            </Button>
          </div>
          {patternError && <div style={{ fontSize: '0.75em', color: '#dc3545', marginBottom: '0.25rem' }}>{patternError}</div>}

          <Button
            variant="link"
            size="sm"
            disabled={projecting || unwrapping || (!mergedMesh.hasBoundary && seamPath.length < 2)}
            onClick={() => preview('grid')}
            style={{ padding: 0, fontSize: '0.75em' }}
            title="Each cell is colored by its own real-world-vs-UV area ratio: white = true size, blue = shrunk, red = stretched -- a direct visual of where the unwrap distorts the pattern, both here and in the live 3D viewport overlay."
          >
            (or preview a synthetic debug grid instead, colored by area distortion)
          </Button>

          {projectResult && (
            <div style={{ marginTop: '0.5rem' }}>
              <canvas ref={canvasRef} width={PREVIEW_SIZE} height={PREVIEW_SIZE} style={{ border: '1px solid #dee2e6', borderRadius: 4 }} />
              <div style={{ fontSize: '0.7em', color: '#6c757d' }}>
                Flat 2D preview (not overlaid on the live viewport -- see design notes). Default
                placement matches the pattern's own area to the mesh's real UV footprint area (not
                just its bounding box), centered -- adjust with the Placement controls above. Blue
                = visible, tan = occluded by backface culling.
              </div>
            </div>
          )}

          {worldPoints?.ringLengths && worldPoints.ringLengths.length > 0 && (
            <div style={{ marginTop: '0.5rem', paddingTop: '0.5rem', borderTop: '1px solid #dee2e6' }}>
              <div style={{ fontSize: '0.8em', marginBottom: '0.25rem' }}>Insert as real shapes</div>
              <div style={{ fontSize: '0.7em', color: '#6c757d', marginBottom: '0.25rem' }}>
                Reprojects the current pattern through the live 3D viewport camera one more time
                (whatever angle it's at right now -- orbit first if you want a different one) and
                writes it into a 2D-editor layer as real, editable shapes. Only the front-facing
                part of the pattern is included; a shape partly hidden by the seam/backface/going
                off the object is split into open line pieces instead of a closed fillable shape,
                since there's no well-defined "inside" left once part of it is clipped away.
              </div>
              <div className="d-flex align-items-center gap-2 mb-2">
                <Form.Select size="sm" style={{ maxWidth: 180 }} value={outputLayerId} onChange={e => setOutputLayerId(e.target.value)}>
                  <option value="">— pick an output layer —</option>
                  {layerNames.map(l => <option key={l.id} value={l.id}>{l.name}</option>)}
                </Form.Select>
                <Button
                  variant="outline-primary"
                  size="sm"
                  disabled={materializing || !outputLayerId}
                  onClick={() => requestMeshWrapMaterialize(outputLayerId)}
                >
                  {materializing ? 'Inserting…' : 'Insert as Shapes'}
                </Button>
              </div>
              {materializeResult && (
                <div style={{ fontSize: '0.75em', color: materializeResult.error ? '#dc3545' : '#2b6a8f' }}>
                  {materializeResult.error ?? `Inserted ${materializeResult.created} shape${materializeResult.created === 1 ? '' : 's'}.`}
                </div>
              )}
            </div>
          )}
        </div>
      )}

      {(mergedMesh || unwrapped || projectResult) && (
        <Button variant="link" size="sm" onClick={resetMeshWrap} style={{ padding: 0, fontSize: '0.75em' }}>
          Start over
        </Button>
      )}
    </div>
  );
}
