/**
 * Runs against a real Postgres with pgvector: `docker compose up -d` and
 * AUROMEM_TEST_DATABASE_URL=postgres://auromem:changeme@127.0.0.1:55491/auromem pnpm test
 * Each run uses a fresh tenant, so it never touches other data.
 */
import { randomUUID } from 'node:crypto';
import { readFile } from 'node:fs/promises';
import pg from 'pg';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import type { Consolidator } from '../src/adapters/consolidator.js';
import type { Embedder } from '../src/adapters/embedder.js';
import { AuroMem } from '../src/core.js';
import { rrfScore } from '../src/domain/rrf.js';
import type { Caller } from '../src/domain/types.js';
import { migrate } from '../src/store/migrate.js';

const url = process.env.AUROMEM_TEST_DATABASE_URL;
const DIM = 64;

/** Deterministic bag-of-words embedder: shared words → close vectors. */
const fakeEmbedder: Embedder = {
  dim: DIM,
  maxDistance: 0.55,
  async embed(texts) {
    return texts.map((t) => {
      const v = new Array(DIM).fill(0);
      for (const w of t.toLowerCase().match(/\p{L}{3,}/gu) ?? []) {
        let h = 0;
        for (const ch of w) h = (h * 31 + ch.charCodeAt(0)) >>> 0;
        v[h % DIM] += 1;
      }
      const n = Math.hypot(...v) || 1;
      return v.map((x) => x / n);
    });
  },
};

const fakeConsolidator: Consolidator = {
  async distill({ episodes }) {
    return episodes.map((e) => ({ gist: `Lesson: ${e.content}`, kind: 'lesson' as const, subjects: ['notes'], supersedes: [] }));
  },
};

