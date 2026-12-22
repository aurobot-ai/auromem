# AGENTS.md

auromem is a public project: code, comments, commits and docs are in English, and nothing internal to Auro (data, names, infrastructure, private docs) goes in the repo.

## Layout

- `src/domain/`: pure rules (scopes, redaction, salience, ranking). No I/O.
- `src/core.ts`: the use cases and their SQL. `src/adapters/`: embedders and the consolidation model.
- `src/mcp/server.ts`: tool definitions. `src/cli.ts`: entry point.
- `migrations/`: the schema. `bench/`: reproducible benchmarks.

## Rules

- **Permissions live in SQL.** Every query on `am_memories` or `am_episodes` carries `ACCESS` (reads) or `WRITE_ACCESS` (writes). A new tool needs a test where an outsider fails to use it.
- **Redact before storing or sending** text to a model.
- **Never discard what someone wrote.** Similar memories are reported, not merged.
- **User text is never tsquery syntax**, and only validated constants are interpolated in SQL.
- **Every number in the docs comes from a script in `bench/`** and says how to reproduce it. If a change moves a number, update it, also when it gets worse.
- A change in ranking or SQL is measured before and after with `pnpm eval` and both benchmarks.
- **Only the memory.** Interfaces and connectors live in other repositories.
- What a model reads while writing a shared memory, every reader of that memory must be able to read.

## Workflow

Branch and pull request; nothing is pushed straight to `main`. Before opening it: `pnpm typecheck` and `pnpm test` with `AUROMEM_TEST_DATABASE_URL` set (see CONTRIBUTING.md).
