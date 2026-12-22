import { createHash } from 'node:crypto';
import type pg from 'pg';
import type { Consolidator } from './adapters/consolidator.js';
import { type Embedder, toPgVector } from './adapters/embedder.js';
import { packToBudget } from './domain/budget.js';
import { BM25_B, BM25_K1, COMMON_WORD, MIN_SELECTIVE } from './domain/bm25.js';
import { redact } from './domain/redaction.js';
import { rrfScore } from './domain/rrf.js';
import { HALF_LIFE_DAYS, REINFORCE_BOOST, REINFORCE_COOLDOWN_MS } from './domain/salience.js';
import { assertAccess, assertScope, ScopeError } from './domain/scope.js';
import type { Caller, Hit, Law, Memory, MemoryKind, Visibility } from './domain/types.js';

/**
 * Memories closer than this are shown to the writer as possibly the same or a changed fact. They
 * are never merged on their own: "deploys on Tuesday" and "deploys on Thursday" are closer to each
 * other than most paraphrases, so distance cannot tell a repeated idea from a changed one.
 */
const SIMILAR_DISTANCE = 0.2;
/**
 * Share of words in common that also makes two memories similar. A changed fact keeps most of its
 * sentence, and this tells it apart better than distance does. It works without embeddings too.
 */
const SIMILAR_OVERLAP = 0.35;
const SIMILAR_MAX = 3;
const CANDIDATES = 40;
/** Used when the embedder does not bring its own `maxDistance`. */
const MAX_DISTANCE = 0.75;
const FORGET_BELOW = 0.05;
const FORGET_GRACE_DAYS = 30;

export class NotFoundError extends Error {}

export interface AuroMemOptions {
  pool: pg.Pool;
  tsConfig: string;
  embedder?: Embedder;
  consolidator?: Consolidator;
  /** A law needs someone other than its proposer to ratify it. */
  allowSelfRatify?: boolean;
  /** Cosine distance cut-off for semantic matches. Defaults to the embedder's own, else 0.75. */
  maxDistance?: number;
}

export interface RecallInput {
  query: string;
  scope?: string;
  subjects?: string[];
  /** Read memory as it was at this instant (ISO date). */
  asOf?: string;
  /** Context budget in tokens; hits are packed until it is spent. */
  budgetTokens?: number;
  limit?: number;
  /** Only memories with one of these visibilities. */
  visibility?: Visibility[];
  /** Which signals to use. `hybrid` (default) is the right one outside of experiments. */
  mode?: 'hybrid' | 'lexical' | 'semantic';
}

export interface RememberInput {
  scope: string;
  gist: string;
  kind?: MemoryKind;
  subjects?: string[];
  visibility?: Visibility;
  supersedes?: string[];
  sourceEpisodes?: string[];
}

export interface SimilarMemory {
  id: string;
  gist: string;
  /** Cosine distance, null without embeddings. */
  distance: number | null;
  /** Share of words in common, 0 to 1. */
  overlap: number;
}

export interface RememberResult {
  status: 'created' | 'duplicate';
  id: string;
  redacted: Record<string, number>;
  /** Live memories so close to this one that it may repeat or contradict them. */
  similar: SimilarMemory[];
}

const EFF_SALIENCE = `(m.salience * power(0.5, greatest(0, extract(epoch from now() - m.salience_at)) / 86400 / ${HALF_LIFE_DAYS}))`;

/** Everything but the vector and the tsvector, which are large and nobody reads. */
const COLUMNS = ['id', 'scope', 'kind', 'gist', 'subjects', 'visibility', 'author', 'salience', 'valid_from', 'valid_to', 'superseded_by', 'source_episodes', 'created_at']
  .map((c) => `m.${c}`)
  .join(', ');

/**
 * Prefixes use `^@` and not `left()` on purpose: the planner can estimate it. With an opaque
 * expression it expects almost no rows and scans the whole table instead of the HNSW index.
 */
const GRANTED = `('*' = any($3::text[])
       or exists (select 1 from unnest($3::text[]) g where m.scope = g or m.scope ^@ (g || '/')))`;

/**
 * Read filter. Params: $1 tenant, $2 user, $3 grants. Tenant-wide memories are readable
 * by everyone in the tenant; private ones only by their author.
 */
