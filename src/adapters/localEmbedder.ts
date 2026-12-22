import type { Embedder } from './embedder.js';

interface LocalModel {
  dim: number;
  pooling: 'mean' | 'cls';
  /** Instruction prefixes the model was trained with; skipping them costs recall. */
  query: string;
  document: string;
  /** See `Embedder`. Both scales differ a lot between models, hence per model. */
  maxDistance: number;
  similarDistance: number;
}

export const LOCAL_MODELS: Record<string, LocalModel> = {
  'Xenova/multilingual-e5-small': {
    dim: 384,
    pooling: 'mean',
    query: 'query: ',
    document: 'passage: ',
    maxDistance: 0.3,
    similarDistance: 0.1,
  },
  'Xenova/bge-small-en-v1.5': {
    dim: 384,
    pooling: 'cls',
    query: 'Represent this sentence for searching relevant passages: ',
    document: '',
    maxDistance: 0.65,
    similarDistance: 0.2,
  },
};
export const DEFAULT_LOCAL_MODEL = 'Xenova/multilingual-e5-small';

export function localModel(name: string): LocalModel {
  const model = LOCAL_MODELS[name];
  if (!model) throw new Error(`unknown local model "${name}": use one of ${Object.keys(LOCAL_MODELS).join(', ')}`);
  return model;
}

/**
 * Runs the embedding model inside this process (ONNX, CPU): no API key and no text leaves the
 * machine. Needs the optional package `@huggingface/transformers`. The weights are downloaded
 * from Hugging Face on first use and cached.
 */
export function localEmbedder(name = DEFAULT_LOCAL_MODEL, opts: { cacheDir?: string; threads?: number } = {}): Embedder {
  const model = localModel(name);
  let loading: Promise<(texts: string[]) => Promise<number[][]>> | undefined;
  const load = async () => {
    const tf = await import('@huggingface/transformers').catch(() => {
      throw new Error('local embeddings need the optional package @huggingface/transformers: install it next to auromem');
    });
    if (opts.cacheDir) tf.env.cacheDir = opts.cacheDir;
    const extract = await tf.pipeline('feature-extraction', name, { dtype: 'q8', session_options: { intraOpNumThreads: opts.threads ?? 2 } });
    return async (texts: string[]) => (await extract(texts, { pooling: model.pooling, normalize: true })).tolist() as number[][];
  };
  return {
    dim: model.dim,
    maxDistance: model.maxDistance,
    similarDistance: model.similarDistance,
    async embed(texts, kind = 'document') {
      if (texts.length === 0) return [];
      loading ??= load();
      const run = await loading.catch((err) => {
        loading = undefined;
        throw err;
      });
      return run(texts.map((t) => model[kind] + t));
    },
  };
}
