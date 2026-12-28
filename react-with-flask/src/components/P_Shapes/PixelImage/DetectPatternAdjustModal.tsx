import { useEffect, useMemo, useRef, useState } from 'react';
import { Form, Modal } from 'react-bootstrap';
import { GlassButton } from '../GlassForm/GlassButton';
import type { DetectCandidate } from './ImageServicesPanel';
import type { ImageLayer } from './useImageLayers';

/** One raw vector (a candidate's v1 or v2, deduped against near-identical others) bucketed onto
 * whichever axis it's closer to by orientation -- |x|>=|y| goes to the X pool, else Y. Built from
 * ALL detected candidates, not just the top-ranked one: this whole modal exists because ranking
 * one "winner" pair turned out unreliable (see CHANGELOG), so instead every raw vector the
 * detector found is offered as its own selectable option and the human picks the final v1/v2
 * pairing by eye against the live preview. */
type VecEntry = { v: [number, number]; len: number; angle: number; candidateIdxs: number[] };

function classifyVectors(candidates: DetectCandidate[]) {
  const xMap = new Map<string, VecEntry>();
  const yMap = new Map<string, VecEntry>();
  const xPool: VecEntry[] = [];
  const yPool: VecEntry[] = [];
  candidates.forEach((c, ci) => {
    for (const v of [c.v1, c.v2] as [number, number][]) {
      const [x, y] = v;
      if (!Number.isFinite(x) || !Number.isFinite(y) || (x === 0 && y === 0)) continue;
      const horizontal = Math.abs(x) >= Math.abs(y);
      const map = horizontal ? xMap : yMap;
      const pool = horizontal ? xPool : yPool;
      // Round to the nearest px for dedup -- sub-pixel-distinct detections of "the same" vector
      // from different candidates would otherwise clutter the pool with near-duplicates.
      const k = `${Math.round(x)},${Math.round(y)}`;
      let e = map.get(k);
      if (!e) {
        e = { v, len: Math.hypot(x, y), angle: Math.atan2(y, x) * 180 / Math.PI, candidateIdxs: [] };
        map.set(k, e);
        pool.push(e);
      }
      e.candidateIdxs.push(ci);
    }
  });
  xPool.sort((a, b) => a.len - b.len);
  yPool.sort((a, b) => a.len - b.len);
  return { xPool, yPool };
}

const vecFromLenAngle = (len: number, angleDeg: number): [number, number] => {
  const r = angleDeg * Math.PI / 180;
  return [len * Math.cos(r), len * Math.sin(r)];
};

interface Props {
  show: boolean;
  onHide: () => void;
  candidates: DetectCandidate[];
  imageLayer: ImageLayer | null;
  shapesLayers: { id: string; name: string }[];
  targetLayerId: string;
  setTargetLayerId: (id: string) => void;
  onUse: (candidate: DetectCandidate, targetLayerId: string) => void;
}

const NEW_LAYER_SENTINEL = '__new__';