const ACCESS = `m.tenant = $1 and (m.visibility = 'tenant' or ${GRANTED}) and (m.visibility <> 'private' or m.author = $2)`;

/** Write filter: a grant on the row's own scope is always required, whatever its visibility. */
const WRITE_ACCESS = `m.tenant = $1 and ${GRANTED} and (m.visibility <> 'private' or m.author = $2)`;

/** From the widest audience to the narrowest. */
const VISIBILITIES: Visibility[] = ['tenant', 'scope', 'private'];

const MAX_SUBJECTS = 6;

/** Subjects are short tags; they are redacted like everything else that gets stored. */
function cleanSubjects(subjects: string[] | undefined): string[] {
  return [...new Set((subjects ?? []).map((s) => redact(s.trim().toLowerCase()).text.slice(0, 40)).filter(Boolean))].slice(0, MAX_SUBJECTS);
}

function hashGist(gist: string): string {
  return createHash('sha256').update(gist.toLowerCase().replace(/\s+/g, ' ').trim()).digest('hex');
}

/** Only letters and digits reach the text search parser, so user text is never tsquery syntax. */
function words(text: string): string {
  return (text.match(/[\p{L}\p{N}]{2,}|\p{N}/gu) ?? []).slice(0, 48).join(' ');
}

/**
 * CTEs with the words of a text (`terms`, with their BM25 weight) and the query that picks
 * candidates by its rarer words (`selective`).
 */
function termsOf(ts: string, param: string): string {
  return `freqs as (
        select f.lexeme, f.freq from pg_stats s,
          unnest(s.most_common_elems::text::text[], s.most_common_elem_freqs) f(lexeme, freq)
        where s.schemaname = any(current_schemas(false)) and s.tablename = 'am_memories' and s.attname = 'tsv' and f.lexeme is not null),
      terms as materialized (
        select l lexeme, quote_literal(l)::tsquery q, coalesce(freqs.freq, 0) freq,
          ln(1 + (1 - coalesce(freqs.freq, 0) + 0.0005) / (coalesce(freqs.freq, 0) + 0.0005)) idf,
          row_number() over (order by coalesce(freqs.freq, 0), l) rarity
        from unnest(tsvector_to_array(to_tsvector('${ts}', ${param}))) l left join freqs on freqs.lexeme = l),
      selective as materialized (
        select string_agg(quote_literal(lexeme), ' | ')::tsquery q from terms where freq <= ${COMMON_WORD} or rarity <= ${MIN_SELECTIVE})`;
}

function toMemory(r: Record<string, unknown>): Memory {
  return {
    id: r.id as string,
    scope: r.scope as string,
    kind: r.kind as MemoryKind,
    gist: r.gist as string,
    subjects: r.subjects as string[],
    visibility: r.visibility as Visibility,
    author: (r.author as string | null) ?? null,
    salience: Number(r.eff ?? r.salience),
    validFrom: (r.valid_from as Date).toISOString(),
    validTo: r.valid_to ? (r.valid_to as Date).toISOString() : null,
    supersededBy: (r.superseded_by as string | null) ?? null,
    sourceEpisodes: r.source_episodes as string[],
    createdAt: (r.created_at as Date).toISOString(),
  };
}

function toLaw(r: Record<string, unknown>): Law {
  return {
    id: r.id as string,
    scope: r.scope as string,
    statement: r.statement as string,
    status: r.status as Law['status'],
    evidence: r.evidence as string[],
    proposedBy: (r.proposed_by as string | null) ?? null,
    ratifiedBy: (r.ratified_by as string | null) ?? null,
    createdAt: (r.created_at as Date).toISOString(),
  };
}

export class AuroMem {
  constructor(private readonly o: AuroMemOptions) {
    if (!/^[a-z_]+$/.test(o.tsConfig)) throw new Error('invalid text search config');
    if (o.maxDistance !== undefined && !(o.maxDistance > 0 && o.maxDistance <= 2)) throw new Error('maxDistance must be in (0, 2]');
  }

  private get maxDistance(): number {
    return this.o.maxDistance ?? this.o.embedder?.maxDistance ?? MAX_DISTANCE;
  }

