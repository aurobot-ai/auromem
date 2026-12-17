/**
 * Recall latency on a synthetic corpus. Usage:
 *   AUROMEM_TEST_DATABASE_URL=... pnpm tsx bench/recall.ts [memories=50000]
 * Uses its own tenant and dimension-64 random vectors; reports p50/p95 of full recall calls.
 */
import { randomUUID } from 'node:crypto';
import pg from 'pg';
import { AuroMem } from '../src/core.js';
import type { Embedder } from '../src/adapters/embedder.js';

const url = process.env.AUROMEM_TEST_DATABASE_URL;
if (!url) throw new Error('set AUROMEM_TEST_DATABASE_URL');
const N = Number(process.argv[2] ?? 50_000);
const DIM = 64;
// Zipf-like vocabulary of 3000 words: a few very common, most rare, like real notes.
const WORDS = Array.from({ length: 3000 }, (_, i) => `w${i.toString(36)}x`);
const zipf = () => WORDS[Math.min(WORDS.length - 1, Math.floor(Math.exp(Math.random() * Math.log(WORDS.length))) - 1)]!;
const rnd = (n: number) => Math.floor(Math.random() * n);
const vec = () => { const v = Array.from({ length: DIM }, () => Math.random() - 0.5); const n = Math.hypot(...v); return v.map((x) => x / n); };
const embedder: Embedder = { dim: DIM, embed: async (t) => t.map(() => vec()) };

const pool = new pg.Pool({ connectionString: url, max: 8, options: '-c hnsw.iterative_scan=relaxed_order' });

const tenant = `bench-${randomUUID()}`;
const caller = { tenant, user: 'bench', grants: ['*'] };
const mem = new AuroMem({ pool, tsConfig: 'simple', embedder, maxDistance: 2 });

console.log(`seeding ${N} memories…`);
for (let i = 0; i < N; i += 5000) {
  const n = Math.min(5000, N - i);
  const gists = Array.from({ length: n }, (_, k) => `${Array.from({ length: 14 }, zipf).join(' ')} #${i + k}`);
  await pool.query(
    `insert into am_memories (tenant, scope, gist, content_hash, embedding)
     select $1, 'team/p' || (g % 20), x.gist, md5(x.gist), x.v::vector from unnest($2::text[], $3::text[]) with ordinality x(gist, v, g)`,
    [tenant, gists, gists.map(() => `[${vec().join(',')}]`)],
  );
}
await pool.query('analyze am_memories');
const times: number[] = [];
for (let i = 0; i < 200; i++) {
  const q = Array.from({ length: 3 }, zipf).join(' ');
  const t = performance.now();
  await mem.recall(caller, { query: q, scope: i % 2 ? 'team' : undefined, limit: 10 });
  times.push(performance.now() - t);
}
times.sort((a, b) => a - b);
const p = (x: number) => times[Math.floor(times.length * x)]!.toFixed(1);
console.log(`recall over ${N} memories: p50 ${p(0.5)} ms, p95 ${p(0.95)} ms, p99 ${p(0.99)} ms`);
if (!process.env.KEEP) await pool.query('delete from am_memories where tenant = $1', [tenant]);
await pool.end();
