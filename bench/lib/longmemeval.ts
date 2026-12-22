/** Downloads LongMemEval-S (MIT, Wu et al., ICLR 2025) and caches its embeddings on disk. */
import { createHash } from 'node:crypto';
import { existsSync, mkdirSync, openSync, readFileSync, writeSync, closeSync, renameSync, writeFileSync } from 'node:fs';
import { localEmbedder } from '../../src/adapters/localEmbedder.js';

const URL_S = 'https://huggingface.co/datasets/xiaowu0162/longmemeval-cleaned/resolve/main/longmemeval_s_cleaned.json';
const SHA256 = 'd6f21ea9d60a0d56f34a05b609c79c88a451d2ae03597821ea3d5a9678c3a442';
const FILE = '.cache/longmemeval/s.json';
const BATCH = 32;
/** Longer turns are cut: the models read at most 512 tokens anyway. */
const MAX_CHARS = 2000;

export interface Question {
  question_id: string;
  question_type: string;
  question: string;
  answer_session_ids: string[];
  haystack_session_ids: string[];
  haystack_sessions: { role: string; content: string }[][];
}

export async function loadQuestions(): Promise<Question[]> {
  if (!existsSync(FILE)) {
    mkdirSync('.cache/longmemeval', { recursive: true });
    console.error('downloading LongMemEval-S (277 MB)…');
    const res = await fetch(URL_S);
    if (!res.ok) throw new Error(`download failed: ${res.status}`);
    writeFileSync(FILE, Buffer.from(await res.arrayBuffer()));
  }
  const raw = readFileSync(FILE);
  if (createHash('sha256').update(raw).digest('hex') !== SHA256) throw new Error(`${FILE} is not the expected version of the dataset`);
  // Abstention questions have no evidence to retrieve, so retrieval metrics leave them out.
  return (JSON.parse(raw.toString('utf8')) as Question[]).filter((q) => !q.question_id.endsWith('_abs'));
}

/** What gets indexed: every user turn, as in the paper's turn-level retrieval setup. */
export function userTurns(q: Question): { session: string; text: string }[] {
  return q.haystack_sessions.flatMap((turns, i) =>
    turns.filter((t) => t.role === 'user' && t.content.trim()).map((t) => ({ session: q.haystack_session_ids[i]!, text: clip(t.content) })),
  );
}

function clip(text: string): string {
  return text.replaceAll('\0', '').slice(0, MAX_CHARS);
}

/** Text → vector, for every distinct turn and question. Computed once per model. */
export async function embeddings(model: string, questions: Question[]): Promise<(kind: 'query' | 'document', text: string) => Float32Array> {
  const docs = [...new Set(questions.flatMap((q) => userTurns(q).map((t) => t.text)))].sort((a, b) => a.length - b.length || (a < b ? -1 : 1));
  const queries = [...new Set(questions.map((q) => q.question))].sort();
  const embedder = localEmbedder(model, { cacheDir: '.cache/models', threads: 4 });
  const file = `.cache/longmemeval/${model.replace('/', '_')}.f32`;
  const total = docs.length + queries.length;
  if (!existsSync(file)) {
    const out = openSync(`${file}.tmp`, 'w');
    const t0 = performance.now();
    for (const [kind, texts] of [['document', docs], ['query', queries]] as const) {
      for (let i = 0; i < texts.length; i += BATCH) {
        writeSync(out, Buffer.from(Float32Array.from((await embedder.embed(texts.slice(i, i + BATCH), kind)).flat()).buffer));
        if (i % (BATCH * 200) === 0) console.error(`${model} ${kind} ${i}/${texts.length} ${((performance.now() - t0) / 1000).toFixed(0)}s`);
      }
    }
    closeSync(out);
    renameSync(`${file}.tmp`, file);
  }
  const buf = readFileSync(file);
  const all = new Float32Array(buf.buffer, buf.byteOffset, buf.byteLength / 4);
  if (all.length !== total * embedder.dim) throw new Error(`${file} does not match the dataset: delete it and run again`);
  const index = new Map<string, number>([...docs.map((t, i) => [`document:${t}`, i] as const), ...queries.map((t, i) => [`query:${t}`, docs.length + i] as const)]);
  return (kind, text) => {
    const i = index.get(`${kind}:${text}`);
    if (i === undefined) throw new Error('text without embedding');
    return all.subarray(i * embedder.dim, (i + 1) * embedder.dim);
  };
}
