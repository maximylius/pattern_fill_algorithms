import { useEffect, useMemo, useRef } from 'react';
import { useFrame } from '@react-three/fiber';
import * as THREE from 'three';
import type { WebGLProgramParametersWithUniforms } from 'three';
import type { WaterObject } from '../types';

/** Fixed uniform-array sizes baked into the shader source at compile time -- changing wave/ripple
 *  COUNT at runtime is just a loop-bound uniform update (see `computeWater` below), no shader
 *  recompilation needed; these are only the upper bounds. Matches `store`'s own `MAX_RIPPLES` cap. */
const MAX_WAVES = 12;
const MAX_RIPPLES = 12;
const SEGMENTS = 96;

/** Real vertex-displaced Gerstner-wave geometry (not a flat plane with a fake normal map), grafted
 *  onto an ordinary `MeshStandardMaterial` via `onBeforeCompile` -- this is what makes the surface
 *  respond correctly to the scene's actual lights/shadows/`Environment` reflections through three's
 *  normal PBR pipeline, per your "need to actually create the 3D water to get the reflections
 *  right" note, rather than faking it with a static normal map on a flat surface.
 *
 * `waveCount` components are generated procedurally inside the shader from `seed` + each
 * component's index (direction/wavelength/amplitude/speed all vary per component via a hash), not
 * hand-authored per wave -- see `WaterWaveConfig`'s doc comment in types.ts for why. Impact-point
 * ripples are a second, independent additive term: an expanding, decaying Gaussian-ring pulse per
 * `WaterRipple`, not an infinite standing sine (reads as an actual traveling ripple from a drop,
 * not a repeating pattern). */
