/**
 * Retrieval quality on LongMemEval-S (470 answerable questions, about 48 sessions each).
 *
 *   AUROMEM_BENCH_DATABASE_URL=postgres://… pnpm bench:longmemeval [model]
 *
 * Every question gets its own tenant with its whole history. Each user turn is one memory, and
 * the question goes through the public `recall` API, so what is measured is what an agent gets.
 * A session counts as retrieved when one of its turns is. Use a scratch database: it is migrated
 * with the model's dimension and its bench tenants are replaced on every run.
 */
import { DEFAULT_LOCAL_MODEL, localModel } from '../src/adapters/localEmbedder.js';
import { toPgVector } from '../src/adapters/embedder.js';
import { AuroMem } from '../src/core.js';
import { migrate } from '../src/store/migrate.js';
import { openPool } from '../src/store/pool.js';
import { embeddings, loadQuestions, type Question, userTurns } from './lib/longmemeval.js';

const url = process.env.AUROMEM_BENCH_DATABASE_URL;
if (!url) throw new Error('set AUROMEM_BENCH_DATABASE_URL to a scratch database');
const model = process.argv[2] ?? DEFAULT_LOCAL_MODEL;
const { dim, maxDistance } = localModel(model);
const WORKERS = 4;
const MODES = ['lexical', 'semantic', 'hybrid'] as const;

const questions = await loadQuestions();
const vectorOf = await embeddings(model, questions);
const pool = openPool(url, WORKERS);
// KEEP=1 reuses the memories of the last run: right for ranking changes, wrong for a new model.
const keep = Boolean(process.env.KEEP);
if (!keep) {
  // Emptied first, so that the migration does not build a vector index only to drop it.
  const { rows } = await pool.query("select to_regclass('am_memories') is not null as present");
  if (rows[0].present) await pool.query("delete from am_memories where tenant like 'lme-%'");
  await migrate(pool, { dim, tsConfig: 'simple' });
}
const mem = new AuroMem({ pool, tsConfig: 'simple', embedder: { dim, maxDistance, embed: async (texts) => texts.map((t) => Array.from(vectorOf('query', t))) } });

async function inParallel<T>(items: readonly T[], work: (item: T) => Promise<void>): Promise<void> {
  const queue = items.values();
  await Promise.all(Array.from({ length: WORKERS }, async () => { for (const item of queue) await work(item); }));
}

const tenantOf = (q: Question) => `lme-${q.question_id}`;

async function seed(): Promise<void> {
  // Each question only searches its own few hundred rows, so an exact scan is what Postgres picks:
  // the HNSW index would only slow the load down.
  await pool.query('drop index if exists am_memories_vec');
  await inParallel(questions, async (q) => {
    const turns = [...new Map(userTurns(q).map((t) => [`${t.session}\n${t.text}`, t])).values()];
    await pool.query(
      `insert into am_memories (tenant, scope, gist, subjects, content_hash, embedding)
       select $1, 'chat', gist, array[session], md5(session || gist), v::vector from unnest($2::text[], $3::text[], $4::text[]) x(gist, session, v)`,
      [tenantOf(q), turns.map((t) => t.text), turns.map((t) => t.session), turns.map((t) => toPgVector(Array.from(vectorOf('document', t.text))))],
    );
  });
  await pool.query('analyze am_memories');
}

interface Score { any5: number; all5: number; any10: number; all10: number; mrr: number; ms: number }

async function evaluate(q: Question, mode: (typeof MODES)[number]): Promise<Score> {
  const t0 = performance.now();
  const { memories } = await mem.recall({ tenant: tenantOf(q), user: 'bench', grants: ['*'] }, { query: q.question, scope: 'chat', limit: 50, mode });
  const ms = performance.now() - t0;
  const sessions = [...new Set(memories.map((m) => m.subjects[0]!))];
  const gold = [...new Set(q.answer_session_ids)];
  const ranks = gold.map((g) => sessions.indexOf(g)).map((i) => (i < 0 ? Infinity : i + 1));
  const any = (k: number) => Number(ranks.some((r) => r <= k));
  const all = (k: number) => Number(ranks.every((r) => r <= k));
  return { any5: any(5), all5: all(5), any10: any(10), all10: all(10), mrr: 1 / Math.min(...ranks), ms };
}

const mean = (xs: number[]) => xs.reduce((a, b) => a + b, 0) / xs.length;
const pct = (xs: number[]) => (mean(xs) * 100).toFixed(1);

if (!keep) await seed();

console.log(`LongMemEval-S, ${questions.length} questions, ${model}\n`);
console.log('| mode | recall_any@5 | recall_all@5 | recall_any@10 | recall_all@10 | MRR |\n|---|---|---|---|---|---|');
const byType = new Map<string, Score[]>();
for (const mode of MODES) {
  const scores: Score[] = [];
  await inParallel(questions, async (q) => {
    const s = await evaluate(q, mode);
    scores.push(s);
    if (mode === 'hybrid') byType.set(q.question_type, [...(byType.get(q.question_type) ?? []), s]);
  });
  console.log(`| ${mode} | ${pct(scores.map((s) => s.any5))} | ${pct(scores.map((s) => s.all5))} | ${pct(scores.map((s) => s.any10))} | ${pct(scores.map((s) => s.all10))} | ${mean(scores.map((s) => s.mrr)).toFixed(3)} |`);
}
console.log('\n| hybrid, by question type | n | recall_any@5 | recall_all@5 |\n|---|---|---|---|');
for (const [type, s] of [...byType].sort()) console.log(`| ${type} | ${s.length} | ${pct(s.map((x) => x.any5))} | ${pct(s.map((x) => x.all5))} |`);
await pool.end();
