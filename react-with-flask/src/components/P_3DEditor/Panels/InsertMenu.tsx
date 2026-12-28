import { useRef, useState } from 'react';
import * as THREE from 'three';
import { Button } from '../../ui/Button';
import { Tip, TipText } from '../../ui/Tooltip';
import { PanelButton } from '../../P_Shapes/GlassForm/PanelButton';
import { TbBox, TbFileImport, TbWaveSine, TbPhoto, TbSquareRoundedPlus, TbMountain, TbBulb } from 'react-icons/tb';
import type { LightKind } from '../types';
import { DropdownMenu, DropdownMenuItem } from '../../ui/DropdownMenu';
import { useScene3DStore } from '../store/scene3DStore';
import type { PrimitiveKind } from '../types';
import { useHeightLayerRegistry } from '../../../stores/heightLayerRegistry';
import { buildHeightMapGeometryData, estimateSpecsBounds, rescalePositionsToTarget } from '../heightMapImport';
import { evaluateCsgOperation } from '../csgOps';

/** Direct follow-up ask ("a functionality to bake strokes into single object?" -> "yes
 *  automatic"): folds N separate stroke meshes (each already a real, valid geometry -- see
 *  `/api/height-layers/sweep-mesh`'s own doc comment on why they come back separate, not pre-
 *  concatenated) into ONE watertight solid via `evaluateCsgOperation`'s existing UNION path --
 *  the exact same three-bvh-csg boolean-op machinery the 3D Editor's own Boolean Ops panel
 *  already uses, just invoked here on plain (not-yet-in-the-scene) meshes instead of two live
 *  scene objects. `evaluateCsgOperation` only ever reads `mesh.matrixWorld` directly (never
 *  relies on an actual scene-graph parent), so a standalone identity-matrix `THREE.Mesh` works
 *  fine -- these meshes' own vertex positions are already real world coordinates (no per-object
 *  transform of their own needed). A single mesh is returned as-is (nothing to union). */
function unionStrokeMeshes(meshes: { position: number[]; index: number[] }[]): { position: number[]; index?: number[] } {
  if (meshes.length === 0) return { position: [] };
  const toThreeMesh = (m: { position: number[]; index: number[] }) => {
    const geometry = new THREE.BufferGeometry();
    geometry.setAttribute('position', new THREE.Float32BufferAttribute(m.position, 3));
    geometry.setIndex(m.index);
    geometry.computeVertexNormals();
    const mesh = new THREE.Mesh(geometry);
    mesh.matrixAutoUpdate = false;
    mesh.matrixWorld.identity();
    return mesh;
  };
  let acc = toThreeMesh(meshes[0]);
  for (let i = 1; i < meshes.length; i++) {
    const result = evaluateCsgOperation(acc, toThreeMesh(meshes[i]), 'union');
    acc = toThreeMesh({ position: result.position, index: result.index ?? [] });
  }
  return { position: Array.from(acc.geometry.getAttribute('position').array), index: Array.from(acc.geometry.getIndex()!.array) };
}

const PRIMITIVES: { kind: PrimitiveKind; label: string }[] = [
  { kind: 'box', label: 'Box' },
  { kind: 'sphere', label: 'Sphere' },
  { kind: 'cylinder', label: 'Cylinder' },
  { kind: 'cone', label: 'Cone' },
  { kind: 'torus', label: 'Torus' },
  { kind: 'plane', label: 'Plane' },
  { kind: 'torusKnot', label: 'Torus Knot' },
  { kind: 'capsule', label: 'Capsule' },
  { kind: 'ring', label: 'Ring' },
  { kind: 'circle', label: 'Circle' },
  { kind: 'tetrahedron', label: 'Tetrahedron' },
  { kind: 'octahedron', label: 'Octahedron' },
  { kind: 'dodecahedron', label: 'Dodecahedron' },
  { kind: 'icosahedron', label: 'Icosahedron' },
];

