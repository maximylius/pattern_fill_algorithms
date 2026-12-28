import * as THREE from 'three';

/** Deterministic pseudo-random value from an integer coordinate + seed -- same hash idea already
 *  used in `Scene/WaterSurface.tsx`'s GLSL `waterHash`, just plain JS here since this runs once on
 *  the CPU to build a texture, not per-vertex/fragment every frame. */
function hash2D(x: number, y: number, seed: number): number {
  const n = Math.sin(x * 127.1 + y * 311.7 + seed * 74.7) * 43758.5453123;
  return n - Math.floor(n);
}

/** Bilinearly-interpolated value noise at a fractional grid coordinate -- cheap and good enough for
 *  a "speckle" bump pattern; no need for real Perlin/simplex gradient noise here. */
function valueNoise(x: number, y: number, seed: number): number {
  const x0 = Math.floor(x);
  const y0 = Math.floor(y);
  const fx = x - x0;
  const fy = y - y0;
  const v00 = hash2D(x0, y0, seed);
  const v10 = hash2D(x0 + 1, y0, seed);
  const v01 = hash2D(x0, y0 + 1, seed);
  const v11 = hash2D(x0 + 1, y0 + 1, seed);
  const sx = fx * fx * (3 - 2 * fx); // smoothstep, avoids visible grid-aligned creases
  const sy = fy * fy * (3 - 2 * fy);
  const top = v00 + (v10 - v00) * sx;
  const bottom = v01 + (v11 - v01) * sx;
  return top + (bottom - top) * sy;
}

const BUMP_TEXTURE_SIZE = 256;

/** Builds a grayscale `CanvasTexture` for `MaterialProps.bumpMap` from three octaves of value noise
 *  (fine + medium + coarse) so the result reads as irregular speckle rather than one uniform blob
 *  size -- same "sum several differently-scaled/irregular components" idea `WaterSurface.tsx` uses
 *  for waves, just as a static 2D texture instead of an animated per-vertex shader (a bump map is
 *  cheap enough that pre-baking to a canvas, once per seed/scale change, is simpler than injecting
 *  a live noise function into the material's shader the way the water surface needs to). */
export function createBumpTexture(seed: number, scale: number): THREE.CanvasTexture {
  const canvas = document.createElement('canvas');
  canvas.width = BUMP_TEXTURE_SIZE;
  canvas.height = BUMP_TEXTURE_SIZE;
  const ctx = canvas.getContext('2d')!;
  const imageData = ctx.createImageData(BUMP_TEXTURE_SIZE, BUMP_TEXTURE_SIZE);
  const freq = Math.max(0.5, scale);

  for (let y = 0; y < BUMP_TEXTURE_SIZE; y++) {
    for (let x = 0; x < BUMP_TEXTURE_SIZE; x++) {
      const u = (x / BUMP_TEXTURE_SIZE) * freq;
      const v = (y / BUMP_TEXTURE_SIZE) * freq;
      const fine = valueNoise(u * 4, v * 4, seed);
      const medium = valueNoise(u * 1.7 + 31.1, v * 1.7 + 7.3, seed + 101);
      const coarse = valueNoise(u * 0.6 + 5.5, v * 0.6 + 91.2, seed + 202);
      const value = Math.max(0, Math.min(1, fine * 0.5 + medium * 0.3 + coarse * 0.2));
      const gray = Math.round(value * 255);
      const i = (y * BUMP_TEXTURE_SIZE + x) * 4;
      imageData.data[i] = gray;
      imageData.data[i + 1] = gray;
      imageData.data[i + 2] = gray;
      imageData.data[i + 3] = 255;
    }
  }

  ctx.putImageData(imageData, 0, 0);
  const texture = new THREE.CanvasTexture(canvas);
  texture.wrapS = texture.wrapT = THREE.RepeatWrapping;
  texture.needsUpdate = true;
  return texture;
}
