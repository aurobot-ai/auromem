/**
 * BM25 constants for the lexical side. Postgres' own ts_rank_cd ignores how common a word is,
 * so in a natural question "what", "did" and "the" weigh as much as the one word that matters.
 *
 * The inverse document frequency comes from the planner statistics that ANALYZE already keeps
 * for the tsvector column (most common lexemes), so it costs no extra table and no extra scan.
 * They are database-wide and approximate, which is all a ranking weight needs.
 */
export const BM25_K1 = 1.2;
export const BM25_B = 0.75;
/** Words present in more than this share of rows rank candidates but do not select them. */
export const COMMON_WORD = 0.05;
/** With only common words in the query, this many of the least common ones select candidates. */
export const MIN_SELECTIVE = 2;
