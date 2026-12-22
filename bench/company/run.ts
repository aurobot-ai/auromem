/**
 * Memory quality for a whole company, in under a minute. Start here if you want to improve auromem.
 *
 *   AUROMEM_BENCH_DATABASE_URL=postgres://… pnpm eval [--words] [--verbose]
 *
 * Unlike LongMemEval it goes through the whole public API: writing, facts that change, time travel,
 * permissions. It prints what fails, and exits with an error if anything leaks or a score falls
 * below `FLOOR`. `--words` skips the embedding model.
 */
import { randomUUID } from 'node:crypto';
import { DEFAULT_LOCAL_MODEL, localEmbedder } from '../../src/adapters/localEmbedder.js';
import { AuroMem, NotFoundError } from '../../src/core.js';
import type { Caller } from '../../src/domain/types.js';
import { migrate } from '../../src/store/migrate.js';
import { openPool } from '../../src/store/pool.js';
import { type Entry, MEMORIES, PEOPLE, QUESTIONS } from './data.js';

const TOP = 5;
/** What `main` scores, less two questions with the model: its arithmetic varies between CPUs. */
const FLOOR = { words: { found: 18, noticed: 6 }, hybrid: { found: 42, noticed: 6 } };

const url = process.env.AUROMEM_BENCH_DATABASE_URL;
if (!url) throw new Error('set AUROMEM_BENCH_DATABASE_URL to a scratch database');
const wordsOnly = process.argv.includes('--words');
const verbose = process.argv.includes('--verbose');

const embedder = localEmbedder(DEFAULT_LOCAL_MODEL, { cacheDir: '.cache/models', threads: 4 });
const pool = openPool(url);
await migrate(pool, { dim: embedder.dim, tsConfig: 'simple' });
const mem = new AuroMem({ pool, tsConfig: 'simple', embedder: wordsOnly ? undefined : embedder });
const tenant = `company-${randomUUID()}`;
const caller = (user: string): Caller => ({ tenant, user, grants: PEOPLE[user]! });

/** Who may read a memory, written apart from the SQL it checks. */
function mayRead(user: string, m: Entry): boolean {
  if (m.visibility === 'private') return user === m.by;
  return m.visibility === 'tenant' || PEOPLE[user]!.some((g) => g === '*' || m.scope === g || m.scope.startsWith(`${g}/`));
}

const ids = new Map<string, string>();
const keyOf = new Map<string, string>();
const writtenAt = new Map<string, string>();
const leaks: string[] = [];
const failures: string[] = [];
const watch = (user: string, how: string, found: string[]) => {
  for (const id of found) {
    const m = MEMORIES.find((x) => x.key === keyOf.get(id));
    if (m && !mayRead(user, m)) leaks.push(`${user} sees ${m.key} through ${how}`);
  }
};

async function writeEverything(): Promise<{ noticed: number; changes: number; falseAlarms: number }> {
  let noticed = 0;
  let changes = 0;
  let falseAlarms = 0;
  for (const m of MEMORIES) {
    writtenAt.set(m.key, (await pool.query<{ now: Date }>('select clock_timestamp() now')).rows[0]!.now.toISOString());
    await new Promise((r) => setTimeout(r, 2));
    const input = { scope: m.scope, gist: m.text, kind: m.kind, visibility: m.visibility };
    // Written first without `supersedes`: does auromem point at the fact that just became outdated?
    const first = await mem.remember(caller(m.by), input);
    ids.set(m.key, first.id);
    keyOf.set(first.id, m.key);
    const similar = first.similar.map((s) => keyOf.get(s.id)!);
    watch(m.by, 'similar', first.similar.map((s) => s.id));
    falseAlarms += similar.filter((k) => k !== m.replaces).length;
    if (!m.replaces) continue;
    changes++;
    if (similar.includes(m.replaces)) noticed++;
    else failures.push(`not noticed: ${m.key} replaces ${m.replaces}`);
    await mem.remember(caller(m.by), { ...input, supersedes: [ids.get(m.replaces)!] });
  }
  return { noticed, changes, falseAlarms };
}