// Mesh density for an imported Height Map -- a real editable scene object, not a display-only
// preview, so this stays well below `HeightMapLabPanel.tsx`'s own thumbnail resolution (which can
// afford much denser sampling since it's just display pixels there); dense enough to read as a
// genuine terrain, not so dense a typical stroke/preset import becomes a multi-hundred-thousand-
// triangle scene object. Direct follow-up ask ("it would be nice to be able to adjust the
// precision when importing it"): this is now only the DEFAULT for a fresh session -- `resolution`
// state below (persisted per-browser, not per-import) lets the user raise or lower it.
const HEIGHT_MAP_IMPORT_RESOLUTION_DEFAULT = 96;
const HEIGHT_MAP_IMPORT_RESOLUTION_KEY = 'heightMapImportResolution';

const LIGHT_KINDS: { kind: LightKind; label: string }[] = [
  { kind: 'ambient', label: 'Ambient Light' },
  { kind: 'directional', label: 'Directional Light' },
  { kind: 'point', label: 'Point Light' },
];

/** `variant: 'toolbar'`: the insert types and the lights as the 3D editor's toolbar buttons (icons with a tooltip, dropdowns for the shapes, height maps and lights). */
export default function InsertMenu({ variant = 'inline' }: { variant?: 'inline' | 'toolbar' }) {
  const addLight = useScene3DStore(s => s.addLight);
  const addPrimitive = useScene3DStore(s => s.addPrimitive);
  const addMesh = useScene3DStore(s => s.addMesh);
  const addWater = useScene3DStore(s => s.addWater);
  const addImage2D = useScene3DStore(s => s.addImage2D);
  const addBlanket = useScene3DStore(s => s.addBlanket);
  const addHeightMapMesh = useScene3DStore(s => s.addHeightMapMesh);
  const heightLayers = useHeightLayerRegistry(s => s.layers);
  const heightLayerShapesFullData = useHeightLayerRegistry(s => s.shapesFullData);
  const fileInputRef = useRef<HTMLInputElement>(null);
  const [importingId, setImportingId] = useState<string | null>(null);
  const [importError, setImportError] = useState<string | null>(null);
  const [importResolution, setImportResolution] = useState<number>(() => {
    try {
      const raw = localStorage.getItem(HEIGHT_MAP_IMPORT_RESOLUTION_KEY);
      const parsed = raw ? parseInt(raw, 10) : NaN;
      return Number.isFinite(parsed) && parsed >= 8 && parsed <= 400 ? parsed : HEIGHT_MAP_IMPORT_RESOLUTION_DEFAULT;
    } catch { return HEIGHT_MAP_IMPORT_RESOLUTION_DEFAULT; }
  });
  const setImportResolutionPersisted = (v: number) => {
    const clamped = Math.max(8, Math.min(400, Math.round(v) || HEIGHT_MAP_IMPORT_RESOLUTION_DEFAULT));
    setImportResolution(clamped);
    try { localStorage.setItem(HEIGHT_MAP_IMPORT_RESOLUTION_KEY, String(clamped)); } catch { /* best-effort */ }
  };

  const handleFile = (file: File) => {
    const url = URL.createObjectURL(file);
    addMesh(url, file.name);
  };

  // Direct ask ("the 3d scene has a button to say import height map"): fetches a fresh sampled
  // grid straight from the SAME preview endpoint the 2D editor's own Height Map Lab/canvas grid
  // already use (`/api/height-layers/preview`), so an imported mesh reflects the layer's CURRENT
  // stack/blend mode at import time -- not a stale snapshot cached in the registry (see
  // `heightLayerRegistry.ts`'s own doc comment on why only the spec, not a sampled grid, lives
  // there). One-shot import (not "stays connected" like `DecalConfig.layerId`/`imageLayerId`) --
  // a displaced mesh is baked geometry, matching the ROADMAP's own "3D inspection" design (the 3D
  // editor just consumes a plain mesh, no bespoke live-height-field viewer).
  // BUG FIX (live catch: "i can click insert heightmap in the 3d editor and it seems like its
  // inserted but its somehow invisible"): `resolution` here is a FIXED cell count (96) spread
  // across the layer's own AUTHORING `bounds` -- harmless back when a fresh layer defaulted to a
  // 4000-unit bounds roughly matching real shape sizes, but that default is now 400,000 units
  // (direct ask: "make the height layer apply everywhere by default... make it 100x bigger"), so
  // 96 cells across it makes each cell ~4166 units wide -- FAR wider than a typical ~1000-unit
  // shape, which then falls entirely BETWEEN two adjacent grid vertices and comes back with zero
  // covered cells (a real, valid, but totally empty mesh -- no error, nothing visible). A first
  // attempt tried sampling once to LOCATE the content then refetching tighter, but that can't work
  // when the shape is smaller than even one coarse cell -- the first pass finds nothing to react
  // to. Fixed instead with `estimateSpecsBounds` (`heightMapImport.ts`): computes the content's
  // own bounding box ANALYTICALLY straight from `entry.specs` (every shape kind's footprint is
  // already known client-side, no sampling needed), padded 15%, and fetches directly against that
  // -- so the 96 cells always land ON the actual content regardless of how large the authoring
  // bounds are. Falls back to the authoring bounds only when nothing in `specs` is recognized
  // (`estimateSpecsBounds` returns `null` for an empty/unrecognized-only layer).
  const handleImportHeightMap = async (entryId: string) => {
    const entry = heightLayers.find(l => l.id === entryId);
    if (!entry) return;
    setImportError(null);
    setImportingId(entryId);
    try {
      const estimated = estimateSpecsBounds(entry.specs);
      let bounds = entry.bounds;
      if (estimated) {
        const padX = (estimated.maxX - estimated.minX) * 0.15 || 100;
        const padY = (estimated.maxY - estimated.minY) * 0.15 || 100;
        bounds = { minX: estimated.minX - padX, minY: estimated.minY - padY, maxX: estimated.maxX + padX, maxY: estimated.maxY + padY };
      }

      // Direct ask ("basically take the cross section... this way we maybe get around the
      // sampling all together"): a composite made ENTIRELY of Height Brush strokes skips grid
      // sampling altogether -- `/api/height-layers/sweep-mesh` builds an exact loft mesh straight
      // from each stroke's own centerline + profile function (`stroke_to_sweep_mesh`,
      // height_layer.py), avoiding the sawtoothed-silhouette artifact grid sampling produces along
      // a diagonal/curved stroke edge. Only when EVERY sub-layer is a stroke -- a mixed composite
      // (a stroke plus a preset, say) still needs the grid path below since sweep meshes for
      // different shape kinds aren't combined into one compositing model yet.
      const allStrokes = entry.specs.length > 0 && entry.specs.every(s => s.kind === 'stroke');
      if (allStrokes) {
        const res = await fetch('/api/height-layers/sweep-mesh', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          // Direct follow-up ask ("i realize that the 3d version does not yet respect the overlap
          // mode. is there an easy way to solve that?"): `blendMode` wasn't sent at all before --
          // every stroke's ring heights sampled only its own isolated field. See
          // `stroke_to_sweep_mesh`'s own `height_fn` doc comment (height_layer.py) for what this
          // does and does not fix.
          body: JSON.stringify({ layers: entry.specs, shapes: heightLayerShapesFullData, blendMode: entry.blendMode }),
        });
        const data = await res.json();
        if (data.error) { setImportError(data.error); return; }
        const strokeMeshes: { position: number[]; index: number[] }[] = data.meshes ?? [];
        if (strokeMeshes.length === 0 || strokeMeshes.every(m => m.position.length === 0)) {
          setImportError('Height map has no covered cells to import.'); return;
        }
        // Direct follow-up ask ("a functionality to bake strokes into single object?" -> "yes
        // automatic"): fold every stroke's own mesh into ONE real watertight solid via the same
        // CSG union machinery the 3D Editor's Boolean Ops panel already uses, instead of leaving
        // overlapping strokes as separate interpenetrating surface patches -- a single stroke
        // skips this (nothing to union).
        const merged = unionStrokeMeshes(strokeMeshes.filter(m => m.position.length > 0));
        const content = estimated ?? bounds;
        const geometryData = { position: rescalePositionsToTarget(merged.position, content), index: merged.index };
        addHeightMapMesh(geometryData, entry.name);
        return;
      }

      const res = await fetch('/api/height-layers/preview', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          layers: entry.specs, bounds, blendMode: entry.blendMode,
          resolution: importResolution, shapes: heightLayerShapesFullData,
        }),
      });
      const data = await res.json();
      if (data.error) { setImportError(data.error); return; }

      const geometryData = buildHeightMapGeometryData(data.heights, data.gridWidth, data.gridHeight, bounds);
      if (geometryData.position.length === 0) { setImportError('Height map has no covered cells to import.'); return; }
      addHeightMapMesh(geometryData, entry.name);
    } catch (e) {
      setImportError(String(e));
    } finally {
      setImportingId(null);
    }
  };

  if (variant === 'toolbar') {
    const fileInput = (
      <input ref={fileInputRef} type="file" accept=".glb,.gltf" style={{ display: 'none' }} data-testid="t3d-import-file"
        onChange={e => { const file = e.target.files?.[0]; if (file) handleFile(file); e.target.value = ''; }} />
    );
    return (
      <>
        <DropdownMenu trigger={<PanelButton look="icon" aria-label="Insert shape" data-testid="t3d-insert-shape"><TbBox /></PanelButton>}>
          {PRIMITIVES.map(p => (
            <DropdownMenuItem key={p.kind} onSelect={() => addPrimitive(p.kind)}>{p.label}</DropdownMenuItem>
          ))}
        </DropdownMenu>
        <Tip side="right" content={<TipText title="Import mesh">A glTF / GLB file.</TipText>}>
          <PanelButton look="icon" onClick={() => fileInputRef.current?.click()} aria-label="Import mesh" data-testid="t3d-import-mesh"><TbFileImport /></PanelButton>
        </Tip>
        <Tip side="right" content={<TipText title="Water surface" />}>
          <PanelButton look="icon" onClick={() => addWater()} aria-label="Water surface" data-testid="t3d-insert-water"><TbWaveSine /></PanelButton>
        </Tip>
        <Tip side="right" content={<TipText title="Image (2D)" />}>
          <PanelButton look="icon" onClick={() => addImage2D()} aria-label="Image (2D)" data-testid="t3d-insert-image"><TbPhoto /></PanelButton>
        </Tip>
        <Tip side="right" content={<TipText title="Blanket" />}>
          <PanelButton look="icon" onClick={() => addBlanket()} aria-label="Blanket" data-testid="t3d-insert-blanket"><TbSquareRoundedPlus /></PanelButton>
        </Tip>
        <DropdownMenu trigger={<PanelButton look="icon" disabled={heightLayers.length === 0} aria-label="Import height map" data-testid="t3d-import-heightmap">{importingId ? '…' : <TbMountain />}</PanelButton>}>
          {heightLayers.length === 0 ? (
            <DropdownMenuItem disabled>No Height Map layers in the 2D editor yet</DropdownMenuItem>
          ) : heightLayers.map(l => (
            <DropdownMenuItem key={l.id} onSelect={() => handleImportHeightMap(l.id)}>{l.name}</DropdownMenuItem>
          ))}
          {heightLayers.length > 0 && (
            <div style={{ display: 'flex', alignItems: 'center', gap: 4, padding: '4px 8px', fontSize: '0.72rem' }} onClick={e => e.stopPropagation()}>
              <span style={{ color: 'rgba(0,0,0,0.6)' }}>Precision</span>
              <input type="number" min={8} max={400} step={8} value={importResolution} onChange={e => setImportResolutionPersisted(Number(e.target.value))}
                style={{ width: '3.5rem', fontSize: '0.72rem', padding: '1px 4px' }} />
            </div>
          )}
        </DropdownMenu>
        <DropdownMenu trigger={<PanelButton look="icon" aria-label="Add light" data-testid="t3d-add-light"><TbBulb /></PanelButton>}>
          {LIGHT_KINDS.map(l => (
            <DropdownMenuItem key={l.kind} onSelect={() => addLight(l.kind)}>{l.label}</DropdownMenuItem>
          ))}
        </DropdownMenu>
        {importError && <span style={{ fontSize: '0.6rem', color: '#c00', textAlign: 'center', padding: '0 2px' }} title={importError}>!</span>}
        {fileInput}
      </>
    );
  }

  return (
    <div style={{ display: 'flex', flexWrap: 'wrap', gap: '0.5rem' }}>
      <DropdownMenu trigger={<Button size="sm" variant="primary">Insert Shape</Button>}>
        {PRIMITIVES.map(p => (
          <DropdownMenuItem key={p.kind} onSelect={() => addPrimitive(p.kind)}>{p.label}</DropdownMenuItem>
        ))}
      </DropdownMenu>
      <Button size="sm" variant="outline-primary" onClick={() => fileInputRef.current?.click()}>
        Import Mesh (glTF/GLB)
      </Button>
      <Button size="sm" variant="outline-primary" onClick={addWater}>
        Water Surface
      </Button>
      <Button size="sm" variant="outline-primary" onClick={addImage2D}>
        Image (2D)
      </Button>
      <Button size="sm" variant="outline-primary" onClick={addBlanket}>
        Blanket
      </Button>
      <DropdownMenu trigger={
        <Button size="sm" variant="outline-primary" disabled={heightLayers.length === 0}>
          {importingId ? 'Importing…' : 'Import Height Map'}
        </Button>
      }>
        {heightLayers.length === 0 ? (
          <DropdownMenuItem disabled>No Height Map layers in the 2D editor yet</DropdownMenuItem>
        ) : (
          heightLayers.map(l => (
            <DropdownMenuItem key={l.id} onSelect={() => handleImportHeightMap(l.id)}>{l.name}</DropdownMenuItem>
          ))
        )}
      </DropdownMenu>
      {/* Direct follow-up ask ("it would be nice to be able to adjust the precision when
          importing it"): the resolution `handleImportHeightMap` passes to the preview fetch --
          higher = finer mesh (more triangles), lower = coarser/cheaper. Persisted per-browser
          (not per-import), same "small setting the user tunes once and expects to stick" reasoning
          `floatingPanelStorage.ts`'s other localStorage-backed settings already use. */}
      <div style={{ display: 'flex', alignItems: 'center', gap: '4px', fontSize: '0.72rem' }} title="Import mesh resolution -- higher is finer detail, lower is faster/cheaper">
        <span style={{ color: 'rgba(0,0,0,0.6)' }}>Precision</span>
        <input type="number" min={8} max={400} step={8} value={importResolution}
          onChange={e => setImportResolutionPersisted(Number(e.target.value))}
          style={{ width: '3.5rem', fontSize: '0.72rem', padding: '1px 4px' }} />
      </div>
      {importError && (
        <span style={{ fontSize: '0.72rem', color: '#c00', alignSelf: 'center' }}>{importError}</span>
      )}
      <input
        ref={fileInputRef}
        type="file"
        accept=".glb,.gltf"
        style={{ display: 'none' }}
        onChange={e => {
          const file = e.target.files?.[0];
          if (file) handleFile(file);
          e.target.value = '';
        }}
      />
    </div>
  );
}
