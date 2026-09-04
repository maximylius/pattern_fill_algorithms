import type { GlyphVariant, ParamRandomization } from '../../types';

/** Deterministic seeded PRNG (mulberry32) shared by the font layer's own re-roll and the text
 *  tool's per-selection re-roll (FONT_CREATOR.md §16/§17: "the same font configuration + same
 *  text + same random seed should produce the same result" -- no uncontrolled Math.random() calls
 *  in the rendering pipeline). One `RngState` instance advances deterministically per draw call;
 *  callers create a fresh one from a seed whenever they need a reproducible sequence. */
export type RngState = { state: number };

export function makeRng(seed: number): RngState {
  return { state: seed >>> 0 };
}

function nextFloat(rng: RngState): number {
  rng.state = (rng.state + 0x6d2b79f5) >>> 0;
  let t = rng.state;
  t = Math.imul(t ^ (t >>> 15), t | 1);
  t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
  return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
}

/** Resolve a randomizable parameter: base value, or a uniform draw in [min, max] if the param's
 *  randomization bag is enabled. Structured so gaussian/triangular/fixed distributions (§16) can
 *  be added later without changing call sites -- only this switch grows. */
export function resolveRandomized(base: number, config: ParamRandomization | undefined, rng: RngState): number {
  if (!config?.enabled) return base;
  const t = nextFloat(rng);
  switch (config.distribution) {
    case 'uniform':
    default:
      return config.min + t * (config.max - config.min);
  }
}

/** Mathematical weighted selection (no materialized "bag" array, per §7's explicit instruction).
 *  Returns null for an empty variant list. */
export function selectWeightedVariant(variants: GlyphVariant[], rng: RngState): GlyphVariant | null {
  if (variants.length === 0) return null;
  const totalWeight = variants.reduce((sum, v) => sum + Math.max(0, v.weight), 0);
  if (totalWeight <= 0) return variants[0];
  const t = nextFloat(rng) * totalWeight;
  let cumulative = 0;
  for (const v of variants) {
    cumulative += Math.max(0, v.weight);
    if (t < cumulative) return v;
  }
  return variants[variants.length - 1];
}