export default function DetectPatternAdjustModal({
  show, onHide, candidates, imageLayer, shapesLayers, targetLayerId, setTargetLayerId, onUse,
}: Props) {
  const { xPool, yPool } = useMemo(() => classifyVectors(candidates), [candidates]);

  // The actual v1/v2 in use -- source of truth. Picking a list row sets this directly; the
  // length/angle number inputs below also write here, so free-form editing (including angles
  // that don't match anything the detector found) always takes effect immediately. `xListIdx`/
  // `yListIdx` are only for highlighting a matching list row, not the source of truth themselves
  // -- they go to -1 ("custom") whenever the current vector doesn't exactly match a pool entry.
  const [curX, setCurX] = useState<[number, number] | null>(null);
  const [curY, setCurY] = useState<[number, number] | null>(null);
  const [cellX, setCellX] = useState(0);
  const [cellY, setCellY] = useState(0);

  // ROADMAP: "candidate/adjust modal should have left/right arrows to navigate between
  // candidates." Candidates ranked by confidence (highest first, matching the auto-pick default
  // below) -- arrows step through this ordering and load that candidate's own v1/v2 as the
  // current selection, as a shortcut alongside picking individual vectors from the pools.
  const rankedCandidates = useMemo(
    () => [...candidates].sort((a, b) => (b.confidence_score ?? -Infinity) - (a.confidence_score ?? -Infinity)),
    [candidates]
  );
  const [candidateIdx, setCandidateIdx] = useState(0);
  const applyCandidate = (cand: DetectCandidate | undefined) => {
    if (!cand) return;
    const horiz = (v: [number, number]) => Math.abs(v[0]) >= Math.abs(v[1]);
    const bx = horiz(cand.v1) ? cand.v1 : horiz(cand.v2) ? cand.v2 : undefined;
    const by = !horiz(cand.v1) ? cand.v1 : !horiz(cand.v2) ? cand.v2 : undefined;
    if (bx) setCurX(bx);
    if (by) setCurY(by);
  };

  // Re-pick sane defaults whenever the modal opens on a fresh candidate set: use the
  // highest-confidence candidate's own v1/v2 if possible, otherwise the shortest vector in each
  // pool.
  useEffect(() => {
    if (!show) return;
    setCellX(0);
    setCellY(0);
    setCandidateIdx(0);
    if (xPool.length === 0 || yPool.length === 0) { setCurX(null); setCurY(null); return; }
    const best = rankedCandidates[0];
    const horiz = (v: [number, number]) => Math.abs(v[0]) >= Math.abs(v[1]);
    const bx = best && (horiz(best.v1) ? best.v1 : horiz(best.v2) ? best.v2 : undefined);
    const by = best && (!horiz(best.v1) ? best.v1 : !horiz(best.v2) ? best.v2 : undefined);
    setCurX(bx ?? xPool[0].v);
    setCurY(by ?? yPool[0].v);
  }, [show, xPool, yPool, rankedCandidates]);

  const xVec = curX ?? undefined;
  const yVec = curY ?? undefined;
  const xListIdx = xVec ? xPool.findIndex(e => Math.abs(e.v[0] - xVec[0]) < 0.5 && Math.abs(e.v[1] - xVec[1]) < 0.5) : -1;
  const yListIdx = yVec ? yPool.findIndex(e => Math.abs(e.v[0] - yVec[0]) < 0.5 && Math.abs(e.v[1] - yVec[1]) < 0.5) : -1;
  const xLen = xVec ? Math.hypot(...xVec) : 0;
  const xAngle = xVec ? Math.atan2(xVec[1], xVec[0]) * 180 / Math.PI : 0;
  const yLen = yVec ? Math.hypot(...yVec) : 0;
  const yAngle = yVec ? Math.atan2(yVec[1], yVec[0]) * 180 / Math.PI : 0;

  // Pairing quality hint: if the currently-selected X and Y vectors were ever detected together
  // as one candidate's (v1,v2), show that candidate's confidence score as a soft nudge -- not a
  // gate, every combination (including hand-edited ones) stays pickable regardless.
  const pairScore = useMemo(() => {
    if (xListIdx < 0 || yListIdx < 0) return null;
    const xEntry = xPool[xListIdx], yEntry = yPool[yListIdx];
    const shared = xEntry.candidateIdxs.find(i => yEntry.candidateIdxs.includes(i));
    return shared != null ? candidates[shared].confidence_score : null;
  }, [xListIdx, yListIdx, xPool, yPool, candidates]);

  const pixels = imageLayer?.pixels;
  const gridCanvasRef = useRef<HTMLCanvasElement>(null);
  const previewCanvasRef = useRef<HTMLCanvasElement>(null);
  const srcCanvasRef = useRef<HTMLCanvasElement | null>(null);
  const draggingRef = useRef(false);

  // Offscreen copy of the source pixels, built once per image, reused by both canvases below.
  useEffect(() => {
    if (!pixels) { srcCanvasRef.current = null; return; }
    const c = document.createElement('canvas');
    c.width = pixels.width; c.height = pixels.height;
    c.getContext('2d')!.putImageData(pixels, 0, 0);
    srcCanvasRef.current = c;
  }, [pixels]);

  const GRID_DISPLAY_W = 320;
  const gridScale = pixels ? Math.min(1, GRID_DISPLAY_W / pixels.width) : 1;

  // Draw source image + semi-transparent grid for the CURRENTLY selected v1/v2 + cell offset,
  // plus a draggable marker at the cell origin. Redrawn on every relevant state change.
  useEffect(() => {
    const canvas = gridCanvasRef.current;
    const src = srcCanvasRef.current;
    if (!canvas || !src || !pixels) return;
    const w = Math.round(pixels.width * gridScale), h = Math.round(pixels.height * gridScale);
    canvas.width = w; canvas.height = h;
    const ctx = canvas.getContext('2d')!;
    ctx.imageSmoothingEnabled = true;
    ctx.drawImage(src, 0, 0, w, h);

    if (xVec && yVec) {
      const ox = cellX * gridScale, oy = cellY * gridScale;
      const v1x = xVec[0] * gridScale, v1y = xVec[1] * gridScale;
      const v2x = yVec[0] * gridScale, v2y = yVec[1] * gridScale;
      ctx.strokeStyle = 'rgba(255,0,0,0.6)';
      ctx.fillStyle = 'rgba(255,255,255,0.3)';
      ctx.fillRect(0, 0, w, h);
      ctx.lineWidth = 1;
      const extent = 40; // lines drawn well past the canvas edge in both directions
      for (let i = -extent; i <= extent; i++) {
        const x0 = ox + i * v1x, y0 = oy + i * v1y;
        ctx.beginPath();
        ctx.moveTo(x0 - v2x * extent, y0 - v2y * extent);
        ctx.lineTo(x0 + v2x * extent, y0 + v2y * extent);
        ctx.stroke();
      }
      for (let j = -extent; j <= extent; j++) {
        const x0 = ox + j * v2x, y0 = oy + j * v2y;
        ctx.beginPath();
        ctx.moveTo(x0 - v1x * extent, y0 - v1y * extent);
        ctx.lineTo(x0 + v1x * extent, y0 + v1y * extent);
        ctx.stroke();
      }
      // Cell-origin drag marker.
      ctx.fillStyle = '#ff3b30';
      ctx.beginPath();
      ctx.arc(ox, oy, 5, 0, Math.PI * 2);
      ctx.fill();
      ctx.strokeStyle = '#fff';
      ctx.lineWidth = 1.5;
      ctx.stroke();
    }
  }, [pixels, gridScale, xVec, yVec, cellX, cellY]);

  // Live preview camera -- zoom (multiplier on the natural "fit whole padded canvas" scale) and
  // pan (screen-px offset of the padded content's top-left corner), same idea as the app's main
  // canvas zoom/pan. Reset to a centered fit whenever the modal opens.
  const [previewZoom, setPreviewZoom] = useState(1);
  const [previewPan, setPreviewPan] = useState({ x: 0, y: 0 });
  const panDragRef = useRef<{ startX: number; startY: number; panX: number; panY: number } | null>(null);
  const PREVIEW_VIEWPORT = 380;

  useEffect(() => {
    if (!show) return;
    setPreviewZoom(1);
    setPreviewPan({ x: 0, y: 0 });
  }, [show]);

  // Live full-pattern preview: tiles the source image by repeatedly drawing it at every integer
  // lattice offset needed to cover the visible viewport (a window over a canvas conceptually
  // padded 0.5x width/height beyond the source on each side, pannable/zoomable). This replaces
  // the old 3x3 parallelogram-clip preview (confirmed broken -- only the center tile ever lined
  // up; every other clip region sampled from a single unshifted drawImage call). Repeatedly
  // drawing the WHOLE image at each shift instead relies only on the periodicity assumption
  // itself, so overlapping draws always agree and there's no clipping math to get wrong.
  useEffect(() => {
    const canvas = previewCanvasRef.current;
    const src = srcCanvasRef.current;
    if (!canvas || !src || !pixels || !xVec || !yVec) return;
    const cross = xVec[0] * yVec[1] - xVec[1] * yVec[0];
    if (!Number.isFinite(cross) || Math.abs(cross) < 1e-6) return;

    canvas.width = PREVIEW_VIEWPORT; canvas.height = PREVIEW_VIEWPORT;
    const ctx = canvas.getContext('2d')!;
    ctx.imageSmoothingEnabled = true;
    ctx.fillStyle = '#333';
    ctx.fillRect(0, 0, PREVIEW_VIEWPORT, PREVIEW_VIEWPORT);

    const padX = pixels.width * 0.5, padY = pixels.height * 0.5;
    const fullW = pixels.width * 2, fullH = pixels.height * 2;
    const baseScale = Math.min(1, PREVIEW_VIEWPORT / Math.max(fullW, fullH));
    const dispScale = baseScale * previewZoom;
    // Screen position of padded-canvas world-origin (top-left, i.e. source point (-padX,-padY)):
    // centers the fit at zoom=1/pan=0, then panning/zooming offsets from there.
    const worldOriginX = (PREVIEW_VIEWPORT - fullW * dispScale) / 2 + previewPan.x;
    const worldOriginY = (PREVIEW_VIEWPORT - fullH * dispScale) / 2 + previewPan.y;

    // Solve for how many (i,j) lattice steps are needed to cover the visible viewport -- invert
    // [v1 v2] to express viewport-corner offsets (in source-pixel space) in lattice-index space,
    // capped so a pathologically short vector can't blow up the draw count.
    const toSourceX = (sx: number) => (sx - worldOriginX) / dispScale - padX;
    const toSourceY = (sy: number) => (sy - worldOriginY) / dispScale - padY;
    const corners: [number, number][] = [
      [toSourceX(0), toSourceY(0)], [toSourceX(PREVIEW_VIEWPORT), toSourceY(0)],
      [toSourceX(0), toSourceY(PREVIEW_VIEWPORT)], [toSourceX(PREVIEW_VIEWPORT), toSourceY(PREVIEW_VIEWPORT)],
    ];
    let iMin = Infinity, iMax = -Infinity, jMin = Infinity, jMax = -Infinity;
    const det = cross;
    for (const [cx, cy] of corners) {
      const i = (cx * yVec[1] - cy * yVec[0]) / det;
      const j = (cx * -xVec[1] + cy * xVec[0]) / det;
      if (i < iMin) iMin = i; if (i > iMax) iMax = i;
      if (j < jMin) jMin = j; if (j > jMax) jMax = j;
    }
    const iLo = Math.max(-200, Math.floor(iMin) - 1), iHi = Math.min(200, Math.ceil(iMax) + 1);
    const jLo = Math.max(-200, Math.floor(jMin) - 1), jHi = Math.min(200, Math.ceil(jMax) + 1);
    if ((iHi - iLo + 1) * (jHi - jLo + 1) > 4000) return; // degenerate zoom/vector combo -- bail rather than freeze the tab

    const originX = worldOriginX + (padX + cellX) * dispScale, originY = worldOriginY + (padY + cellY) * dispScale;
    const w2 = pixels.width * dispScale, h2 = pixels.height * dispScale;
    for (let j = jLo; j <= jHi; j++) {
      for (let i = iLo; i <= iHi; i++) {
        const dx = originX + (i * xVec[0] + j * yVec[0]) * dispScale;
        const dy = originY + (i * xVec[1] + j * yVec[1]) * dispScale;
        if (dx + w2 < 0 || dx > PREVIEW_VIEWPORT || dy + h2 < 0 || dy > PREVIEW_VIEWPORT) continue;
        ctx.drawImage(src, dx, dy, w2, h2);
      }
    }
    // Outline showing the actual source-image extent, for orientation.
    ctx.strokeStyle = 'rgba(0,150,255,0.8)';
    ctx.lineWidth = 1.5;
    ctx.strokeRect(worldOriginX + padX * dispScale, worldOriginY + padY * dispScale, pixels.width * dispScale, pixels.height * dispScale);
  }, [pixels, xVec, yVec, cellX, cellY, previewZoom, previewPan]);

  const handleGridPointer = (e: React.PointerEvent<HTMLCanvasElement>) => {
    if (!pixels) return;
    const rect = gridCanvasRef.current!.getBoundingClientRect();
    const px = (e.clientX - rect.left) / gridScale;
    const py = (e.clientY - rect.top) / gridScale;
    if (!draggingRef.current && xVec && yVec) {
      const ox = cellX, oy = cellY;
      if (Math.hypot(px - ox, py - oy) > 12 / gridScale) return; // only start drag near the marker
    }
    draggingRef.current = true;
    setCellX(Math.round(px));
    setCellY(Math.round(py));
    (e.target as HTMLCanvasElement).setPointerCapture(e.pointerId);
  };
  const handleGridPointerMove = (e: React.PointerEvent<HTMLCanvasElement>) => {
    if (!draggingRef.current || !pixels) return;
    const rect = gridCanvasRef.current!.getBoundingClientRect();
    setCellX(Math.round((e.clientX - rect.left) / gridScale));
    setCellY(Math.round((e.clientY - rect.top) / gridScale));
  };
  const endDrag = () => { draggingRef.current = false; };

  // Preview pan/zoom -- wheel to zoom (toward the cursor, like the main canvas), drag to pan. No
  // marker to conflict with here, so any drag pans. Attached as a native, non-passive listener
  // (not React's onWheel, which React registers passive by default) so preventDefault actually
  // stops the browser/page from zooming or scrolling underneath while the cursor is over the
  // canvas -- a passive listener's preventDefault() call is silently ignored.
  useEffect(() => {
    const canvas = previewCanvasRef.current;
    if (!canvas) return;
    const onWheel = (e: WheelEvent) => {
      e.preventDefault();
      const rect = canvas.getBoundingClientRect();
      const cx = e.clientX - rect.left, cy = e.clientY - rect.top;
      const factor = e.deltaY < 0 ? 1.15 : 1 / 1.15;
      setPreviewZoom(z => {
        const newZoom = Math.max(0.1, Math.min(30, z * factor));
        const scaleRatio = newZoom / z;
        setPreviewPan(p => ({
          x: cx - (cx - p.x) * scaleRatio,
          y: cy - (cy - p.y) * scaleRatio,
        }));
        return newZoom;
      });
    };
    canvas.addEventListener('wheel', onWheel, { passive: false });
    return () => canvas.removeEventListener('wheel', onWheel);
  }, []);
  const handlePreviewPointerDown = (e: React.PointerEvent<HTMLCanvasElement>) => {
    panDragRef.current = { startX: e.clientX, startY: e.clientY, panX: previewPan.x, panY: previewPan.y };
    (e.target as HTMLCanvasElement).setPointerCapture(e.pointerId);
  };
  const handlePreviewPointerMove = (e: React.PointerEvent<HTMLCanvasElement>) => {
    const drag = panDragRef.current;
    if (!drag) return;
    setPreviewPan({ x: drag.panX + (e.clientX - drag.startX), y: drag.panY + (e.clientY - drag.startY) });
  };
  const endPreviewDrag = () => { panDragRef.current = null; };
  const resetPreviewView = () => { setPreviewZoom(1); setPreviewPan({ x: 0, y: 0 }); };

  const canUse = !!(xVec && yVec);
  const handleUse = () => {
    if (!xVec || !yVec) return;
    const synthetic: DetectCandidate = {
      v1: xVec, v2: yVec,
      length_v1: Math.hypot(...xVec), length_v2: Math.hypot(...yVec),
      angle: Math.atan2(yVec[1] * xVec[0] - yVec[0] * xVec[1], xVec[0] * yVec[0] + xVec[1] * yVec[1]) * 180 / Math.PI,
      lattice_type: 'Quadrilateral Lattice',
      confidence_score: pairScore ?? NaN,
    };
    onUse(synthetic, targetLayerId);
    onHide();
  };

  const listStyle: React.CSSProperties = { maxHeight: '140px', overflowY: 'auto', border: '1px solid #ddd', borderRadius: '4px', fontSize: '0.7rem' };
  const rowStyle = (active: boolean): React.CSSProperties => ({
    padding: '3px 6px', cursor: 'pointer', background: active ? '#e7f1ff' : undefined,
    borderBottom: '1px solid #f2f2f2',
  });

  return (
    <Modal show={show} onHide={onHide} size="lg" centered>
      <Modal.Header closeButton>
        <Modal.Title style={{ fontSize: '1rem' }}>Adjust detected candidate</Modal.Title>
      </Modal.Header>
      <Modal.Body>
        {rankedCandidates.length > 0 && (
          <div className="d-flex align-items-center gap-2 mb-2">
            <GlassButton id="detect-pattern-prev-candidate" data-testid="detect-pattern-prev-candidate" size="sm" variant="outline-secondary" disabled={rankedCandidates.length < 2}
              onClick={() => setCandidateIdx(i => {
                const next = (i - 1 + rankedCandidates.length) % rankedCandidates.length;
                applyCandidate(rankedCandidates[next]);
                return next;
              })}
              style={{ fontSize: '0.7rem', padding: '2px 8px' }} title="Previous candidate">‹</GlassButton>
            <span style={{ fontSize: '0.68rem', color: 'rgba(0,0,0,0.6)' }}>
              Candidate {candidateIdx + 1}/{rankedCandidates.length}
              {typeof rankedCandidates[candidateIdx]?.confidence_score === 'number' &&
                ` — confidence ${(rankedCandidates[candidateIdx].confidence_score! * 100).toFixed(0)}%`}
            </span>
            <GlassButton id="detect-pattern-next-candidate" data-testid="detect-pattern-next-candidate" size="sm" variant="outline-secondary" disabled={rankedCandidates.length < 2}
              onClick={() => setCandidateIdx(i => {
                const next = (i + 1) % rankedCandidates.length;
                applyCandidate(rankedCandidates[next]);
                return next;
              })}
              style={{ fontSize: '0.7rem', padding: '2px 8px' }} title="Next candidate">›</GlassButton>
          </div>
        )}
        <div style={{ fontSize: '0.68rem', color: 'rgba(0,0,0,0.47)', marginBottom: '8px' }}>
          Every vector the detector found is listed below, bucketed onto the X axis (more
          horizontal) or Y axis (more vertical). Pick one from each list, edit length/angle
          directly if none of them are quite right, drag the red marker to reposition the cell,
          and use the live preview to judge the seam by eye — there's no single "best" pick
          chosen for you. Scroll to zoom the preview, drag to pan.
        </div>
        <div className="d-flex" style={{ gap: '12px', flexWrap: 'wrap' }}>
          <div>
            <canvas ref={gridCanvasRef}
              style={{ border: '1px solid #ccc', cursor: 'grab', imageRendering: pixels && pixels.width < 200 ? 'pixelated' : undefined, touchAction: 'none' }}
              onPointerDown={handleGridPointer}
              onPointerMove={handleGridPointerMove}
              onPointerUp={endDrag}
              onPointerCancel={endDrag}
            />
            <div className="d-flex align-items-center gap-1 mt-1">
              <span style={{ fontSize: '0.65rem', color: 'rgba(0,0,0,0.6)' }}>Cell x</span>
              <Form.Control size="sm" type="number" id="detect-pattern-cell-x" data-testid="detect-pattern-cell-x" value={cellX} step={1}
                onChange={e => setCellX(Number(e.target.value) || 0)} style={{ fontSize: '0.65rem', width: '5rem' }} />
              <span style={{ fontSize: '0.65rem', color: 'rgba(0,0,0,0.6)' }}>y</span>
              <Form.Control size="sm" type="number" id="detect-pattern-cell-y" data-testid="detect-pattern-cell-y" value={cellY} step={1}
                onChange={e => setCellY(Number(e.target.value) || 0)} style={{ fontSize: '0.65rem', width: '5rem' }} />
            </div>
          </div>
          <div>
            <canvas ref={previewCanvasRef}
              style={{ border: '1px solid #ccc', flexShrink: 0, cursor: 'grab', touchAction: 'none' }}
              onPointerDown={handlePreviewPointerDown}
              onPointerMove={handlePreviewPointerMove}
              onPointerUp={endPreviewDrag}
              onPointerCancel={endPreviewDrag}
            />
            <div className="d-flex align-items-center gap-1 mt-1">
              <span style={{ fontSize: '0.62rem', color: 'rgba(0,0,0,0.47)' }}>zoom {previewZoom.toFixed(1)}×</span>
              <GlassButton id="detect-pattern-reset-view" data-testid="detect-pattern-reset-view" size="sm" variant="link" style={{ fontSize: '0.62rem', padding: '0 4px' }} onClick={resetPreviewView}>reset view</GlassButton>
            </div>
          </div>
        </div>

        <div className="d-flex mt-2" style={{ gap: '10px' }}>
          <div style={{ flex: 1 }}>
            <div style={{ fontSize: '0.65rem', fontWeight: 700, color: 'rgba(0,0,0,0.6)', marginBottom: '2px' }}>X-axis vectors ({xPool.length})</div>
            <div style={listStyle}>
              {xPool.length === 0 && <div style={{ padding: '4px', color: 'rgba(0,0,0,0.4)' }}>none</div>}
              {xPool.map((e, i) => (
                <div key={i} style={rowStyle(i === xListIdx)} onClick={() => setCurX(e.v)}>
                  ({e.v[0].toFixed(1)}, {e.v[1].toFixed(1)}) — {e.len.toFixed(1)}px, {e.angle.toFixed(0)}°
                </div>
              ))}
            </div>
            <div className="d-flex align-items-center gap-1 mt-1">
              <span style={{ fontSize: '0.62rem', color: 'rgba(0,0,0,0.6)' }}>len</span>
              <Form.Control size="sm" type="number" id="detect-pattern-x-len" data-testid="detect-pattern-x-len" value={Math.round(xLen * 10) / 10} step={0.5} min={0.1}
                onChange={e => { const l = Math.max(0.1, Number(e.target.value) || 0.1); setCurX(vecFromLenAngle(l, xAngle)); }}
                style={{ fontSize: '0.62rem', width: '4.4rem' }} />
              <span style={{ fontSize: '0.62rem', color: 'rgba(0,0,0,0.6)' }}>angle</span>
              <Form.Control size="sm" type="number" id="detect-pattern-x-angle" data-testid="detect-pattern-x-angle" value={Math.round(xAngle * 10) / 10} step={1}
                onChange={e => setCurX(vecFromLenAngle(xLen, Number(e.target.value) || 0))}
                style={{ fontSize: '0.62rem', width: '4.4rem' }} />
            </div>
          </div>
          <div style={{ flex: 1 }}>
            <div style={{ fontSize: '0.65rem', fontWeight: 700, color: 'rgba(0,0,0,0.6)', marginBottom: '2px' }}>Y-axis vectors ({yPool.length})</div>
            <div style={listStyle}>
              {yPool.length === 0 && <div style={{ padding: '4px', color: 'rgba(0,0,0,0.4)' }}>none</div>}
              {yPool.map((e, i) => (
                <div key={i} style={rowStyle(i === yListIdx)} onClick={() => setCurY(e.v)}>
                  ({e.v[0].toFixed(1)}, {e.v[1].toFixed(1)}) — {e.len.toFixed(1)}px, {e.angle.toFixed(0)}°
                </div>
              ))}
            </div>
            <div className="d-flex align-items-center gap-1 mt-1">
              <span style={{ fontSize: '0.62rem', color: 'rgba(0,0,0,0.6)' }}>len</span>
              <Form.Control size="sm" type="number" id="detect-pattern-y-len" data-testid="detect-pattern-y-len" value={Math.round(yLen * 10) / 10} step={0.5} min={0.1}
                onChange={e => { const l = Math.max(0.1, Number(e.target.value) || 0.1); setCurY(vecFromLenAngle(l, yAngle)); }}
                style={{ fontSize: '0.62rem', width: '4.4rem' }} />
              <span style={{ fontSize: '0.62rem', color: 'rgba(0,0,0,0.6)' }}>angle</span>
              <Form.Control size="sm" type="number" id="detect-pattern-y-angle" data-testid="detect-pattern-y-angle" value={Math.round(yAngle * 10) / 10} step={1}
                onChange={e => setCurY(vecFromLenAngle(yLen, Number(e.target.value) || 0))}
                style={{ fontSize: '0.62rem', width: '4.4rem' }} />
            </div>
          </div>
        </div>
        {pairScore != null && (
          <div style={{ fontSize: '0.65rem', color: 'rgba(0,0,0,0.6)', marginTop: '4px' }}>
            This exact pairing was detected together, relative confidence {(pairScore * 100).toFixed(0)}%.
          </div>
        )}
      </Modal.Body>
      <Modal.Footer>
        <div className="d-flex align-items-center gap-1 me-auto">
          <span style={{ fontSize: '0.7rem', color: 'rgba(0,0,0,0.6)' }}>Insert into</span>
          <Form.Select size="sm" id="detect-pattern-target-layer" data-testid="detect-pattern-target-layer" value={targetLayerId} onChange={e => setTargetLayerId(e.target.value)} style={{ fontSize: '0.7rem', width: 'auto' }}>
            {shapesLayers.map(l => <option key={l.id} value={l.id}>{l.name}</option>)}
            <option value={NEW_LAYER_SENTINEL}>+ New Layer</option>
          </Form.Select>
        </div>
        <GlassButton id="detect-pattern-close" data-testid="detect-pattern-close" variant="secondary" size="sm" onClick={onHide}>Close</GlassButton>
        <GlassButton id="detect-pattern-use" data-testid="detect-pattern-use" variant="primary" size="sm" disabled={!canUse} onClick={handleUse}>
          Use this — open Lattice tab prefilled
        </GlassButton>
      </Modal.Footer>
    </Modal>
  );
}