  private async embedOne(text: string, kind: 'query' | 'document'): Promise<string | null> {
    if (!this.o.embedder) return null;
    const [v] = await this.o.embedder.embed([text], kind);
    return toPgVector(v);
  }

  /** Raw note, stored verbatim after redaction. Consolidation turns notes into memories. */
  async capture(c: Caller, input: { scope: string; content: string; subjects?: string[]; visibility?: Visibility }) {
    assertAccess(input.scope, c.grants);
    const { text, redacted } = redact(input.content);
    const r = await this.o.pool.query<{ id: string }>(
      `insert into am_episodes (tenant, scope, author, visibility, content, subjects) values ($1,$2,$3,$4,$5,$6) returning id`,
      [c.tenant, input.scope, c.user, input.visibility ?? 'scope', text, cleanSubjects(input.subjects)],
    );
    return { id: r.rows[0]!.id, redacted };
  }

  /**
   * Writes a durable memory. An identical live memory is reinforced instead of duplicated and
   * inherits the new sources. Close but different ones come back in `similar`, so the writer can
   * decide whether the fact changed (`supersedes`) or both hold.
   * `supersedes` closes the old facts (bitemporal: they stay readable with `asOf`).
   */
  async remember(c: Caller, input: RememberInput): Promise<RememberResult> {
    assertAccess(input.scope, c.grants);
    const { text: gist, redacted } = redact(input.gist.trim());
    if (gist.length < 8) throw new Error('gist too short: write a self-contained sentence');
    const hash = hashGist(gist);
    const vector = await this.embedOne(gist, 'document');
    const client = await this.o.pool.connect();
    try {
      await client.query('begin');
      await client.query('select pg_advisory_xact_lock(hashtext($1))', [`${c.tenant}:${input.scope}`]);
      const supersedes = [...new Set(input.supersedes ?? [])];
      const visibility = input.visibility ?? 'scope';
      // Only a memory with the same visibility (and, if private, the same author) counts as the same one:
      // matching across them would leak a private memory's existence or hide a shared one.
      const same = await client.query<{ id: string }>(
        `select id from am_memories where tenant = $1 and scope = $2 and valid_to is null and content_hash = $3
           and visibility = $4 and ($4 <> 'private' or author = $5) and not (id = any($6::uuid[]))`,
        [c.tenant, input.scope, hash, visibility, c.user, supersedes],
      );
      const existing = same.rows[0];
      if (existing) {
        await this.reinforceIds(client, c, [existing.id], true);
        await client.query(
          `update am_memories m set source_episodes = coalesce((select array_agg(distinct e) from unnest(m.source_episodes || $5::uuid[]) e), '{}')
           where m.id = $4 and ${WRITE_ACCESS}`,
          [c.tenant, c.user, c.grants, existing.id, input.sourceEpisodes ?? []],
        );
        await this.supersede(client, c, supersedes, existing.id);
        await client.query('commit');
        return { status: 'duplicate', id: existing.id, redacted, similar: [] };
      }
      const similar = await client.query<SimilarMemory>(
        `with ${termsOf(this.o.tsConfig, '$8')},
         reachable as not materialized (
           select m.* from am_memories m where m.scope = $4 and m.valid_to is null and not (m.id = any($7::uuid[])) and ${ACCESS}),
         near as (
           -- The cut goes outside: inside, the index keeps scanning when nothing is close enough.
           select id from (
             select id, embedding <=> $5::vector dist from reachable where $5::text is not null and embedding is not null
             order by embedding <=> $5::vector limit ${SIMILAR_MAX}) s
           where dist < $6),
         shared as (
           select r.id, n::float8 / (length(r.tsv) + (select count(*) from terms) - n) overlap
           from reachable r cross join lateral (select count(*) n from terms t where r.tsv @@ t.q) c
           where r.tsv @@ (select q from selective))
         select m.id, m.gist, (m.embedding <=> $5::vector)::float8 distance, coalesce(s.overlap, 0) overlap
         from am_memories m left join shared s on s.id = m.id
         where m.id in (select id from near union select id from shared where overlap >= ${SIMILAR_OVERLAP})
         order by overlap desc, distance limit ${SIMILAR_MAX}`,
        [c.tenant, c.user, c.grants, input.scope, vector, this.o.embedder?.similarDistance ?? SIMILAR_DISTANCE, supersedes, words(gist)],
      );
      const ins = await client.query<{ id: string }>(
        `insert into am_memories (tenant, scope, kind, gist, subjects, visibility, author, content_hash, embedding, source_episodes)
         values ($1,$2,$3,$4,$5,$6,$7,$8,$9::vector,$10) returning id`,
        [c.tenant, input.scope, input.kind ?? 'fact', gist, cleanSubjects(input.subjects), visibility, c.user, hash, vector, input.sourceEpisodes ?? []],
      );
      const id = ins.rows[0]!.id;
      await this.supersede(client, c, supersedes, id);
      await client.query('commit');
      return { status: 'created', id, redacted, similar: similar.rows };
    } catch (err) {
      await client.query('rollback');
      throw err;
    } finally {
      client.release();
    }
  }

