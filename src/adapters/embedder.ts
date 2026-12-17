/** Any server that speaks the OpenAI `/embeddings` shape (OpenAI, Ollama, vLLM, TEI, LM Studio…). */
export interface Embedder {
  readonly dim: number;
  embed(texts: string[]): Promise<number[][]>;
}

export function httpEmbedder(opts: { url: string; model: string; key?: string; dim: number }): Embedder {
  return {
    dim: opts.dim,
    async embed(texts) {
      if (texts.length === 0) return [];
      const res = await fetch(`${opts.url.replace(/\/$/, '')}/embeddings`, {
        method: 'POST',
        headers: { 'content-type': 'application/json', ...(opts.key ? { authorization: `Bearer ${opts.key}` } : {}) },
        body: JSON.stringify({ model: opts.model, input: texts }),
        signal: AbortSignal.timeout(30_000),
      });
      if (!res.ok) throw new Error(`embedder answered ${res.status}`);
      const body = (await res.json()) as { data: { embedding: number[]; index: number }[] };
      const vectors = [...body.data].sort((a, b) => a.index - b.index).map((d) => d.embedding);
      for (const v of vectors) if (v.length !== opts.dim) throw new Error(`embedder returned dim ${v.length}, expected ${opts.dim}`);
      return vectors;
    },
  };
}

export function toPgVector(v: number[] | undefined | null): string | null {
  return v ? `[${v.join(',')}]` : null;
}
