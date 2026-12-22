# Contributing

auromem is only a memory, and we want it to be a very good one. The most useful contribution makes it find, forget, connect or protect better. Issues and pull requests are welcome. For anything bigger than a fix, open an issue first so we can agree on the approach.

## Make the memory better

`bench/company` is a made-up company: 8 people, 6 teams, 56 memories and 46 questions. It checks whether auromem finds what each person needs, notices changed facts and keeps teams apart. It takes seconds:

```bash
docker compose exec postgres createdb -U auromem company
export AUROMEM_BENCH_DATABASE_URL=postgres://auromem:changeme@127.0.0.1:55491/company
pnpm eval --verbose          # prints every question it fails
pnpm eval --words --verbose  # the same without an embedding model
```

1. Pick a question it fails, or add one to `bench/company/data.ts`. **A case auromem fails is a contribution by itself**, even without the fix.
2. Change the memory: ranking and SQL are in `src/core.ts`, the pure rules in `src/domain/`, the models in `src/adapters/`.
3. Run `pnpm eval` again, and [LongMemEval](docs/benchmarks.md) to see that the gain is not only on these 46 questions.
4. If you tune a number, choose it on half of the data and check it on the other half. Say how you did it.

Leaks are never traded for anything: one leak fails the build, however much the rest improves.

## Out of scope

Dashboards, apps, and connectors to Drive, Slack, email and the like. They are worth building on top of auromem, in their own repository.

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

The [open problems](README.md#what-we-are-working-on) are the best places to start.
