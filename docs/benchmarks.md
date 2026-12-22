# Benchmarks

Measured in December 2026 with auromem 0.2.0 on a MacBook (Apple M5, 16 GB), Postgres 17 with pgvector in Docker. Rerun them on your hardware before quoting them.

## Retrieval quality: LongMemEval-S

[LongMemEval](https://arxiv.org/abs/2410.10813) (Wu et al., ICLR 2025, MIT license) asks questions about long chat histories, about 48 conversations each. We measure whether `recall` brings back the conversations that hold the answer.

```bash
docker compose exec postgres createdb -U auromem lme
AUROMEM_BENCH_DATABASE_URL=postgres://auromem:changeme@127.0.0.1:55491/lme pnpm bench:longmemeval
```

The first run downloads the dataset (277 MB) and computes 90,000 embeddings, which takes around 8 minutes on that laptop. Later runs take about 20 seconds. Pass `Xenova/bge-small-en-v1.5` as an argument for the second model.

### multilingual-e5-small (the default local model)

| mode | recall_any@5 | recall_all@5 | recall_any@10 | recall_all@10 | MRR |
|---|---|---|---|---|---|
| lexical | 95.1 | 82.6 | 96.2 | 87.7 | 0.890 |
| semantic | 97.2 | 88.1 | 99.1 | 95.7 | 0.921 |
| hybrid | 97.2 | 89.1 | 98.5 | 94.5 | 0.931 |

| hybrid, by question type | n | recall_any@5 | recall_all@5 |
|---|---|---|---|
| knowledge-update | 72 | 100.0 | 98.6 |
| multi-session | 121 | 98.3 | 84.3 |
| single-session-assistant | 56 | 94.6 | 94.6 |
| single-session-preference | 30 | 90.0 | 90.0 |
| single-session-user | 64 | 100.0 | 100.0 |
| temporal-reasoning | 127 | 96.1 | 80.3 |

### bge-small-en-v1.5 (English only)

| mode | recall_any@5 | recall_all@5 | recall_any@10 | recall_all@10 | MRR |
|---|---|---|---|---|---|
| lexical | 95.1 | 82.8 | 96.2 | 87.9 | 0.888 |
| semantic | 97.9 | 91.7 | 98.3 | 96.4 | 0.923 |
| hybrid | 98.1 | 90.6 | 98.9 | 95.3 | 0.936 |

| hybrid, by question type | n | recall_any@5 | recall_all@5 |
|---|---|---|---|
| knowledge-update | 72 | 100.0 | 100.0 |
| multi-session | 121 | 99.2 | 85.1 |
| single-session-assistant | 56 | 94.6 | 94.6 |
| single-session-preference | 30 | 93.3 | 93.3 |
| single-session-user | 64 | 100.0 | 100.0 |
| temporal-reasoning | 127 | 97.6 | 83.5 |

- **recall_any@k**: at least one conversation with evidence is among the first k. **recall_all@k**: all of them are.
- Repeated runs move by about 0.2 points, because ties are broken by random ids.

### What changed from 0.1.0

Same data and model, before and after replacing Postgres' `ts_rank_cd` with BM25 weights and loosening the distance cut:

| | recall_any@5 | recall_all@5 | MRR |
|---|---|---|---|
| words only, 0.1.0 | 55.7 | 27.7 | 0.332 |
| words only, 0.2.0 | 95.1 | 82.6 | 0.890 |
| hybrid, 0.1.0 | 94.9 | 81.9 | 0.833 |
| hybrid, 0.2.0 | 97.2 | 89.1 | 0.931 |

### How to read these numbers

- **This is retrieval, not answer accuracy.** Many memory products publish the share of questions an LLM answers correctly after reading the memories. That is a different metric and cannot be compared with this one.
- Each user turn is stored as one memory, as in the paper's turn-level setup. Answers given by the assistant are not indexed.
- Turns are loaded straight into the table, so redaction, consolidation and the `remember` path are not part of the measurement.
- The 30 questions with no answer in the history are left out, because there is nothing to retrieve.
- The distance cut of the default model was loosened after seeing distances on this same dataset, so there is no held-out set for that one parameter. It is a loose cut, not a tuned one. Nothing else was fitted.
- With bge-small, fusing words and meaning is slightly worse than meaning alone on recall_all (90.6 against 91.7). Hybrid earns its place with exact names, codes and numbers, and when there is no embedding model.
- The weak spot is needing every conversation at once: 80 to 85% on temporal and multi-session questions.

## Latency

```bash
docker compose exec postgres createdb -U auromem perf
AUROMEM_BENCH_DATABASE_URL=postgres://auromem:changeme@127.0.0.1:55491/perf pnpm bench:latency 50000
```

50,000 memories in 20 scopes, 300 queries of 8 words, one at a time:

| mode | p50 | p95 | p99 |
|---|---|---|---|
| words | 4.4 ms | 8.8 ms | 11.9 ms |
| meaning | 3.4 ms | 5.2 ms | 8.1 ms |
| hybrid | 7.6 ms | 12.1 ms | 14.3 ms |

The corpus is synthetic: Zipf-distributed words and random 384-dimension vectors. Embedding the question is not included, since it depends on the model you choose.
