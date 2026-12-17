import { readFile } from 'node:fs/promises';
import { fileURLToPath } from 'node:url';
import type pg from 'pg';

const TS_RE = /^[a-z_]+$/;

/** Applies the schema. Dimension and text search config are fixed at first migration. */
export async function migrate(pool: pg.Pool, opts: { dim: number; tsConfig: string }): Promise<void> {
  if (!Number.isInteger(opts.dim) || opts.dim < 1 || opts.dim > 16000) throw new Error(`invalid embedding dim ${opts.dim}`);
  if (!TS_RE.test(opts.tsConfig)) throw new Error(`invalid text search config ${opts.tsConfig}`);
  const file = fileURLToPath(new URL('../../migrations/001_init.sql', import.meta.url));
  const sql = (await readFile(file, 'utf8')).replaceAll('{{DIM}}', String(opts.dim)).replaceAll('{{TS}}', opts.tsConfig);
  const client = await pool.connect();
  try {
    await client.query('begin');
    await client.query("select pg_advisory_xact_lock(hashtext('auromem.migrate'))");
    await client.query(sql);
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
