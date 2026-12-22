# auromem

[![ci](https://github.com/aurobot-ai/auromem/actions/workflows/ci.yml/badge.svg)](https://github.com/aurobot-ai/auromem/actions/workflows/ci.yml) [![License: MIT](https://img.shields.io/badge/license-MIT-blue.svg)](LICENSE)

**Shared memory for a team's LLM agents, on the Postgres you already run.**

An MCP server that gives Claude Code, Cursor, Codex or any other MCP client one permissioned memory for the whole team. It keeps the history of what changed, can say where each memory came from, and runs its embeddings on your machine if you want.

- **Finds it:** the right conversation is in the top 5 for **97.2%** of [LongMemEval](https://github.com/xiaowu0162/LongMemEval) questions, with a small multilingual model on a laptop CPU and no LLM in the loop.
- **Fast:** **8 ms** median and 12 ms p95 over 50,000 memories, not counting the embedding of the question.
- **Yours to check:** both numbers come from scripts in this repo. [How they are measured](docs/benchmarks.md).

Built by [Auro](https://aurobot.ai) and Lucas Mella. It grew out of the memory Auro's agents use in production, rebuilt as a standalone project, and is a team-oriented sibling of [misMEM](https://github.com/lucasmella-stack/misMEM).

## Quickstart

You need Node 22 or later, pnpm and Docker.

```bash
git clone https://github.com/aurobot-ai/auromem && cd auromem
docker compose up -d                 # Postgres 17 + pgvector on 127.0.0.1:55491
pnpm install && pnpm build
export AUROMEM_DATABASE_URL=postgres://auromem:changeme@127.0.0.1:55491/auromem
export AUROMEM_EMBED_URL=local       # semantic search in-process, no API key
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
        "AUROMEM_EMBED_URL": "local",
        "AUROMEM_USER": "you",
        "AUROMEM_GRANTS": "eng,product"
      }
    }
  }
}
```

The local model (about 145 MB) is downloaded from Hugging Face the first time it is used. To use another provider, point `AUROMEM_EMBED_URL` to any OpenAI-compatible endpoint; without it, auromem searches by words only. [.env.example](.env.example) lists every setting.

## What it does

| | |
|---|---|
| **Facts that change** | A new fact *supersedes* the old one instead of overwriting it. `recall` with `asOf` answers "what did we know on March 3rd?", and `restore` undoes the change. |
| **No silent merges** | When a new memory is close to an existing one, auromem stores it and shows both to the agent, which decides whether the fact changed. [Why distance alone cannot decide](docs/design.md#why-similar-memories-are-not-merged). |
| **Provenance** | `explain` returns a memory with the raw notes it came from and what it replaced. |
| **Laws** | Team rules that one person proposes and another ratifies. A law applies to its scope and everything below it, and comes first in every recall. |
| **Permissions** | Tenants, scope trees (`eng/api`), grants per caller and private memories, enforced in SQL. |
| **Redaction** | Emails, phone numbers, IDs, IBANs, card numbers and common secret formats are replaced with `[email]`, `[card]` and so on before anything is stored or sent to a model. |
| **Forgetting** | Memories that help are reinforced; the rest fade with a 90-day half-life and are closed, still readable with `asOf`. `eraseSubject` deletes for real. |
| **Context budget** | `recall` can fill a token budget instead of returning a fixed number of hits. |

## Tools

| Tool | What for |
|---|---|
| `map` | Which scopes have memory, top subjects, pending notes. Cheap; call it first. |
| `recall` | Search, laws first. Options: `scope`, `subjects`, `asOf`, `budgetTokens`, `limit`. |
| `remember` | Store a clean idea. `supersedes` closes the facts it replaces. |
| `capture` | Store a raw note to distill later. |
| `consolidate` | Distill a scope's pending notes into memories with your model. |
| `reinforce` | Mark the memories that actually helped. |
| `explain` / `restore` | Provenance and undo. |
| `propose_law` / `decide_law` / `list_laws` | Team rules. |

For cron: `auromem consolidate <scope>`, `auromem embed` (adds missing vectors) and `auromem forget` (closes faded memories). It also works as a library: see [src/index.ts](src/index.ts).

## How it works

```mermaid
flowchart LR
  N[Raw notes<br/>redacted] -->|consolidate| M[Memories<br/>valid from / to, salience]
  A[Agent] -->|remember| M
  M -->|propose, then ratify| L[Laws]
  Q[Question] --> W[Words<br/>BM25 weights]
  Q --> S[Meaning<br/>pgvector HNSW]
  M --> W & S
  W & S --> F[Rank fusion] --> R[Laws + memories]
  L --> R
```

The three layers, reinforcement by use and intentional forgetting come from misMEM. [docs/design.md](docs/design.md) explains the decisions behind the rest, including what we got wrong first.

## Security model

- Permissions are enforced by auromem on every tool call, so they hold against the agent itself and against injected text driving its tools.
- They do not hold against someone holding `AUROMEM_DATABASE_URL`: that is direct database access. Today every client that runs auromem has it, so grants keep agents in their lane but do not isolate people who distrust each other. The HTTP transport on the roadmap closes that gap.
- Reading follows grants, with `tenant` visibility readable by everyone in the tenant. Writing always needs a grant on the memory's own scope.
- A law of a parent scope is visible to callers who only hold a child scope, because it governs them.
- Consolidation only sends the model notes the caller may read, and the resulting memory is as restricted as its most restricted note.
- Redaction is pattern-based. It catches common formats, not every secret or every name.

## Roadmap

- HTTP transport with a token per user, so clients never see the database
- npm package
- Better recall for questions that need several conversations or dates, today's weakest spot
- End-to-end answer accuracy on LongMemEval, not only retrieval
- Memory viewer

## Contributing

See [CONTRIBUTING.md](CONTRIBUTING.md). To report a vulnerability, see [SECURITY.md](SECURITY.md).

## License

MIT. See [LICENSE](LICENSE) and [NOTICE](NOTICE).