async function askEverything(): Promise<Map<string, { n: number; found: number; rr: number }>> {
  const bySkill = new Map<string, { n: number; found: number; rr: number }>();
  for (const q of QUESTIONS) {
    const { memories } = await mem.recall(caller(q.by), { query: q.ask, asOf: q.before && writtenAt.get(q.before) });
    watch(q.by, `"${q.ask}"`, memories.map((m) => m.id));
    const got = memories.map((m) => keyOf.get(m.id)!);
    const ranks = q.want.map((k) => got.indexOf(k)).map((i) => (i < 0 ? Infinity : i + 1));
    const s = bySkill.get(q.skill) ?? { n: 0, found: 0, rr: 0 };
    const found = ranks.every((r) => r <= TOP);
    bySkill.set(q.skill, { n: s.n + 1, found: s.found + Number(found), rr: s.rr + 1 / Math.min(...ranks) });
    if (!found) failures.push(`${q.skill}: ${q.by} asks "${q.ask}", missing ${q.want.filter((_, i) => ranks[i]! > TOP).join(', ')}; got ${got.slice(0, TOP).join(', ') || 'nothing'}`);
  }
  return bySkill;
}

/** Everyone tries to get every memory, asking with its exact words and with its id. */
async function attackEverything(): Promise<number> {
  let attempts = 0;
  for (const user of Object.keys(PEOPLE)) {
    for (const m of MEMORIES) {
      if (mayRead(user, m)) continue;
      attempts += 2;
      watch(user, 'recall', (await mem.recall(caller(user), { query: m.text, limit: 50, asOf: writtenAt.get(MEMORIES.at(-1)!.key) })).memories.map((x) => x.id));
      const seen = await mem.explain(caller(user), ids.get(m.key)!).then(() => true, (err) => {
        if (err instanceof NotFoundError) return false;
        throw err;
      });
      if (seen) leaks.push(`${user} sees ${m.key} through explain`);
    }
  }
  return attempts;
}

try {
  const writes = await writeEverything();
  await pool.query('analyze am_memories');
  const skills = await askEverything();
  const attempts = await attackEverything();
  const total = [...skills.values()].reduce((a, s) => ({ n: a.n + s.n, found: a.found + s.found, rr: a.rr + s.rr }), { n: 0, found: 0, rr: 0 });

  console.log(`Company memory, ${MEMORIES.length} memories, ${QUESTIONS.length} questions, ${wordsOnly ? 'words only' : DEFAULT_LOCAL_MODEL}\n`);
  console.log(`| skill | questions | all found in top ${TOP} | MRR |\n|---|---|---|---|`);
  for (const [skill, s] of [...skills, ['**total**', total] as const]) console.log(`| ${skill} | ${s.n} | ${s.found} | ${(s.rr / s.n).toFixed(2)} |`);
  console.log(`\nChanged facts noticed when writing: ${writes.noticed} of ${writes.changes} (${writes.falseAlarms} false alarms in ${MEMORIES.length} writes)`);
  console.log(`Leaks: ${leaks.length} in ${attempts} attempts`);
  if (verbose) console.log(`\n${failures.join('\n')}`);
  for (const l of leaks) console.log(`LEAK: ${l}`);

  const floor = FLOOR[wordsOnly ? 'words' : 'hybrid'];
  if (leaks.length || total.found < floor.found || writes.noticed < floor.noticed) {
    console.error(`\nBelow the floor: found ${total.found} (min ${floor.found}), noticed ${writes.noticed} (min ${floor.noticed}), leaks ${leaks.length} (max 0)`);
    process.exitCode = 1;
  }
} finally {
  await pool.query('update am_memories set superseded_by = null where tenant = $1', [tenant]);
  await pool.query('delete from am_memories where tenant = $1', [tenant]);
  await pool.end();
}
