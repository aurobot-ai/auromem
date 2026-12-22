import { userInfo } from 'node:os';
import { httpConsolidator } from './adapters/consolidator.js';
import { type Embedder, httpEmbedder } from './adapters/embedder.js';
import { DEFAULT_LOCAL_MODEL, localEmbedder, localModel } from './adapters/localEmbedder.js';
import { AuroMem } from './core.js';
import type { Caller } from './domain/types.js';
import { storedTsConfig } from './store/migrate.js';
import { openPool } from './store/pool.js';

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
    dim: Number(env.AUROMEM_EMBED_DIM ?? (isLocal(env) ? localModel(env.AUROMEM_EMBED_MODEL ?? DEFAULT_LOCAL_MODEL).dim : 1536)),
    tsConfig: env.AUROMEM_TS_CONFIG ?? 'simple',
    caller: {
      tenant: env.AUROMEM_TENANT ?? 'default',
      user: env.AUROMEM_USER || userInfo().username,
      grants: (env.AUROMEM_GRANTS ?? '*').split(',').map((g) => g.trim()).filter(Boolean),
    },
  };
}

/** `AUROMEM_EMBED_URL=local` runs the model in this process instead of calling a server. */
function isLocal(env: NodeJS.ProcessEnv): boolean {
  return env.AUROMEM_EMBED_URL === 'local';
}

function readEmbedder(env: NodeJS.ProcessEnv, dim: number): Embedder | undefined {
  if (!env.AUROMEM_EMBED_URL) return undefined;
  if (isLocal(env)) return localEmbedder(env.AUROMEM_EMBED_MODEL);
  return httpEmbedder({ url: env.AUROMEM_EMBED_URL, model: env.AUROMEM_EMBED_MODEL ?? 'text-embedding-3-small', key: env.AUROMEM_EMBED_KEY, dim });
}

export async function openMemory(cfg: Config, env: NodeJS.ProcessEnv = process.env) {
  const pool = openPool(cfg.databaseUrl);
  const embedder = readEmbedder(env, cfg.dim);
  const consolidator = env.AUROMEM_LLM_URL
    ? httpConsolidator({ url: env.AUROMEM_LLM_URL, model: env.AUROMEM_LLM_MODEL ?? 'gpt-4o-mini', key: env.AUROMEM_LLM_KEY })
    : undefined;
  const tsConfig = await storedTsConfig(pool).catch(() => cfg.tsConfig);
  return { pool, mem: new AuroMem({ pool, tsConfig, embedder, consolidator, allowSelfRatify: env.AUROMEM_ALLOW_SELF_RATIFY === 'true', maxDistance: env.AUROMEM_MAX_DISTANCE ? Number(env.AUROMEM_MAX_DISTANCE) : undefined }) };
}
