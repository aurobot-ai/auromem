# Changelog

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
