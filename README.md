# auromem

**Team memory for LLM agents, on the Postgres you already run.**
One MCP server gives Claude Code, Cursor, Codex, Copilot or any other MCP client a shared, permissioned memory for a whole team. It is built for speed, it keeps history and it forgets on purpose.

Built by [Auro](https://aurobot.ai) and Lucas Mella. It grew out of the memory Auro's agents use in production, rebuilt as a standalone project, and is a team-oriented sibling of [misMEM](https://github.com/lucasmella-stack/misMEM).

## What it does that other memories don't

| | auromem |
|---|---|
| **Hybrid recall in one SQL query** | Per layer (memories, laws), the lexical search (Postgres full text, strict AND that widens to OR only when it finds too little) and the semantic search (pgvector HNSW) are fused with Reciprocal Rank Fusion inside Postgres. Salience only breaks ties, so it never buries a more relevant hit. |
| **Bitemporal facts** | When a fact changes it is *superseded*, not overwritten. `recall` with `asOf` answers "what did we know on March 3rd?", and `restore` undoes a supersession. |
| **Provenance** | `explain` returns the memory, the raw notes it came from and the memories it replaced or was replaced by. |
| **Laws that need a second person** | Team rules are proposed, then ratified by someone other than the proposer. A ratified law governs its scope and every scope below it, and comes first in every recall. |
| **Scopes and permissions** | Multi-tenant, with scope trees (`eng/api`), grants per caller and private, scope or tenant visibility, enforced in SQL. |
| **Redaction before storage** | Emails, phone numbers, IDs, IBANs, card numbers (Luhn-checked), API keys, JWTs and private keys are replaced with `[email]`, `[card]` and so on before anything is written. |
| **Right to erasure** | `eraseSubject` hard-deletes every note and memory about a subject. |
| **Context budget** | `recall` packs hits into `budgetTokens` instead of returning a fixed top-k. |
| **Deduplication on write** | An exact or semantic near-duplicate reinforces the existing memory and inherits its sources instead of creating a copy. |
| **Use-based salience** | Reinforcement when a memory actually helped (at most once per hour, so loops cannot inflate it) and a 90-day half-life decay. Memories that fade are closed, never silently lost: `asOf` still sees them. |
| **Bring your own models** | Embeddings and consolidation work with any OpenAI-compatible endpoint (OpenAI, Ollama, vLLM, DeepSeek, OpenRouter…). Without them auromem still works, lexical only. |

## Quickstart

```bash
git clone https://github.com/aurobot-ai/auromem && cd auromem
docker compose up -d                       # Postgres 17 + pgvector on 127.0.0.1:55491
pnpm install && pnpm build
cp .env.example .env                       # edit if you want embeddings or consolidation
export $(grep -v '^#' .env | xargs)
node dist/cli.js migrate
```

Then add it to your MCP client:

```json
{
  "mcpServers": {
    "auromem": {
      "command": "node",
      "args": ["/path/to/auromem/dist/cli.js", "serve"],
      "env": {
        "AUROMEM_DATABASE_URL": "postgres://auromem:changeme@127.0.0.1:55491/auromem",
        "AUROMEM_USER": "you",
        "AUROMEM_GRANTS": "eng,product"
      }
    }
  }
}
```

## Tools

| Tool | What for |
|---|---|
| `map` | Which scopes have memory, top subjects, pending notes. Cheap; call it first. |
| `recall` | Hybrid search with laws first. Options: `scope`, `subjects`, `asOf`, `budgetTokens`. |
| `remember` | Store a clean idea. `supersedes` closes the facts it replaces. |
| `capture` | Store a raw note for later consolidation. |
| `consolidate` | Distill a scope's pending notes into memories with your model. |
| `reinforce` | Mark the memories that actually helped. |
| `explain` / `restore` | Provenance and undo. |
| `propose_law` / `decide_law` / `list_laws` | Team rules with a second-person check. |

Maintenance commands: `auromem consolidate <scope>`, `auromem embed` (backfills vectors) and `auromem forget` (closes faded memories). Run them from cron.

## How it works

```
notes (am_episodes) ──consolidate──▶ memories (am_memories) ──propose/ratify──▶ laws (am_laws)
     raw, redacted                    gist, salience, valid_from/valid_to        team rules
```

Each layer loses detail on purpose: raw notes are distilled, and only what keeps being useful survives. The three layers, Hebbian reinforcement and intentional forgetting come from misMEM. auromem moves them to Postgres for teams and adds the bitemporal model, provenance, laws, permissions and redaction.

## Performance

`pnpm bench 50000` seeds a synthetic corpus (Zipf vocabulary, 64-dim vectors) and times full `recall` calls. On a MacBook running Postgres in Docker, with 50,000 memories:

| p50 | p95 | p99 |
|---|---|---|
| 24 ms | 74 ms | 115 ms |

The vector side takes about 4 ms thanks to HNSW. Most of the time goes to the OR fallback of the lexical search when the query has very common words. Making that fallback aware of document frequency is the next item on the roadmap. Reproduce these numbers on your own hardware before quoting them.

## Development

```bash
docker compose up -d
AUROMEM_TEST_DATABASE_URL=postgres://auromem:changeme@127.0.0.1:55491/auromem pnpm test
```

Without `AUROMEM_TEST_DATABASE_URL` only the pure unit tests run. Integration tests use a fresh tenant per run.

## Roadmap

- Document-frequency-aware lexical fallback (p95 under 20 ms at 100k)
- Streamable HTTP transport with per-user tokens
- Retrieval benchmark on LongMemEval and LoCoMo
- Conflict detection: flag a new memory that contradicts a live one
- Graph viewer

## License

MIT. See [LICENSE](LICENSE) and [NOTICE](NOTICE).