function injectWaterShader(shader: WebGLProgramParametersWithUniforms) {
  shader.uniforms.uWaterTime = { value: 0 };
  shader.uniforms.uWaterSeed = { value: 1 };
  shader.uniforms.uWaveCount = { value: 6 };
  shader.uniforms.uWaveAmplitude = { value: 0.25 };
  shader.uniforms.uWaveLength = { value: 15 };
  shader.uniforms.uWaveSpeed = { value: 1 };
  shader.uniforms.uWaveSteepness = { value: 0.5 };
  shader.uniforms.uWaveDirectionSpread = { value: 0.6 };
  shader.uniforms.uRippleCount = { value: 0 };
  shader.uniforms.uRipplePos = { value: Array.from({ length: MAX_RIPPLES }, () => new THREE.Vector2()) };
  shader.uniforms.uRippleStart = { value: new Array(MAX_RIPPLES).fill(-1000) };
  shader.uniforms.uRippleAmplitude = { value: new Array(MAX_RIPPLES).fill(0) };
  shader.uniforms.uRippleWavelength = { value: new Array(MAX_RIPPLES).fill(1) };
  shader.uniforms.uRippleSpeed = { value: new Array(MAX_RIPPLES).fill(1) };
  shader.uniforms.uRippleDecay = { value: new Array(MAX_RIPPLES).fill(1) };

  shader.vertexShader = shader.vertexShader.replace(
    '#include <common>',
    `#include <common>
    #define MAX_WAVES ${MAX_WAVES}
    #define MAX_RIPPLES ${MAX_RIPPLES}
    uniform float uWaterTime;
    uniform float uWaterSeed;
    uniform float uWaveCount;
    uniform float uWaveAmplitude;
    uniform float uWaveLength;
    uniform float uWaveSpeed;
    uniform float uWaveSteepness;
    uniform float uWaveDirectionSpread;
    uniform int uRippleCount;
    uniform vec2 uRipplePos[MAX_RIPPLES];
    uniform float uRippleStart[MAX_RIPPLES];
    uniform float uRippleAmplitude[MAX_RIPPLES];
    uniform float uRippleWavelength[MAX_RIPPLES];
    uniform float uRippleSpeed[MAX_RIPPLES];
    uniform float uRippleDecay[MAX_RIPPLES];

    float waterHash(float n) { return fract(sin(n) * 43758.5453123); }

    // Sums MAX_WAVES procedurally-generated Gerstner components plus every active ripple's
    // Gaussian-ring pulse. offset is the vertex displacement (xz Gerstner shift + y height from
    // both terms); slope is d(height)/d(x,z), used to build an analytic normal -- both evaluated
    // from the SAME (undisplaced) local x/z so the two call sites (normal, then position) agree.
    void computeWater(vec2 p, float t, out vec3 offset, out vec2 slope) {
      offset = vec3(0.0);
      slope = vec2(0.0);
      int n = int(uWaveCount);
      float qNorm = uWaveSteepness / max(1.0, uWaveCount);
      for (int i = 0; i < MAX_WAVES; i++) {
        if (i >= n) break;
        float fi = float(i);
        float baseAngle = (waterHash(uWaterSeed * 12.9898 + fi * 3.771) * 2.0 - 1.0) * 3.14159265 * uWaveDirectionSpread;
        vec2 dir = vec2(cos(baseAngle), sin(baseAngle));
        float wl = uWaveLength * mix(0.6, 1.4, waterHash(uWaterSeed * 7.233 + fi * 1.914));
        float w = 6.28318530718 / max(0.001, wl);
        float amp = uWaveAmplitude * mix(0.5, 1.0, waterHash(uWaterSeed * 3.411 + fi * 5.112)) * (1.0 - 0.5 * fi / max(1.0, uWaveCount));
        float spd = uWaveSpeed * mix(0.7, 1.3, waterHash(uWaterSeed * 9.113 + fi * 2.271));
        float phase = w * dot(dir, p) + spd * t * w;
        float c = cos(phase);
        float s = sin(phase);
        offset.x += qNorm * amp * dir.x * c;
        offset.z += qNorm * amp * dir.y * c;
        offset.y += amp * s;
        slope.x += -dir.x * w * amp * c;
        slope.y += -dir.y * w * amp * c;
      }

      int rn = uRippleCount;
      for (int j = 0; j < MAX_RIPPLES; j++) {
        if (j >= rn) break;
        float elapsed = t - uRippleStart[j];
        if (elapsed < 0.0 || elapsed > 20.0) continue;
        vec2 d = p - uRipplePos[j];
        float dist = length(d) + 0.0001;
        float freq = 6.28318530718 / max(0.001, uRippleWavelength[j]);
        float front = elapsed * uRippleSpeed[j];
        float ringWidth = uRippleWavelength[j] * 1.5;
        float ringMask = exp(-pow(dist - front, 2.0) / (2.0 * ringWidth * ringWidth));
        float env = uRippleAmplitude[j] * exp(-uRippleDecay[j] * elapsed) * ringMask;
        float ph = dist * freq - elapsed * uRippleSpeed[j] * freq;
        offset.y += env * sin(ph);
        float dhdd = env * freq * cos(ph);
        slope.x += dhdd * (d.x / dist);
        slope.y += dhdd * (d.y / dist);
      }
    }`,
  );

  shader.vertexShader = shader.vertexShader.replace(
    '#include <beginnormal_vertex>',
    `#include <beginnormal_vertex>
    { vec3 waterOffsetN; vec2 waterSlopeN; computeWater(position.xz, uWaterTime, waterOffsetN, waterSlopeN);
      objectNormal = normalize(vec3(-waterSlopeN.x, 1.0, -waterSlopeN.y)); }`,
  );

  shader.vertexShader = shader.vertexShader.replace(
    '#include <begin_vertex>',
    `#include <begin_vertex>
    { vec3 waterOffsetP; vec2 waterSlopeP; computeWater(position.xz, uWaterTime, waterOffsetP, waterSlopeP);
      transformed += waterOffsetP; }`,
  );
}