  private async supersede(client: pg.PoolClient, c: Caller, ids: string[], by: string): Promise<void> {
    if (ids.length === 0) return;
    const closed = await client.query(
      `update am_memories m set valid_to = now(), superseded_by = $4 where id = any($5::uuid[]) and valid_to is null and ${WRITE_ACCESS}`,
      [c.tenant, c.user, c.grants, by, ids],
    );
    if (closed.rowCount !== ids.length) throw new NotFoundError('some superseded memories do not exist, are closed or are out of reach');
  }

  /**
   * Hybrid recall in one round trip per layer: lexical (BM25 weights) and semantic (HNSW cosine)
   * candidate lists are fused with RRF, salience only breaks ties. Ratified laws come as a
   * separate list. Optional time travel with `asOf`.
   */
  async recall(c: Caller, input: RecallInput): Promise<{ laws: Hit[]; memories: Hit[] }> {
    if (input.scope) assertScope(input.scope);
    const mode = input.mode ?? 'hybrid';
    // The query leaves for the embedder, so it is redacted like stored text.
    const vector = input.query.trim() && mode !== 'lexical' ? await this.embedOne(redact(input.query).text, 'query') : null;
    const q = mode === 'semantic' ? '' : words(input.query);
    const ts = this.o.tsConfig;
    const maxDistance = this.maxDistance;
    const filter = `${ACCESS}
      and ($6::text is null or m.scope = $6 or m.scope ^@ ($6 || '/'))
      and m.valid_from <= coalesce($7::timestamptz, now())
      and (m.valid_to is null or m.valid_to > coalesce($7::timestamptz, now()))
      and ($8::text[] is null or m.subjects && $8::text[])
      and ($9::text[] is null or m.visibility = any($9::text[]))`;
    const sql = `
      with ${termsOf(ts, '$4')},
      found as materialized (
        select m.id, m.tsv, length(m.tsv) len from am_memories m where m.tsv @@ (select q from selective) and ${filter}),
      lex as (
        select id, row_number() over (order by rank desc, id) r from (
          select f.id, w.idf / (1 + ${BM25_K1} * (1 - ${BM25_B} + ${BM25_B} * f.len / greatest(1, avg(f.len) over ()))) rank
          from found f cross join lateral (select sum(t.idf) idf from terms t where f.tsv @@ t.q) w
          order by rank desc, f.id limit ${CANDIDATES}) s),
      vec as (
        select id, row_number() over (order by dist, id) r from (
          select m.id, m.embedding <=> $5::vector dist from am_memories m
          where $5::text is not null and m.embedding is not null and ${filter}
          order by m.embedding <=> $5::vector limit ${CANDIDATES}) s
        where dist < ${maxDistance})
      select ${COLUMNS}, ${EFF_SALIENCE} eff, lex.r::int lex_rank, vec.r::int vec_rank
      from am_memories m left join lex on lex.id = m.id left join vec on vec.id = m.id
      where m.id in (select id from lex union select id from vec)`;
    const params = [c.tenant, c.user, c.grants, q, vector, input.scope ?? null, input.asOf ?? null, input.subjects?.length ? input.subjects : null, input.visibility ?? null];
    // A law of an ancestor scope also governs its descendants (`eng` rules `eng/api`).
    const lawsSql = `
      select m.id, m.scope, m.statement, m.evidence, m.proposed_by, m.created_at, m.decided_at, 1.0 eff,
        case when $3 <> '' and m.tsv @@ websearch_to_tsquery('${ts}', $3) then 1 end lex_rank,
        case when $4::text is not null and m.embedding is not null and m.embedding <=> $4::vector < ${maxDistance} then 1 end vec_rank
      from am_laws m
      where m.tenant = $1 and m.status = 'ratified'
        and ('*' = any($2::text[]) or exists (select 1 from unnest($2::text[]) g where m.scope = g or m.scope ^@ (g || '/')
             or g ^@ (m.scope || '/')))
        and ($5::text is null or $5 = m.scope or $5 ^@ (m.scope || '/') or m.scope ^@ ($5 || '/'))
        and m.created_at <= coalesce($6::timestamptz, now())`;
    const lawParams = [c.tenant, c.grants, q.replaceAll(' ', ' or '), vector, input.scope ?? null, input.asOf ?? null];
    const [mem, laws] = await Promise.all([this.o.pool.query(sql, params), this.o.pool.query(lawsSql, lawParams)]);

    const score = (r: Record<string, unknown>) => rrfScore((r.lex_rank as number | null) ?? null, (r.vec_rank as number | null) ?? null, Number(r.eff));
    const hits = (rows: Record<string, unknown>[], layer: Hit['layer']): Hit[] =>
      rows
        .map((r) => {
          const base =
            layer === 'law'
              ? { ...toMemory({ ...r, gist: r.statement, kind: 'decision', subjects: [], visibility: 'scope', author: r.proposed_by, salience: 1, salience_at: r.created_at, valid_from: r.decided_at ?? r.created_at, valid_to: null, superseded_by: null, source_episodes: r.evidence }) }
              : toMemory(r);
          const matchedBy: Hit['matchedBy'] = [];
          if (r.lex_rank != null) matchedBy.push('lexical');
          if (r.vec_rank != null) matchedBy.push('semantic');
          return { ...base, layer, score: score(r), matchedBy };
        })
        .sort((a, b) => b.score - a.score || b.salience - a.salience || b.createdAt.localeCompare(a.createdAt) || a.id.localeCompare(b.id));

    const limit = Math.min(input.limit ?? 10, 50);
    const lawHits = hits(laws.rows, 'law').filter((h) => !input.query.trim() || h.matchedBy.length > 0);
    let memHits = hits(mem.rows, 'memory').slice(0, limit);
    if (input.budgetTokens) memHits = packToBudget(memHits, (h) => h.gist, input.budgetTokens);
    return { laws: lawHits.slice(0, 10), memories: memHits };
  }

