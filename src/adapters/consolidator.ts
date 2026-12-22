import type { MemoryKind } from '../domain/types.js';

export interface DistilledMemory {
  gist: string;
  kind: MemoryKind;
  subjects: string[];
  /** Ids of existing memories this one replaces (the fact changed). */
  supersedes: string[];
  /** Ids of the notes it comes from. Without them, the whole batch counts as the source. */
  notes?: string[];
}

export interface Consolidator {
  distill(input: { episodes: { id: string; content: string }[]; existing: { id: string; gist: string }[] }): Promise<DistilledMemory[]>;
}

const SYSTEM = `You distill raw notes from a team into durable memories.
Return JSON: {"memories":[{"gist":string,"kind":"fact"|"decision"|"lesson"|"procedure","subjects":string[],"supersedes":string[],"notes":string[]}]}
Rules:
- One idea per memory, a self-contained sentence a newcomer understands. Keep the "why" of decisions.
- Skip chit-chat, transient status and anything personal. Never include names, emails or phones of customers.
- If a note changes an existing memory, put that memory's id in "supersedes". Do not repeat existing memories.
- "notes": ids of the notes each memory comes from.
- subjects: 1-4 short lowercase topic tags.`;

/** Any OpenAI-compatible chat endpoint (OpenAI, DeepSeek, OpenRouter, Ollama, vLLM…). */
export function httpConsolidator(opts: { url: string; model: string; key?: string }): Consolidator {
  return {
    async distill({ episodes, existing }) {
      const user = JSON.stringify({ notes: episodes, existing_memories: existing });
      const res = await fetch(`${opts.url.replace(/\/$/, '')}/chat/completions`, {
        method: 'POST',
        headers: { 'content-type': 'application/json', ...(opts.key ? { authorization: `Bearer ${opts.key}` } : {}) },
        body: JSON.stringify({
          model: opts.model,
          temperature: 0,
          response_format: { type: 'json_object' },
          messages: [
            { role: 'system', content: SYSTEM },
            { role: 'user', content: user },
          ],
        }),
        signal: AbortSignal.timeout(120_000),
      });
      if (!res.ok) throw new Error(`consolidation model answered ${res.status}`);
      const body = (await res.json()) as { choices: { message: { content: string } }[] };
      return parseDistilled(body.choices[0]?.message.content ?? '{}', new Set(existing.map((e) => e.id)), new Set(episodes.map((e) => e.id)));
    },
  };
}

const KINDS = new Set(['fact', 'decision', 'lesson', 'procedure']);

/** Trusts nothing from the model: unknown kinds fall back to fact, unknown ids are dropped. */
export function parseDistilled(raw: string, knownIds: Set<string>, knownNotes: Set<string> = new Set()): DistilledMemory[] {
  const parsed = JSON.parse(raw) as { memories?: unknown };
  if (!Array.isArray(parsed.memories)) return [];
  return parsed.memories.flatMap((m: Record<string, unknown>) => {
    if (typeof m.gist !== 'string' || m.gist.trim().length < 8) return [];
    return [
      {
        gist: m.gist.trim().slice(0, 1000),
        kind: (KINDS.has(m.kind as string) ? m.kind : 'fact') as MemoryKind,
        subjects: Array.isArray(m.subjects) ? m.subjects.filter((s): s is string => typeof s === 'string').map((s) => s.toLowerCase().slice(0, 40)).slice(0, 4) : [],
        supersedes: Array.isArray(m.supersedes) ? m.supersedes.filter((s): s is string => typeof s === 'string' && knownIds.has(s)) : [],
        notes: Array.isArray(m.notes) ? m.notes.filter((s): s is string => typeof s === 'string' && knownNotes.has(s)) : [],
      },
    ];
  });
}
