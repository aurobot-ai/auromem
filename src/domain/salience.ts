/**
 * Salience: how much a memory weighs, and how it fades on its own.
 *
 * Exponential decay with a configurable half-life plus a Hebbian boost on real use.
 * The checkpoint (`salienceAt`) makes the math idempotent: applying decay twice for
 * the same instant gives the same value. The SQL adapter mirrors `decayed` exactly.
 */

export const HALF_LIFE_DAYS = 90;
export const REINFORCE_BOOST = 0.05;
/** One reinforcement per memory per hour at most, so loops cannot inflate a memory. */
export const REINFORCE_COOLDOWN_MS = 60 * 60 * 1000;
const MS_PER_DAY = 86_400_000;

export function decayed(salience: number, salienceAt: number, at: number, halfLifeDays = HALF_LIFE_DAYS): number {
  if (at <= salienceAt) return salience;
  return salience * 0.5 ** ((at - salienceAt) / MS_PER_DAY / halfLifeDays);
}

/** Decay first, then boost: boosting before decay would make a memory used once immortal. */
export function reinforced(salience: number, salienceAt: number, at: number, boost = REINFORCE_BOOST): number {
  return Math.min(1, decayed(salience, salienceAt, at) + boost);
}

export function canReinforce(salienceAt: number, at: number): boolean {
  return at - salienceAt >= REINFORCE_COOLDOWN_MS;
}
