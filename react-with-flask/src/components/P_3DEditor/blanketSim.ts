import * as THREE from 'three';
import { MeshBVH, getTriangleHitPointInfo } from 'three-mesh-bvh';
import type { BlanketConfig, CsgGeometryData } from './types';

export interface BlanketCollider {
  geometry: THREE.BufferGeometry;
  matrixWorld: THREE.Matrix4;
}

const GRAVITY = 9.8;
const DT = 1 / 60;
const DAMPING = 0.985;

interface ClothConstraint {
  a: number;
  b: number;
  rest: number;
}

/** Builds (and caches directly on the geometry, matching three-mesh-bvh's own documented
 *  convention) a BVH for fast closest-point collision queries against a real scene mesh's actual
 *  triangles -- this is what makes "precise, per-mesh collision" (your explicit choice) tractable
 *  against arbitrary geometry instead of just bounding shapes. */
function ensureBVH(geometry: THREE.BufferGeometry): MeshBVH {
  const cached = (geometry as unknown as { boundsTree?: MeshBVH }).boundsTree;
  if (cached) return cached;
  const bvh = new MeshBVH(geometry);
  (geometry as unknown as { boundsTree?: MeshBVH }).boundsTree = bvh;
  return bvh;
}

/** One-shot Verlet-integrated mass-spring cloth simulation (Jakobsen-style relaxed distance
 *  constraints for stiffness -- the standard, simple, stable technique for this, not a stiff
 *  spring-force ODE that needs careful timestep tuning). Runs synchronously for `settleSteps`
 *  physics steps and returns the settled result baked into the blanket object's own LOCAL space
 *  (dividing back out `blanketMatrixWorld`), so it re-renders correctly through the exact same
 *  "geometry in local unit space, transform applied at render time" convention every other object
 *  in this app already uses -- moving/rotating the blanket afterward moves the drape with it,
 *  no re-simulation needed.
 *
 * Ground contact is the cuboid's own BOTTOM face (local Y = -0.5), treated as an infinite plane
 * PERPENDICULAR TO THE GRAVITY AXIS at that point -- "the opposite side is where the blanket would
 * land if no objects are in the way," per your description. Gravity direction itself follows
 * `config.gravityMode`: 'cuboid' (default) pulls along the box's own local -Y axis, so rotating the
 * placement box aims the drop direction anywhere, matching "one side is where it starts, the
 * opposite is where it lands" literally; 'world' always pulls real-world down regardless of the
 * box's tilt. */
