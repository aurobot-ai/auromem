# Changelog

## 0.3.0

Run `auromem migrate` after updating. It rebuilds the word index: about 20 seconds with 50,000 memories.

### Fixed
- **The fusion of words and meaning was miscalculated.** Postgres returned the positions as text and they were concatenated instead of added, so positions from 10 on lost most of their weight and a popular memory could outrank a more relevant one.
- **Consolidation could copy a private memory into a shared one.** The model read the caller's private memories while distilling notes for everyone. Each audience is now distilled apart.
- One private note no longer makes private everything distilled with it.
- Codes, versions and file names such as `E-417` or `src/pump.ts` are found by their words.
- Deleting memories and `explain` no longer scan the whole table for each one.

### Added
- `pnpm eval`: memory quality for a made-up company, in seconds. It runs in CI and one leak fails the build.
- `remember` also notices changed facts by the words they share, with or without embeddings. `similar` includes `overlap`, and `distance` is null without embeddings.
- Memories remember which notes of the batch they come from, not the whole batch, when the model says so.
- `recall` can filter by `visibility` (library only).

### Changed
- Fusion gives less weight to words than to meaning: 97.2% to 98.3% recall_any@5 and 89.1% to 91.5% recall_all@5 on LongMemEval-S, together with the fix above.
- Migrations are recorded, so each one runs once.

## 0.2.0

### Fixed
- **A changed fact could be lost.** `remember` merged memories that were only similar, so "deploys on Thursday" could be dropped in favour of "deploys on Tuesday". Only identical text is deduplicated now; close memories come back in `similar`. The `merged` status is gone.
- Superseding with text that is already stored now closes the old memory instead of ignoring it.
- The default embedding dimension matches the default model.

### Added
- Local embeddings with `AUROMEM_EMBED_URL=local`: no API key, and no text leaves the machine.
- Reproducible benchmarks for retrieval quality (LongMemEval) and latency.
- `openPool` for library users, with the pgvector settings recall relies on.

### Changed
- Word search ranks with BM25 weights taken from Postgres' own statistics: 55.7% to 95.1% recall_any@5 on LongMemEval-S.
- Scoped searches use the vector index instead of scanning the table.
- Distance cuts are set per model and are looser.

## 0.1.0

First version.
