import { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js';
import { z } from 'zod';
import type { AuroMem } from '../core.js';
import type { Caller } from '../domain/types.js';

const INSTRUCTIONS = `auromem is the shared memory of your team.
- Before answering about a project, decision or "how does X work", call recall with a scope. Laws come first: they are team rules, follow them. Memories are the closest ones found, best first: ignore those that do not answer the question.
- When a decision with its why, a root cause or a hard-won finding appears, call remember: one idea per call, a sentence that stands alone.
- If a fact changed, remember the new one with supersedes=[old id]; history stays readable with asOf.
- When remember returns similar memories, read them: if one is now outdated, call remember again with the same text plus supersedes=[its id].
- After a recalled memory actually helped, call reinforce with its id. Unused memories fade.
- Never store personal details or customer contact data: the lesson, not the person.`;

const scope = z.string().describe('Slash path like team/project');

function ok(data: unknown) {
  return { content: [{ type: 'text' as const, text: JSON.stringify(data, null, 1) }] };
}

async function run(fn: () => Promise<unknown>) {
  try {
    return ok(await fn());
  } catch (err) {
    return { isError: true, content: [{ type: 'text' as const, text: err instanceof Error ? err.message : String(err) }] };
  }
}

export function buildServer(mem: AuroMem, caller: Caller, version: string): McpServer {
  const server = new McpServer({ name: 'auromem', version }, { instructions: INSTRUCTIONS });

  server.registerTool('recall', {
    description: 'Hybrid search (lexical + semantic, fused) over memories and ratified laws you can see. Use budgetTokens to fit your context.',
    inputSchema: {
      query: z.string(),
      scope: scope.optional(),
      subjects: z.array(z.string()).optional(),
      asOf: z.string().datetime().optional().describe('Read memory as it was at this ISO instant'),
      budgetTokens: z.number().int().min(50).max(20000).optional(),
      limit: z.number().int().min(1).max(50).optional(),
    },
    annotations: { readOnlyHint: true },
  }, (a) => run(() => mem.recall(caller, a)));

  server.registerTool('remember', {
    description: 'Store a durable memory. An exact duplicate reinforces the existing one; close ones come back in `similar` because the new memory may repeat or contradict them.',
    inputSchema: {
      scope,
      gist: z.string().min(8).max(1000),
      kind: z.enum(['fact', 'decision', 'lesson', 'procedure']).optional(),
      subjects: z.array(z.string().max(40)).max(6).optional(),
      visibility: z.enum(['private', 'scope', 'tenant']).optional(),
      supersedes: z.array(z.string().uuid()).optional(),
    },
  }, (a) => run(() => mem.remember(caller, a)));

  server.registerTool('capture', {
    description: 'Store a raw note to be distilled later by consolidate. Use remember when you already have the clean idea.',
    inputSchema: { scope, content: z.string().min(1).max(20000), subjects: z.array(z.string().max(40)).max(6).optional(), visibility: z.enum(['private', 'scope', 'tenant']).optional() },
  }, (a) => run(() => mem.capture(caller, a)));

  server.registerTool('reinforce', {
    description: 'Mark recalled memories that actually helped. One boost per memory per hour.',
    inputSchema: { ids: z.array(z.string().uuid()).min(1).max(50) },
  }, (a) => run(async () => ({ reinforced: await mem.reinforce(caller, a.ids) })));

  server.registerTool('explain', {
    description: 'Why we know this: the memory, its source notes and what it replaced or was replaced by.',
    inputSchema: { id: z.string().uuid() },
    annotations: { readOnlyHint: true },
  }, (a) => run(() => mem.explain(caller, a.id)));

  server.registerTool('restore', {
    description: 'Undo a supersession: the old memory becomes live again and its replacement is closed.',
    inputSchema: { id: z.string().uuid() },
  }, (a) => run(() => mem.restore(caller, a.id)));

  server.registerTool('map', {
    description: 'Which scopes have memory, how much, top subjects and pending notes. Cheap; call it first.',
    inputSchema: { scope: scope.optional() },
    annotations: { readOnlyHint: true },
  }, (a) => run(() => mem.map(caller, a.scope)));

  server.registerTool('consolidate', {
    description: 'Distill pending notes of a scope into memories with the configured model.',
    inputSchema: { scope },
  }, (a) => run(() => mem.consolidate(caller, a.scope)));

  server.registerTool('propose_law', {
    description: 'Propose a team rule backed by memories. Someone else must ratify it.',
    inputSchema: { scope, statement: z.string().min(8).max(500), evidence: z.array(z.string().uuid()).optional() },
  }, (a) => run(() => mem.proposeLaw(caller, a)));

  server.registerTool('decide_law', {
    description: 'Ratify a proposed law or retire a law.',
    inputSchema: { id: z.string().uuid(), decision: z.enum(['ratified', 'retired']) },
  }, (a) => run(() => mem.decideLaw(caller, a.id, a.decision)));

  server.registerTool('list_laws', {
    description: 'List laws by scope and status.',
    inputSchema: { scope: scope.optional(), status: z.enum(['proposed', 'ratified', 'retired']).optional() },
    annotations: { readOnlyHint: true },
  }, (a) => run(() => mem.listLaws(caller, a)));

  return server;
}
