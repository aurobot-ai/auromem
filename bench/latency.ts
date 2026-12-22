/**
 * Recall latency on a synthetic corpus.
 *
 *   AUROMEM_BENCH_DATABASE_URL=postgres://… pnpm bench:latency [memories=50000]
 *
 * Text follows a Zipf distribution over 20,000 words, as natural language roughly does, and
 * queries are 8 words long, so they carry very common words too. Vectors are random (384
 * dimensions) and embedding the query is not timed: that depends on the model you choose.
 * Use a scratch database.
 */
import { randomUUID } from 'node:crypto';
import type { Embedder } from '../src/adapters/embedder.js';
import { AuroMem } from '../src/core.js';
import { migrate } from '../src/store/migrate.js';
import { openPool } from '../src/store/pool.js';

const url = process.env.AUROMEM_BENCH_DATABASE_URL;
if (!url) throw new Error('set AUROMEM_BENCH_DATABASE_URL to a scratch database');
const N = Number(process.argv[2] ?? 50_000);
const DIM = 384;
const CHUNK = 1000;
const WARMUP = 50;
const QUERIES = 300;
const WRITES = 200;

/** Seeded generator, so every run builds the same corpus and asks the same questions. */
let state = 42;
function random(): number {
  state = (state + 0x6d2b79f5) | 0;
  let t = Math.imul(state ^ (state >>> 15), 1 | state);
  t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
  return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
}
const VOCABULARY = 20_000;
const word = () => `w${Math.floor(VOCABULARY ** random()).toString(36)}x`;
const text = (n: number) => Array.from({ length: n }, word).join(' ');
function vector(): number[] {
  const v = Array.from({ length: DIM }, () => random() - 0.5);
  const norm = Math.hypot(...v);
  return v.map((x) => x / norm);
}

const embedder: Embedder = { dim: DIM, maxDistance: 2, embed: async (texts) => texts.map(vector) };
const pool = openPool(url, 4);
await migrate(pool, { dim: DIM, tsConfig: 'simple' });
const tenant = `latency-${randomUUID()}`;
const mem = new AuroMem({ pool, tsConfig: 'simple', embedder });

try {
  const starts = Array.from({ length: Math.ceil(N / CHUNK) }, (_, i) => i * CHUNK).values();
  await Promise.all(
    Array.from({ length: 4 }, async () => {
      for (const start of starts) {
        const gists = Array.from({ length: Math.min(CHUNK, N - start) }, (_, i) => `${text(20)} n${start + i}`);
        await pool.query(
          `insert into am_memories (tenant, scope, gist, content_hash, embedding)
           select $1, 'team/p' || (n % 20), g, md5(g), v::vector from unnest($2::text[], $3::text[]) with ordinality x(g, v, n)`,
          [tenant, gists, gists.map(() => `[${vector().map((x) => x.toFixed(5)).join(',')}]`)],
        );
      }
    }),
  );
  await pool.query('vacuum analyze am_memories');
  console.log(`${N} memories, ${QUERIES} queries of 8 words\n\n| mode | p50 | p95 | p99 |\n|---|---|---|---|`);
  for (const mode of ['lexical', 'semantic', 'hybrid'] as const) {
    const times: number[] = [];
    for (let i = 0; i < WARMUP + QUERIES; i++) {
      const query = text(8);
      const t0 = performance.now();
      await mem.recall({ tenant, user: 'bench', grants: ['*'] }, { query, scope: 'team', limit: 10, mode });
      if (i >= WARMUP) times.push(performance.now() - t0);
    }
    times.sort((a, b) => a - b);
    const p = (x: number) => `${times[Math.floor(times.length * x)]!.toFixed(1)} ms`;
    console.log(`| ${mode} | ${p(0.5)} | ${p(0.95)} | ${p(0.99)} |`);
  }
  // Writing compares the new memory with its scope, so its cost grows with the scope and not with the total.
  const writes: number[] = [];
  for (let i = 0; i < WARMUP + WRITES; i++) {
    const gist = text(20);
    const t0 = performance.now();
    await mem.remember({ tenant, user: 'bench', grants: ['*'] }, { scope: `team/p${i % 20}`, gist });
    if (i >= WARMUP) writes.push(performance.now() - t0);
  }
  writes.sort((a, b) => a - b);
  console.log(`| write (\`remember\`) | ${[0.5, 0.95, 0.99].map((p) => `${writes[Math.floor(writes.length * p)]!.toFixed(1)} ms`).join(' | ')} |`);
} finally {
  await pool.end();
}