describe.skipIf(!url)('auromem on postgres', () => {
  let pool: pg.Pool;
  let mem: AuroMem;
  const tenant = `t-${randomUUID()}`;
  const ana: Caller = { tenant, user: 'ana', grants: ['*'] };
  const bob: Caller = { tenant, user: 'bob', grants: ['eng'] };
  const eve: Caller = { tenant, user: 'eve', grants: ['sales'] };

  beforeAll(async () => {
    pool = new pg.Pool({ connectionString: url });
    await migrate(pool, { dim: DIM, tsConfig: 'simple' });
    mem = new AuroMem({ pool, tsConfig: 'simple', embedder: fakeEmbedder, consolidator: fakeConsolidator });
  });
  afterAll(async () => {
    await pool.query('delete from am_laws where tenant = $1', [tenant]);
    await pool.query('update am_memories set superseded_by = null where tenant = $1', [tenant]);
    await pool.query('delete from am_memories where tenant = $1', [tenant]);
    await pool.query('delete from am_episodes where tenant = $1', [tenant]);
    await pool.end();
  });

  it('remembers, deduplicates and recalls with both signals', async () => {
    const a = await mem.remember(ana, { scope: 'eng/api', gist: 'The api talks to Postgres with raw pg and no ORM', kind: 'decision' });
    expect(a.status).toBe('created');
    const again = await mem.remember(ana, { scope: 'eng/api', gist: 'the API talks to postgres  with raw pg and no ORM' });
    expect(again).toMatchObject({ status: 'duplicate', id: a.id });
    await mem.remember(ana, { scope: 'eng/web', gist: 'The landing is built with Astro and deployed as static files' });
    const r = await mem.recall(ana, { query: 'which ORM does the api use with postgres' });
    expect(r.memories[0]?.id).toBe(a.id);
    expect(r.memories[0]?.matchedBy).toEqual(['lexical', 'semantic']);
  });

  it('respects grants and private visibility', async () => {
    await mem.remember(ana, { scope: 'sales', gist: 'Quarterly pricing review happens every March' });
    await mem.remember(bob, { scope: 'eng/api', gist: 'Bob private note about flaky integration tests', visibility: 'private' });
    // Bob may get distant neighbours of his own scope, never the sales one.
    expect((await mem.recall(bob, { query: 'pricing review March' })).memories.filter((m) => m.scope !== 'eng/api')).toEqual([]);
    expect((await mem.recall(eve, { query: 'pricing review March' })).memories).toHaveLength(1);
    expect((await mem.recall(ana, { query: 'flaky integration tests' })).memories).toHaveLength(0);
    expect((await mem.recall(bob, { query: 'flaky integration tests' })).memories).toHaveLength(1);
    await expect(mem.remember(eve, { scope: 'eng/api', gist: 'Eve should not write here at all' })).rejects.toThrow(/no access/);
  });

  it('supersedes bitemporally, time travels and restores', async () => {
    const old = await mem.remember(ana, { scope: 'eng/ops', gist: 'Production runs on a single Hetzner machine' });
    const before = new Date().toISOString();
    await new Promise((r) => setTimeout(r, 20));
    const neu = await mem.remember(ana, { scope: 'eng/ops', gist: 'Production runs on two machines behind a load balancer', supersedes: [old.id] });
    const now = await mem.recall(ana, { query: 'production machine', scope: 'eng/ops' });
    expect(now.memories.map((m) => m.id)).toEqual([neu.id]);
    const then = await mem.recall(ana, { query: 'production machine', scope: 'eng/ops', asOf: before });
    expect(then.memories.map((m) => m.id)).toEqual([old.id]);
    const why = await mem.explain(ana, neu.id);
    expect(why.replaced.map((m) => m.id)).toEqual([old.id]);
    await mem.restore(ana, old.id);
    expect((await mem.recall(ana, { query: 'production machine', scope: 'eng/ops' })).memories.map((m) => m.id)).toEqual([old.id]);
  });

  it('never swallows a changed fact: it is stored and the old one is pointed out', async () => {
    const tuesday = await mem.remember(ana, { scope: 'eng/win', gist: 'The weekly deploy window of the public api is Tuesday' });
    const gist = 'The weekly deploy window of the public api is Thursday';
    const thursday = await mem.remember(ana, { scope: 'eng/win', gist });
    expect(thursday.status).toBe('created');
    expect(thursday.similar.map((m) => m.id)).toEqual([tuesday.id]);
    const again = await mem.remember(ana, { scope: 'eng/win', gist, supersedes: [tuesday.id] });
    expect(again).toMatchObject({ status: 'duplicate', id: thursday.id });
    const live = await mem.recall(ana, { query: 'deploy window', scope: 'eng/win' });
    expect(live.memories.map((m) => m.id)).toEqual([thursday.id]);
  });

  it('does not reveal similar private memories of other people', async () => {
    await mem.remember(ana, { scope: 'eng/sim', gist: 'The reorganisation of the platform team starts in May', visibility: 'private' });
    const r = await mem.remember(bob, { scope: 'eng/sim', gist: 'The reorganisation of the platform team starts in June' });
    expect(r.similar).toEqual([]);
  });

  it('a rare word outranks common ones in lexical recall', async () => {
    const scope = 'eng/idf';
    for (let i = 0; i < 60; i++) await mem.remember(ana, { scope, gist: `What did we decide about the topic number ${i} for the team` });
    const rare = await mem.remember(ana, { scope, gist: 'Kubernetes was discarded because of its cost' });
    await pool.query('analyze am_memories');
    const r = await mem.recall(ana, { query: 'what did we decide about kubernetes for the team', scope, mode: 'lexical' });
    expect(r.memories[0]?.id).toBe(rare.id);
  });

  it('a popular memory does not outrank a more relevant one', async () => {
    const scope = 'eng/pop';
    const relevant = await mem.remember(ana, { scope, gist: 'Backups of the billing database run at midnight' });
    const popular = await mem.remember(ana, { scope, gist: 'Backups of the photo archive are kept by the design team in a drawer' });
    await pool.query('update am_memories set salience = case when id = $1 then 1 else 0 end where id = any($2::uuid[])', [popular.id, [popular.id, relevant.id]]);
    const r = await mem.recall(ana, { query: 'when do backups of the billing database run', scope });
    expect(r.memories.map((m) => m.id)).toEqual([relevant.id, popular.id]);
    // The driver returns bigint as text, and adding text to a number concatenates.
    expect(r.memories[0]!.score).toBeCloseTo(rrfScore(1, 1, 0), 4);
  });

  it('treats query punctuation as text, not as search syntax', async () => {
    for (const query of ["it's | & ! ( :* <-> '", '\\ " \' or -', '']) await expect(mem.recall(ana, { query })).resolves.toBeDefined();
  });

  it('finds codes, versions and file names by their words', async () => {
    const scope = 'eng/codes';
    const m = await mem.remember(ana, { scope, gist: 'Error E-417 is raised in src/pump.ts since v2.41.0' });
    for (const query of ['E-417', 'pump.ts', '2.41']) {
      expect((await mem.recall(ana, { query, scope, mode: 'lexical' })).memories.map((x) => x.id), query).toEqual([m.id]);
    }
  });

  it('notices a changed fact without embeddings', async () => {
    const words = new AuroMem({ pool, tsConfig: 'simple' });
    const old = await words.remember(ana, { scope: 'eng/nov', gist: 'The support phone opens at 8 every weekday' });
    const r = await words.remember(ana, { scope: 'eng/nov', gist: 'The support phone opens at 10 every weekday' });
    expect(r.similar).toMatchObject([{ id: old.id, distance: null }]);
    const other = await words.remember(ana, { scope: 'eng/nov', gist: 'The warehouse is in Porto and closes in August' });
    expect(other.similar).toEqual([]);
  });

  it('redacts before storing', async () => {
    const r = await mem.capture(ana, { scope: 'eng/api', content: 'Customer at ana@example.com reported the bug' });
    expect(r.redacted).toEqual({ email: 1 });
    const row = await pool.query('select content from am_episodes where id = $1', [r.id]);
    expect(row.rows[0].content).toBe('Customer at [email] reported the bug');
  });

  it('consolidates notes with provenance', async () => {
    const n = await mem.capture(ana, { scope: 'eng/ci', content: 'flaky e2e tests were caused by a shared database between workers' });
    const out = await mem.consolidate(ana, 'eng/ci');
    expect(out).toMatchObject({ notes: 1, created: 1 });
    const hit = (await mem.recall(ana, { query: 'flaky e2e shared database', scope: 'eng/ci' })).memories[0]!;
    expect((await mem.explain(ana, hit.id)).sources.map((s) => s.id)).toEqual([n.id]);
  });

  it('laws need a second person and govern descendant scopes', async () => {
    const law = await mem.proposeLaw(bob, { scope: 'eng', statement: 'Never commit directly to main, always through a pull request' });
    await expect(mem.decideLaw(bob, law.id, 'ratified')).rejects.toThrow(/someone other/);
    await mem.decideLaw(ana, law.id, 'ratified');
    const r = await mem.recall(bob, { query: 'can I commit to main', scope: 'eng/api' });
    expect(r.laws.map((l) => l.id)).toEqual([law.id]);
    expect((await mem.recall(eve, { query: 'commit to main' })).laws).toHaveLength(0);
  });

  it('reinforces once per hour and maps scopes', async () => {
    const m = await mem.remember(ana, { scope: 'eng/web', gist: 'Images on the landing are served as webp' });
    await pool.query("update am_memories set salience_at = now() - interval '2 hours' where id = $1", [m.id]);
    expect(await mem.reinforce(ana, [m.id])).toBe(1);
    expect(await mem.reinforce(ana, [m.id])).toBe(0);
    const map = await mem.map(ana, 'eng');
    expect(map.find((s) => s.scope === 'eng/web')?.memories).toBe(2);
  });

  it('forgets faded memories and erases a subject', async () => {
    const m = await mem.remember(ana, { scope: 'eng/web', gist: 'Temporary banner for the summer campaign', subjects: ['acme'] });
    await pool.query("update am_memories set created_at = now() - interval '400 days', salience_at = now() - interval '400 days' where id = $1", [m.id]);
    expect((await mem.forgetExpired(ana)).forgotten).toBeGreaterThanOrEqual(1);
    await mem.capture(ana, { scope: 'sales', content: 'Call with acme went well', subjects: ['acme'] });
    await expect(mem.eraseSubject(bob, 'acme')).rejects.toThrow(/\* grant/);
    expect(await mem.eraseSubject(ana, 'acme')).toEqual({ memories: 1, notes: 1 });
  });

  describe('security', () => {
    it('cannot supersede, reinforce or restore memories outside your grants', async () => {
      const shared = await mem.remember(ana, { scope: 'eng/sec', gist: 'Tenant wide note readable by sales too', visibility: 'tenant' });
      expect((await mem.recall(eve, { query: 'tenant wide note readable' })).memories.map((m) => m.id)).toContain(shared.id);
      await expect(mem.remember(eve, { scope: 'sales', gist: 'Sales tries to close an eng memory', supersedes: [shared.id] })).rejects.toThrow(/out of reach/);
      expect(await mem.reinforce(eve, [shared.id])).toBe(0);
      const v1 = await mem.remember(eve, { scope: 'sales', gist: 'Sales fact version one', visibility: 'tenant' });
      const v2 = await mem.remember(ana, { scope: 'eng/sec', gist: 'Eng replacement of a sales fact' });
      await pool.query('update am_memories set valid_to = now(), superseded_by = $1 where id = $2', [v2.id, v1.id]);
      await expect(mem.restore(eve, v1.id)).rejects.toThrow(/out of reach/);
    });

    it('consolidation never takes other people\'s private notes and keeps restrictions', async () => {
      await mem.capture(bob, { scope: 'eng/priv', content: 'Bob private: the staging password rotates monthly', visibility: 'private' });
      expect(await mem.consolidate(ana, 'eng/priv')).toMatchObject({ notes: 0 });
      expect(await mem.consolidate(bob, 'eng/priv')).toMatchObject({ notes: 1, created: 1 });
      expect((await mem.recall(ana, { query: 'staging password rotates', scope: 'eng/priv' })).memories).toHaveLength(0);
      expect((await mem.recall(bob, { query: 'staging password rotates', scope: 'eng/priv' })).memories).toHaveLength(1);
    });

    it('consolidation does not show the model memories its readers cannot see, nor closes them', async () => {
      const scope = 'eng/mix';
      const secret = await mem.remember(ana, { scope, gist: 'The platform budget will be cut to 90 thousand', visibility: 'private' });
      const shared = await mem.remember(ana, { scope, gist: 'The platform budget is reviewed in May' });
      const seen: Record<string, string[]> = {};
      const nosy = new AuroMem({
        pool,
        tsConfig: 'simple',
        embedder: fakeEmbedder,
        // Does the worst a model can do: copies all it reads and closes everything.
        consolidator: {
          async distill({ episodes, existing }) {
            seen[episodes.map((e) => e.content).join()] = existing.map((e) => e.id).sort();
            return [{ gist: `Copied: ${[...episodes.map((e) => e.content), ...existing.map((e) => e.gist)].join(' / ')}`, kind: 'fact', subjects: [], supersedes: existing.map((e) => e.id) }];
          },
        },
      });
      await nosy.capture(ana, { scope, content: 'platform budget for everyone', visibility: 'tenant' });
      await nosy.capture(ana, { scope, content: 'platform budget only for me', visibility: 'private' });
      expect(await nosy.consolidate(ana, scope)).toEqual({ notes: 2, created: 2, duplicates: 0 });
      expect(seen['platform budget for everyone']).toEqual([]);
      expect(seen['platform budget only for me']).toEqual(expect.arrayContaining([secret.id, shared.id]));
      const bobSees = (await mem.recall(bob, { query: 'platform budget', scope })).memories;
      expect(bobSees.map((m) => m.gist).join()).not.toContain('90 thousand');
      expect(bobSees.map((m) => m.id)).toContain(shared.id);
    });

    it('a duplicate of someone else\'s private memory is a new memory, not a leak', async () => {
      const mine = await mem.remember(ana, { scope: 'eng/dup', gist: 'Ana private thought about the roadmap', visibility: 'private' });
      const his = await mem.remember(bob, { scope: 'eng/dup', gist: 'Ana private thought about the roadmap' });
      expect(his.status).toBe('created');
      expect(his.id).not.toBe(mine.id);
    });

    it('map hides subjects of private memories and ungranted scopes', async () => {
      await mem.remember(ana, { scope: 'eng/map', gist: 'Secret project codename memo', subjects: ['codename-x'], visibility: 'private' });
      await mem.remember(ana, { scope: 'eng/map', gist: 'Public engineering memo for map', subjects: ['public'] });
      const bobMap = await mem.map(bob, 'eng/map');
      expect(bobMap[0]?.subjects).toEqual(['public']);
    });

    it('redacts subjects and queries, and checks law evidence', async () => {
      const r = await mem.remember(ana, { scope: 'eng/red', gist: 'Connection string lives in the vault', subjects: ['ops@example.com'] });
      expect((await mem.explain(ana, r.id)).memory.subjects).toEqual(['[email]']);
      const priv = await mem.remember(ana, { scope: 'eng/red', gist: 'Private evidence memory of ana', visibility: 'private' });
      await expect(mem.proposeLaw(bob, { scope: 'eng', statement: 'A law citing a memory bob cannot see', evidence: [priv.id] })).rejects.toThrow(/out of reach/);
    });
  });

  it('uses the vector index when the caller is scoped, instead of scanning the table', async () => {
    const other = `t-${randomUUID()}`;
    await pool.query(
      `insert into am_memories (tenant, scope, gist, content_hash, embedding)
       select $1, 'team/p' || (n % 20), 'row ' || n, md5(n::text), (select array_agg(random() - 0.5) from generate_series(1, ${DIM}) where n > 0)::vector
       from generate_series(1, 5000) n`,
      [other],
    );
    await pool.query('analyze am_memories');
    const plans: string[] = [];
    const spy = {
      query: async (sql: string, params: unknown[]) => {
        if (sql.includes('am_memories m')) plans.push((await pool.query(`explain ${sql}`, params)).rows.map((r) => r['QUERY PLAN']).join('\n'));
        return pool.query(sql, params);
      },
    } as unknown as pg.Pool;
    const scoped = new AuroMem({ pool: spy, tsConfig: 'simple', embedder: fakeEmbedder });
    try {
      await scoped.recall({ tenant: other, user: 'ana', grants: ['team'] }, { query: 'some question', scope: 'team', mode: 'semantic' });
      expect(plans.join()).toContain('am_memories_vec');
    } finally {
      await pool.query('delete from am_memories where tenant = $1', [other]);
    }
  }, 60_000);

  it('upgrades a 0.2.0 database without losing anything', async () => {
    const schema = `old_${randomUUID().slice(0, 8)}`;
    await pool.query(`create schema ${schema}`);
    const old = new pg.Pool({ connectionString: url, options: `-c search_path=${schema},public` });
    try {
      const init = await readFile(new URL('../migrations/001_init.sql', import.meta.url), 'utf8');
      await old.query(init.replaceAll('{{DIM}}', String(DIM)).replaceAll('{{TS}}', 'simple'));
      await old.query("insert into am_meta values ('dim', $1), ('ts', 'simple')", [String(DIM)]);
      await old.query("insert into am_memories (tenant, scope, gist, content_hash) values ($1, 'eng', 'Error E-417 is a hot motor', 'x')", [tenant]);
      await migrate(old, { dim: DIM, tsConfig: 'simple' });
      await migrate(old, { dim: DIM, tsConfig: 'simple' });
      const r = await new AuroMem({ pool: old, tsConfig: 'simple' }).recall(ana, { query: 'E-417' });
      expect(r.memories.map((m) => m.gist)).toEqual(['Error E-417 is a hot motor']);
    } finally {
      await old.end();
      await pool.query(`drop schema ${schema} cascade`);
    }
  });
});