  /** Hebbian reinforcement for memories that were actually useful. One boost per hour per memory. */
  async reinforce(c: Caller, ids: string[]): Promise<number> {
    const client = await this.o.pool.connect();
    try {
      return await this.reinforceIds(client, c, ids, false);
    } finally {
      client.release();
    }
  }

  private async reinforceIds(client: pg.PoolClient, c: Caller, ids: string[], ignoreCooldown: boolean): Promise<number> {
    const r = await client.query(
      `update am_memories m set salience = least(1, ${EFF_SALIENCE} + ${REINFORCE_BOOST}), salience_at = now()
       where m.id = any($4::uuid[]) and m.valid_to is null and ${WRITE_ACCESS}
         and ($5 or m.salience_at <= now() - interval '${REINFORCE_COOLDOWN_MS / 1000} seconds')`,
      [c.tenant, c.user, c.grants, ids, ignoreCooldown],
    );
    return r.rowCount ?? 0;
  }

  /** Why do we know this? The memory, its source notes and the supersession chain both ways. */
  async explain(c: Caller, id: string) {
    const m = await this.o.pool.query(`select ${COLUMNS}, ${EFF_SALIENCE} eff from am_memories m where m.id = $4 and ${ACCESS}`, [c.tenant, c.user, c.grants, id]);
    const row = m.rows[0];
    if (!row) throw new NotFoundError('memory not found');
    const [episodes, before, after] = await Promise.all([
      this.o.pool.query(
        `select m.id, m.scope, m.content, m.created_at from am_episodes m where m.id = any($4::uuid[]) and ${ACCESS} order by m.created_at`,
        [c.tenant, c.user, c.grants, row.source_episodes],
      ),
      this.o.pool.query(`select ${COLUMNS}, m.salience eff from am_memories m where m.superseded_by = $4 and ${ACCESS}`, [c.tenant, c.user, c.grants, id]),
      row.superseded_by
        ? this.o.pool.query(`select ${COLUMNS}, m.salience eff from am_memories m where m.id = $4 and ${ACCESS}`, [c.tenant, c.user, c.grants, row.superseded_by])
        : Promise.resolve({ rows: [] }),
    ]);
    return {
      memory: toMemory(row),
      sources: episodes.rows.map((e) => ({ id: e.id, scope: e.scope, content: e.content, createdAt: e.created_at.toISOString() })),
      replaced: before.rows.map(toMemory),
      replacedBy: after.rows.map(toMemory),
    };
  }

