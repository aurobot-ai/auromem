/**
 * Reciprocal Rank Fusion constants shared by the SQL adapter and its tests.
 *
 * Salience weighs half a rank step at the head of the list, so it breaks ties
 * between equally relevant rows but never reorders two hits of the same ranking.
 */
export const RRF_K = 60;
export const SALIENCE_WEIGHT = (1 / (RRF_K + 1) - 1 / (RRF_K + 2)) / 2;

export function rrfScore(ranks: readonly (number | null)[], salience: number): number {
  let score = 0;
  for (const rank of ranks) if (rank !== null) score += 1 / (RRF_K + rank);
  return score + salience * SALIENCE_WEIGHT;
}
