/**
 * Token budget packing: recall returns as many ranked hits as fit in the caller's
 * context budget instead of a fixed top-k. Tokens are estimated at ~4 chars each,
 * which is enough to keep an agent from flooding its own window.
 */
export function estimateTokens(text: string): number {
  return Math.ceil(text.length / 4);
}

export function packToBudget<T>(items: readonly T[], textOf: (item: T) => string, budgetTokens: number): T[] {
  const out: T[] = [];
  let used = 0;
  for (const item of items) {
    const cost = estimateTokens(textOf(item)) + 8;
    if (used + cost > budgetTokens && out.length > 0) break;
    out.push(item);
    used += cost;
  }
  return out;
}