  /** Undo a supersession: the old memory is live again and its replacement is closed. */
  async restore(c: Caller, id: string) {
    const client = await this.o.pool.connect();
    try {
      await client.query('begin');
      const old = await client.query<{ superseded_by: string | null }>(
        `select m.superseded_by from am_memories m where m.id = $4 and m.valid_to is not null and ${WRITE_ACCESS} for update`,
        [c.tenant, c.user, c.grants, id],
      );
      const successor = old.rows[0]?.superseded_by;
      if (!successor) throw new NotFoundError('memory is not superseded or not found');
      const closed = await client.query(`update am_memories m set valid_to = now() where m.id = $4 and m.valid_to is null and ${WRITE_ACCESS}`, [
        c.tenant,
        c.user,
        c.grants,
        successor,
      ]);
      if (closed.rowCount !== 1) throw new NotFoundError('the replacing memory is closed or out of reach');
      await client.query(`update am_memories set valid_to = null, superseded_by = null where id = $1`, [id]);
      await client.query('commit');
      return { restored: id, closed: successor };
    } catch (err) {
      await client.query('rollback');
      throw err;
    } finally {
      client.release();
    }
  }

  /** What there is memory about, without loading it: counts per scope and top subjects. */
  async map(c: Caller, scope?: string) {
    if (scope) assertScope(scope);
    const r = await this.o.pool.query(
      `select m.scope, count(*)::int memories, max(m.created_at) last_at,
         (select array_agg(s) from (select s from am_memories x, unnest(x.subjects) s
            where x.tenant = $1 and x.scope = m.scope and x.valid_to is null and (x.visibility <> 'private' or x.author = $2)
              and (x.visibility = 'tenant' or ${GRANTED.replaceAll('m.scope', 'x.scope')})
            group by s order by count(*) desc limit 6) t) subjects,
         (select count(*)::int from am_episodes e where e.tenant = $1 and e.scope = m.scope and e.consolidated_at is null
            and (e.visibility <> 'private' or e.author = $2) and ${GRANTED}) pending_notes,
         (select count(*)::int from am_laws l where l.tenant = $1 and l.scope = m.scope and l.status = 'ratified') laws
       from am_memories m
       where m.valid_to is null and ${ACCESS} and ($4::text is null or m.scope = $4 or m.scope ^@ ($4 || '/'))
       group by m.scope order by m.scope`,
      [c.tenant, c.user, c.grants, scope ?? null],
    );
    return r.rows.map((x) => ({ scope: x.scope, memories: x.memories, laws: x.laws, pendingNotes: x.pending_notes, subjects: x.subjects ?? [], lastAt: x.last_at.toISOString() }));
  }

  /**
   * Turns pending notes of a scope into memories with the configured model. Each audience goes in
   * its own batch: mixed, a private note would either leak into a shared memory or hide it.
   */
  async consolidate(c: Caller, scope: string, batch = 40) {
    assertAccess(scope, c.grants);
    if (!this.o.consolidator) throw new Error('no consolidation model configured (AUROMEM_LLM_URL)');
    const total = { notes: 0, created: 0, duplicates: 0 };
    for (const visibility of VISIBILITIES) {
      const r = await this.consolidateAudience(c, this.o.consolidator, scope, visibility, batch);
      total.notes += r.notes;
      total.created += r.created;
      total.duplicates += r.duplicates;
    }
    return total;
  }

