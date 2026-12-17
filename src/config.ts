import { userInfo } from 'node:os';
import pg from 'pg';
import { httpConsolidator } from './adapters/consolidator.js';
import { httpEmbedder } from './adapters/embedder.js';
import { AuroMem } from './core.js';
import type { Caller } from './domain/types.js';
import { storedTsConfig } from './store/migrate.js';

export interface Config {
  databaseUrl: string;
  caller: Caller;
  dim: number;
  tsConfig: string;
}

export function readConfig(env: NodeJS.ProcessEnv = process.env): Config {
  const databaseUrl = env.AUROMEM_DATABASE_URL ?? env.DATABASE_URL;
  if (!databaseUrl) throw new Error('set AUROMEM_DATABASE_URL (a Postgres with pgvector)');
  return {
    databaseUrl,
    dim: Number(env.AUROMEM_EMBED_DIM ?? 1024),
    tsConfig: env.AUROMEM_TS_CONFIG ?? 'simple',
    caller: {
      tenant: env.AUROMEM_TENANT ?? 'default',
      user: env.AUROMEM_USER ?? userInfo().username,
      grants: (env.AUROMEM_GRANTS ?? '*').split(',').map((g) => g.trim()).filter(Boolean),
    },
  };
}

export async function openMemory(cfg: Config, env: NodeJS.ProcessEnv = process.env) {
  // Filtered vector search keeps walking the HNSW graph until it has enough rows (pgvector >= 0.8).
  const pool = new pg.Pool({ connectionString: cfg.databaseUrl, max: 8, options: '-c hnsw.iterative_scan=relaxed_order' });
  const embedder = env.AUROMEM_EMBED_URL
    ? httpEmbedder({ url: env.AUROMEM_EMBED_URL, model: env.AUROMEM_EMBED_MODEL ?? 'text-embedding-3-small', key: env.AUROMEM_EMBED_KEY, dim: cfg.dim })
    : undefined;
  const consolidator = env.AUROMEM_LLM_URL
    ? httpConsolidator({ url: env.AUROMEM_LLM_URL, model: env.AUROMEM_LLM_MODEL ?? 'gpt-4o-mini', key: env.AUROMEM_LLM_KEY })
    : undefined;
  const tsConfig = await storedTsConfig(pool).catch(() => cfg.tsConfig);
  return { pool, mem: new AuroMem({ pool, tsConfig, embedder, consolidator, allowSelfRatify: env.AUROMEM_ALLOW_SELF_RATIFY === 'true', maxDistance: env.AUROMEM_MAX_DISTANCE ? Number(env.AUROMEM_MAX_DISTANCE) : undefined }) };
}
