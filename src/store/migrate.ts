import { readdir, readFile } from 'node:fs/promises';
import { fileURLToPath } from 'node:url';
import type pg from 'pg';

const TS_RE = /^[a-z_]+$/;

/** Applies the migrations this database does not have yet, all or none. Dimension and text search config are fixed at first migration. */
export async function migrate(pool: pg.Pool, opts: { dim: number; tsConfig: string }): Promise<void> {
  if (!Number.isInteger(opts.dim) || opts.dim < 1 || opts.dim > 16000) throw new Error(`invalid embedding dim ${opts.dim}`);
  if (!TS_RE.test(opts.tsConfig)) throw new Error(`invalid text search config ${opts.tsConfig}`);
  const dir = fileURLToPath(new URL('../../migrations/', import.meta.url));
  const files = (await readdir(dir)).filter((f) => f.endsWith('.sql')).sort();
  const client = await pool.connect();
  try {
    await client.query('begin');
    await client.query("select pg_advisory_xact_lock(hashtext('auromem.migrate'))");
    // Databases older than 0.3.0 have no record of what they applied: they start over from 001,
    // which can run twice.
    const hasMeta = (await client.query<{ yes: boolean }>("select to_regclass('am_meta') is not null yes")).rows[0]!.yes;
    const meta = new Map(hasMeta ? (await client.query<{ key: string; value: string }>('select key, value from am_meta')).rows.map((r) => [r.key, r.value]) : []);
    // The text search config of the first migration wins, or new columns would not match old ones.
    const ts = meta.get('ts') ?? opts.tsConfig;
    if (!TS_RE.test(ts)) throw new Error(`invalid text search config ${ts}`);
    const pending = files.filter((f) => f > (meta.get('migration') ?? ''));
    for (const f of pending) {
      await client.query((await readFile(dir + f, 'utf8')).replaceAll('{{DIM}}', String(opts.dim)).replaceAll('{{TS}}', ts));
    }
    if (pending.length) {
      await client.query("insert into am_meta values ('migration', $1) on conflict (key) do update set value = excluded.value", [pending.at(-1)]);
    }
    const prev = await client.query<{ value: string }>("select value from am_meta where key = 'dim'");
    const stored = prev.rows[0]?.value;
    if (stored && stored !== String(opts.dim)) throw new Error(`database was created with dim ${stored}, config says ${opts.dim}`);
    await client.query(
      "insert into am_meta values ('dim', $1), ('ts', $2) on conflict (key) do nothing",
      [String(opts.dim), opts.tsConfig],
    );
    await client.query('commit');
  } catch (err) {
    await client.query('rollback');
    throw err;
  } finally {
    client.release();
  }
}

export async function storedTsConfig(pool: pg.Pool): Promise<string> {
  const r = await pool.query<{ value: string }>("select value from am_meta where key = 'ts'");
  return r.rows[0]?.value ?? 'simple';
}