  private async consolidateAudience(c: Caller, consolidator: Consolidator, scope: string, visibility: Visibility, batch: number) {
    const result = { notes: 0, created: 0, duplicates: 0 };
    // Only notes the caller may read: someone else's private note never reaches the model.
    const claimed = await this.o.pool.query<{ id: string; content: string }>(
      `update am_episodes set consolidated_at = now() where id in (
         select id from am_episodes where tenant = $1 and scope = $2 and consolidated_at is null
           and visibility = $5 and (visibility <> 'private' or author = $4)
         order by created_at limit $3 for update skip locked) returning id, content`,
      [c.tenant, scope, batch, c.user, visibility],
    );
    const notes = claimed.rows;
    if (notes.length === 0) return result;
    try {
      // The model can copy anything it reads into what it writes, so it only reads memories that
      // everyone who will see the result can see already.
      const context = await this.recall(c, {
        query: notes.map((e) => e.content).join('\n').slice(0, 4000),
        scope,
        limit: 20,
        visibility: VISIBILITIES.slice(0, VISIBILITIES.indexOf(visibility) + 1),
      });
      const distilled = await consolidator.distill({
        episodes: notes,
        existing: context.memories.map((m) => ({ id: m.id, gist: m.gist })),
      });
      // Closing a memory with a wider audience would take it away from people who cannot see the new one.
      const replaceable = new Set(context.memories.filter((m) => m.visibility === visibility).map((m) => m.id));
      for (const d of distilled) {
        const r = await this.remember(c, {
          scope,
          gist: d.gist,
          kind: d.kind,
          subjects: d.subjects,
          visibility,
          supersedes: d.supersedes.filter((id) => replaceable.has(id)),
          sourceEpisodes: d.notes?.length ? d.notes : notes.map((e) => e.id),
        });
        if (r.status === 'created') result.created++;
        else result.duplicates++;
      }
      return { ...result, notes: notes.length };
    } catch (err) {
      await this.o.pool.query('update am_episodes set consolidated_at = null where id = any($1::uuid[])', [notes.map((e) => e.id)]);
      throw err;
    }
  }

  /** Embeds memories and laws written while no embedder was configured or reachable. */
  async embedPending(batch = 64) {
    const e = this.o.embedder;
    if (!e) throw new Error('no embedder configured (AUROMEM_EMBED_URL)');
    let total = 0;
    for (const table of ['am_memories', 'am_laws'] as const) {
      const col = table === 'am_memories' ? 'gist' : 'statement';
      for (;;) {
        const rows = (await this.o.pool.query<{ id: string; text: string }>(`select id, ${col} text from ${table} where embedding is null limit $1`, [batch])).rows;
        if (rows.length === 0) break;
        const vectors = await e.embed(rows.map((r) => r.text));
        await this.o.pool.query(
          `update ${table} t set embedding = v.e::vector from unnest($1::uuid[], $2::text[]) v(id, e) where t.id = v.id`,
          [rows.map((r) => r.id), vectors.map((v) => toPgVector(v))],
        );
        total += rows.length;
      }
    }
    return { embedded: total };
  }

  /**
   * Intentional forgetting: live memories whose decayed salience fell under the floor after a
   * grace period are closed (not deleted: `asOf` still sees them). Evidence of a ratified law is kept.
   */
  async forgetExpired(c: Caller) {
    const r = await this.o.pool.query(
      `update am_memories m set valid_to = now() where m.valid_to is null and ${WRITE_ACCESS}
         and m.created_at < now() - interval '${FORGET_GRACE_DAYS} days' and ${EFF_SALIENCE} < ${FORGET_BELOW}
         and not exists (select 1 from am_laws l where l.status = 'ratified' and m.id = any(l.evidence))`,
      [c.tenant, c.user, c.grants],
    );
    return { forgotten: r.rowCount ?? 0 };
  }

