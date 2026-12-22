# Contributing

Issues and pull requests are welcome. For anything bigger than a fix, open an issue first so we can agree on the approach.

## Setup

You need Node 22 or later, pnpm and Docker.

```bash
pnpm install
docker compose up -d
docker compose exec postgres createdb -U auromem test
export AUROMEM_TEST_DATABASE_URL=postgres://auromem:changeme@127.0.0.1:55491/test
pnpm typecheck && pnpm test
```

The integration tests create their schema with 64-dimension vectors, so give them their own database. Without `AUROMEM_TEST_DATABASE_URL` only the unit tests run.

## What we look for

- A test that fails without your change. If it touches permissions, include the case of someone who must not get through.
- If it touches ranking or SQL, the output of the [benchmarks](docs/benchmarks.md) before and after. A result that gets worse is useful too: say so.
- Short comments that explain why, not what.

Good places to start are the [roadmap](README.md#roadmap) items and new models in `src/adapters/localEmbedder.ts`.