export function simulateBlanketDrape(
  config: BlanketConfig,
  blanketMatrixWorld: THREE.Matrix4,
  colliders: BlanketCollider[],
): CsgGeometryData {
  const { mode, gravityMode, overhang, resolution, stiffness, settleSteps, thickness } = config;
  const halfExtent = mode === 'wideClipped' ? 0.5 * (1 + overhang * 2) : 0.5;
  const segs = Math.max(2, Math.min(80, Math.round(resolution)));
  const gridSize = segs + 1;
  const idx = (ix: number, iy: number) => iy * gridSize + ix;

  // --- Particle grid across the cuboid's TOP face (local Y = +0.5), generated in world space. ---
  const positions: THREE.Vector3[] = [];
  const prevPositions: THREE.Vector3[] = [];
  for (let iy = 0; iy < gridSize; iy++) {
    for (let ix = 0; ix < gridSize; ix++) {
      const u = -halfExtent + (ix / segs) * (halfExtent * 2);
      const v = -halfExtent + (iy / segs) * (halfExtent * 2);
      const world = new THREE.Vector3(u, 0.5, v).applyMatrix4(blanketMatrixWorld);
      positions.push(world.clone());
      prevPositions.push(world.clone());
    }
  }

  // --- Structural + shear constraints. ---
  const constraints: ClothConstraint[] = [];
  const addConstraint = (a: number, b: number) => constraints.push({ a, b, rest: positions[a].distanceTo(positions[b]) });
  for (let iy = 0; iy < gridSize; iy++) {
    for (let ix = 0; ix < gridSize; ix++) {
      if (ix < segs) addConstraint(idx(ix, iy), idx(ix + 1, iy));
      if (iy < segs) addConstraint(idx(ix, iy), idx(ix, iy + 1));
      if (ix < segs && iy < segs) {
        addConstraint(idx(ix, iy), idx(ix + 1, iy + 1));
        addConstraint(idx(ix + 1, iy), idx(ix, iy + 1));
      }
    }
  }

  // Gravity direction (world-space unit vector) and the ground plane it defines -- the plane
  // through the cuboid's bottom face, oriented perpendicular to whichever way is "down" here.
  const gravityDir = gravityMode === 'cuboid'
    ? new THREE.Vector3(0, -1, 0).transformDirection(blanketMatrixWorld).normalize()
    : new THREE.Vector3(0, -1, 0);
  const groundPoint = new THREE.Vector3(0, -0.5, 0).applyMatrix4(blanketMatrixWorld);
  const groundNormal = gravityDir.clone().negate(); // "up" relative to the drop direction

  const bvhColliders = colliders.map(c => ({
    bvh: ensureBVH(c.geometry),
    geometry: c.geometry,
    worldToLocal: new THREE.Matrix4().copy(c.matrixWorld).invert(),
    localToWorld: c.matrixWorld,
    normalMatrix: new THREE.Matrix3().getNormalMatrix(c.matrixWorld),
  }));

  const relaxIterations = Math.max(1, Math.round(stiffness));
  const gravityStep = gravityDir.clone().multiplyScalar(GRAVITY * DT * DT);
  // Cap how far any particle can move in one Verlet step, to the grid's own cell size. Prevents
  // BOTH failure modes found while debugging this: (1) tunneling -- an uncapped free-fall builds up
  // real speed over `settleSteps`, easily exceeding a thin collider's thickness in one step, landing
  // deep inside instead of catching the surface; (2) an outright explosion -- a large single-step
  // penetration correction yanks the spring network hard enough (via the very next relaxation pass)
  // to fling neighboring particles far outside the whole cuboid, confirmed happening on an
  // off-center, non-uniformly-scaled box collider before this cap existed. Standard technique for
  // both problems at once in this style of solver.
  const cellSize = constraints.length > 0 ? constraints[0].rest : 0.1;
  const maxStepDisplacement = Math.max(cellSize * 0.5, 0.001);
  const scratchLocalPoint = new THREE.Vector3();
  const scratchDelta = new THREE.Vector3();
  const scratchNormal = new THREE.Vector3();
  const scratchWorldPoint = new THREE.Vector3();
  const scratchVelocity = new THREE.Vector3();
  const hitInfo = { point: new THREE.Vector3(), distance: 0, faceIndex: -1 };

  for (let step = 0; step < settleSteps; step++) {
    // Verlet integration: implicit velocity from (current - previous), damped so the sheet
    // actually comes to rest within a finite step budget instead of jiggling indefinitely.
    for (let i = 0; i < positions.length; i++) {
      const p = positions[i];
      const prev = prevPositions[i];
      scratchVelocity.subVectors(p, prev).multiplyScalar(DAMPING).add(gravityStep);
      scratchVelocity.clampLength(0, maxStepDisplacement);
      prev.copy(p);
      p.add(scratchVelocity);
    }

    // Relaxed distance constraints (stiffness = iteration count -- more passes pulls particles
    // back toward their rest spacing harder, reading as a stiffer/less stretchy fabric).
    for (let iter = 0; iter < relaxIterations; iter++) {
      for (const c of constraints) {
        const a = positions[c.a];
        const b = positions[c.b];
        scratchDelta.subVectors(b, a);
        const dist = scratchDelta.length() || 0.0001;
        const diff = (dist - c.rest) / dist;
        scratchDelta.multiplyScalar(0.5 * diff);
        a.add(scratchDelta);
        b.sub(scratchDelta);
      }
    }

    // Collision against real scene geometry -- query each particle against each collider's BVH
    // in the COLLIDER's own local space (cheap per-point transform, avoids re-transforming whole
    // geometries every step), push out along the real surface normal at the closest triangle.
    //
    // Two real bugs fixed here, found by running this function standalone in Node against a
    // synthetic sphere (no browser needed -- pure three.js/three-mesh-bvh math) after you reported
    // the cloth ignoring every object:
    //  1. `closestPointToPoint`'s returned `distance` is in the COLLIDER's local space, not world
    //     space -- for any scaled object that's a different unit scale than `thickness` (a
    //     world-space value); comparing them directly meant the threshold almost never matched.
    //     Fixed by transforming the hit point to world space and gating on the real world distance.
    //  2. TUNNELING: a free-falling cloth builds up real speed over `settleSteps` (uncapped, no
    //     terminal velocity) -- by the time it reaches an object it can easily move further than
    //     `thickness` in a single step, landing DEEP inside the object instead of just past its
    //     surface. A plain "push out only if within `thickness` of the surface" check (what was
    //     here before) then does nothing forever: a particle sitting near an object's CENTER is far
    //     from any surface point, not within `thickness` of one, even though it's very much
    //     penetrating. Fixed with a proper signed inside/outside test (below) that always resolves
    //     penetration when inside, however deep, not just a near-miss margin when outside.
    for (let i = 0; i < positions.length; i++) {
      const p = positions[i];
      for (const cd of bvhColliders) {
        scratchLocalPoint.copy(p).applyMatrix4(cd.worldToLocal);
        const hit = cd.bvh.closestPointToPoint(scratchLocalPoint, hitInfo);
        if (!hit) continue;
        scratchWorldPoint.copy(hit.point).applyMatrix4(cd.localToWorld);
        const triInfo = getTriangleHitPointInfo(hit.point, cd.geometry, hit.faceIndex);
        scratchNormal.copy(triInfo.face.normal).applyMatrix3(cd.normalMatrix).normalize();
        // Signed distance from the surface along its own normal: negative = actually inside the
        // collider (however deep), positive-but-small = just outside, within the margin.
        const signedDistance = scratchDelta.subVectors(p, scratchWorldPoint).dot(scratchNormal);
        if (signedDistance >= thickness) continue;
        p.copy(scratchWorldPoint).addScaledVector(scratchNormal, thickness);
        // Kill this particle's implicit velocity at the moment of contact (set prev = corrected
        // position) rather than letting it carry through to next step. Without this, a particle
        // resting against an off-center collider's SIDE face (whose normal has a horizontal
        // component) keeps re-injecting the same outward push every single step for as long as
        // contact lasts, and with no friction/damping to dissipate it, that steadily ratchets the
        // whole connected sheet sideways over many steps -- confirmed happening (the entire cloth
        // drifting off the cuboid's own footprint) before this fix, on a translated collider.
        prevPositions[i].copy(p);
      }
      // Ground plane (the cuboid's own bottom face): clamp the particle's signed distance along
      // the "up" axis (opposite gravity) rather than a plain world-Y compare, since gravity -- and
      // so the ground plane's own orientation -- follows the cuboid's tilt in 'cuboid' mode.
      scratchDelta.subVectors(p, groundPoint);
      const distAboveGround = scratchDelta.dot(groundNormal);
      if (distAboveGround < thickness) {
        p.addScaledVector(groundNormal, thickness - distAboveGround);
      }
    }
  }

  // --- 'wideClipped': drop any triangle that settled outside the cuboid's own footprint. ---
  const blanketWorldToLocal = new THREE.Matrix4().copy(blanketMatrixWorld).invert();
  const localPositions = positions.map(p => p.clone().applyMatrix4(blanketWorldToLocal));

  const index: number[] = [];
  const insideFootprint = (li: THREE.Vector3) => Math.abs(li.x) <= 0.5 + 1e-4 && Math.abs(li.z) <= 0.5 + 1e-4;
  for (let iy = 0; iy < segs; iy++) {
    for (let ix = 0; ix < segs; ix++) {
      const a = idx(ix, iy);
      const b = idx(ix + 1, iy);
      const c = idx(ix, iy + 1);
      const d = idx(ix + 1, iy + 1);
      if (mode === 'wideClipped') {
        // Cull by triangle centroid rather than exact polygon clipping -- leaves a boundary
        // snapped to the grid resolution instead of a mathematically exact cut, a deliberate
        // simplification (real clipping would need to re-triangulate every boundary-straddling
        // cell, real complexity for a boundary you can already hide with enough resolution).
        const centroid1 = new THREE.Vector3().add(localPositions[a]).add(localPositions[b]).add(localPositions[c]).multiplyScalar(1 / 3);
        const centroid2 = new THREE.Vector3().add(localPositions[b]).add(localPositions[d]).add(localPositions[c]).multiplyScalar(1 / 3);
        if (insideFootprint(centroid1)) index.push(a, b, c);
        if (insideFootprint(centroid2)) index.push(b, d, c);
        continue;
      }
      index.push(a, b, c, b, d, c);
    }
  }

  const geometry = new THREE.BufferGeometry();
  geometry.setAttribute('position', new THREE.Float32BufferAttribute(localPositions.flatMap(p => [p.x, p.y, p.z]), 3));
  geometry.setIndex(index);
  geometry.computeVertexNormals();

  const positionArray = Array.from(geometry.getAttribute('position').array);
  const normalArray = Array.from(geometry.getAttribute('normal').array);
  return { position: positionArray, normal: normalArray, index };
}