  /** Right to erasure: hard-deletes every note and memory tagged with or mentioning the subject. */
  async eraseSubject(c: Caller, subject: string) {
    if (subject.trim().length < 3) throw new Error('subject too short to erase safely');
    if (!c.grants.includes('*')) throw new ScopeError('erasing a subject needs the * grant');
    const client = await this.o.pool.connect();
    try {
      await client.query('begin');
      const like = `%${subject.replace(/[\\%_]/g, (ch) => `\\${ch}`)}%`;
      const mem = await client.query<{ id: string }>(
        `select id from am_memories where tenant = $1 and ($2 = any(subjects) or gist ilike $3)`,
        [c.tenant, subject, like],
      );
      const ids = mem.rows.map((r) => r.id);
      await client.query(`update am_memories set superseded_by = null where superseded_by = any($1::uuid[])`, [ids]);
      await client.query(`update am_laws set evidence = array(select e from unnest(evidence) e where not (e = any($1::uuid[]))) where tenant = $2`, [ids, c.tenant]);
      const delMem = await client.query(`delete from am_memories where id = any($1::uuid[])`, [ids]);
      const delEp = await client.query(`delete from am_episodes where tenant = $1 and ($2 = any(subjects) or content ilike $3)`, [c.tenant, subject, like]);
      await client.query('commit');
      return { memories: delMem.rowCount ?? 0, notes: delEp.rowCount ?? 0 };
    } catch (err) {
      await client.query('rollback');
      throw err;
    } finally {
      client.release();
    }
  }

  /** Laws are team rules distilled from memories. Proposed by anyone, ratified by someone else. */
  async proposeLaw(c: Caller, input: { scope: string; statement: string; evidence?: string[] }) {
    assertAccess(input.scope, c.grants);
    const { text } = redact(input.statement.trim());
    const evidence = [...new Set(input.evidence ?? [])];
    if (evidence.length) {
      const seen = await this.o.pool.query(`select 1 from am_memories m where m.id = any($4::uuid[]) and ${ACCESS}`, [c.tenant, c.user, c.grants, evidence]);
      if (seen.rowCount !== evidence.length) throw new NotFoundError('some evidence memories do not exist or are out of reach');
    }
    const vector = await this.embedOne(text, 'document');
    const r = await this.o.pool.query(
      `insert into am_laws (tenant, scope, statement, evidence, proposed_by, embedding) values ($1,$2,$3,$4,$5,$6::vector) returning *`,
      [c.tenant, input.scope, text, evidence, c.user, vector],
    );
    return toLaw(r.rows[0]);
  }

  async decideLaw(c: Caller, id: string, decision: 'ratified' | 'retired') {
    const r = await this.o.pool.query(`select * from am_laws where id = $1 and tenant = $2`, [id, c.tenant]);
    const law = r.rows[0];
    if (!law) throw new NotFoundError('law not found');
    assertAccess(law.scope, c.grants);
    if (decision === 'ratified' && law.status !== 'proposed') throw new Error(`law is ${law.status}, only proposed laws can be ratified`);
    if (decision === 'ratified' && !this.o.allowSelfRatify && law.proposed_by === c.user) throw new Error('a law must be ratified by someone other than its proposer');
    const u = await this.o.pool.query(
      `update am_laws set status = $2, ratified_by = case when $2 = 'ratified' then $3 else ratified_by end, decided_at = now() where id = $1 returning *`,
      [id, decision, c.user],
    );
    return toLaw(u.rows[0]);
  }

  async listLaws(c: Caller, input: { scope?: string; status?: Law['status'] }) {
    if (input.scope) assertScope(input.scope);
    const r = await this.o.pool.query(
      `select * from am_laws m where m.tenant = $1 and ($2::text is null or m.status = $2)
         and ($3::text is null or m.scope = $3 or m.scope ^@ ($3 || '/')) order by m.created_at desc limit 100`,
      [c.tenant, input.status ?? null, input.scope ?? null],
    );
    return r.rows.map(toLaw).filter((l) => c.grants.some((g) => g === '*' || l.scope === g || l.scope.startsWith(`${g}/`) || g.startsWith(`${l.scope}/`)));
  }
}
