import pg from 'pg';

/**
 * Pool with the pgvector settings recall relies on: `iterative_scan` (pgvector >= 0.8) keeps
 * walking the graph until the permission filters leave enough rows, and a wider `ef_search`
 * trades a little time for better neighbours.
 */
export function openPool(connectionString: string, max = 8): pg.Pool {
  return new pg.Pool({ connectionString, max, options: '-c hnsw.iterative_scan=relaxed_order -c hnsw.ef_search=100' });
}