export default function WaterSurfaceMesh({
  object,
  castShadows,
}: {
  object: WaterObject;
  castShadows: boolean;
}) {
  const materialRef = useRef<THREE.MeshStandardMaterial | null>(null);
  const shaderRef = useRef<WebGLProgramParametersWithUniforms | null>(null);

  // Geometry is pre-rotated flat (local Y up, X/Z horizontal) so the shader can treat `position.xz`
  // as plain horizontal coordinates -- same "bake the rotation into the geometry" convention this
  // app already uses for its shadow-catcher ground plane.
  const geometry = useMemo(() => {
    const geo = new THREE.PlaneGeometry(object.wave.size, object.wave.size, SEGMENTS, SEGMENTS);
    geo.rotateX(-Math.PI / 2);
    return geo;
    // eslint-disable-next-line react-hooks/exhaustive-deps -- only `size` should trigger a geometry rebuild
  }, [object.wave.size]);

  const material = useMemo(() => {
    const mat = new THREE.MeshStandardMaterial({
      color: object.material.color,
      roughness: object.material.roughness,
      metalness: object.material.metalness,
      side: THREE.DoubleSide,
    });
    mat.onBeforeCompile = shader => {
      injectWaterShader(shader);
      shaderRef.current = shader;
    };
    // Uniform-array sizes are fixed at compile time -- nothing about wave/ripple COUNT ever
    // requires a new material instance, only geometry `size` does (handled by the `geometry` memo
    // above triggering a fresh mount of this whole component's parent key in practice).
    return mat;
  }, [object.material.color, object.material.roughness, object.material.metalness]);

  useEffect(() => () => { geometry.dispose(); material.dispose(); }, [geometry, material]);

  // Push wave-config changes onto the compiled shader's uniforms whenever they change (no
  // recompilation -- these are all plain float uniforms already declared at compile time).
  useEffect(() => {
    const s = shaderRef.current;
    if (!s) return;
    s.uniforms.uWaveCount.value = object.wave.waveCount;
    s.uniforms.uWaterSeed.value = object.wave.seed;
    s.uniforms.uWaveAmplitude.value = object.wave.amplitude;
    s.uniforms.uWaveLength.value = object.wave.wavelength;
    s.uniforms.uWaveSpeed.value = object.wave.speed;
    s.uniforms.uWaveSteepness.value = object.wave.steepness;
    s.uniforms.uWaveDirectionSpread.value = object.wave.directionSpread;
  }, [object.wave.waveCount, object.wave.seed, object.wave.amplitude, object.wave.wavelength, object.wave.speed, object.wave.steepness, object.wave.directionSpread]);

  // Same for the active ripple list -- padded/cleared slots beyond `ripples.length` just get a
  // `startTime` far in the future relative to `uWaterTime` so `elapsed < 0.0` skips them cheaply.
  useEffect(() => {
    const s = shaderRef.current;
    if (!s) return;
    s.uniforms.uRippleCount.value = Math.min(object.ripples.length, MAX_RIPPLES);
    object.ripples.slice(0, MAX_RIPPLES).forEach((r, i) => {
      (s.uniforms.uRipplePos.value[i] as THREE.Vector2).set(r.position[0], r.position[1]);
      s.uniforms.uRippleStart.value[i] = r.startTime;
      s.uniforms.uRippleAmplitude.value[i] = r.amplitude;
      s.uniforms.uRippleWavelength.value[i] = r.wavelength;
      s.uniforms.uRippleSpeed.value[i] = r.speed;
      s.uniforms.uRippleDecay.value[i] = r.decay;
    });
  }, [object.ripples]);

  useFrame(({ clock }) => {
    const s = shaderRef.current;
    if (!s) return;
    // `frozenAt` set = hold `uWaterTime` at that exact value instead of advancing off the live
    // clock -- since the whole wave/ripple system is a pure function of (seed, wave, ripples, t),
    // this is ALL "freeze" needs for a fully reproducible still surface.
    s.uniforms.uWaterTime.value = object.frozenAt ?? clock.elapsedTime;
  });

  return (
    <mesh geometry={geometry} material={material} ref={obj => { if (obj) (materialRef.current = obj.material as THREE.MeshStandardMaterial); }} castShadow={castShadows} receiveShadow={castShadows} />
  );
}
