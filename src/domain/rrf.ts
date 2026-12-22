/**
 * Reciprocal Rank Fusion constants shared by the SQL adapter and its tests.
 *
 * Salience weighs half a rank step at the head of the list, so it breaks ties
 * between equally relevant rows but never reorders two hits of the same ranking.
 */
export const RRF_K = 10;
/**
 * How much each list counts. Words miss every paraphrase, so they weigh less than meaning. Both
 * constants were chosen on half of LongMemEval-S and checked on the other half (docs/design.md).
 */
export const LEXICAL_WEIGHT = 0.7;
export const SALIENCE_WEIGHT = (1 / (RRF_K + 1) - 1 / (RRF_K + 2)) / 2;

export function rrfScore(lexicalRank: number | null, semanticRank: number | null, salience: number): number {
  const lexical = lexicalRank === null ? 0 : LEXICAL_WEIGHT / (RRF_K + lexicalRank);
  const semantic = semanticRank === null ? 0 : 1 / (RRF_K + semanticRank);
  return lexical + semantic + salience * SALIENCE_WEIGHT;
}
