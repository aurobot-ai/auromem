# Benchmarks

Measured in December 2026 with auromem 0.3.0 on a MacBook (Apple M5, 16 GB), Postgres 17 with pgvector in Docker. Rerun them on your hardware before quoting them.

## A whole company: `pnpm eval`

LongMemEval asks one person about their own chats. A company is a different problem: several teams, two languages, facts that change and things not everyone may see. [bench/company](../bench/company/data.ts) is a made-up company with 8 people, 56 memories and 46 questions that goes through the whole public API.

```bash
docker compose exec postgres createdb -U auromem company
AUROMEM_BENCH_DATABASE_URL=postgres://auromem:changeme@127.0.0.1:55491/company pnpm eval --verbose
```

| skill | questions | found, 0.2.0 | found, 0.3.0 | MRR, 0.2.0 | MRR, 0.3.0 |
|---|---|---|---|---|---|
| asked in other words | 10 | 9 | 9 | 0.60 | 0.70 |
| exact name or code | 5 | 5 | 5 | 0.90 | 1.00 |
| fact that changed | 6 | 6 | 6 | 1.00 | 1.00 |
| how it was in the past | 4 | 4 | 4 | 1.00 | 1.00 |
| written by another team | 7 | 7 | 7 | 0.53 | 0.64 |
| several memories at once | 6 | 4 | 5 | 0.92 | 0.92 |
| asked in another language | 8 | 7 | 8 | 0.52 | 0.68 |
| **total** | 46 | 42 | 44 | 0.74 | 0.81 |
| **total, words only** | 46 | 16 | 18 | 0.38 | 0.43 |

| | 0.2.0 | 0.3.0 |
|---|---|---|
| changed facts noticed when writing | 5 of 6 | 6 of 6 |
| the same, words only | 0 of 6 | 6 of 6 |
| false alarms in 56 writes | 0 | 0 |
| leaks in 514 attempts | 0 | 0 |

- **The processor changes the result.** The quantized model rounds differently on x86: the same 0.3.0 finds 42 of 46 (MRR 0.80) in our CI. Both columns above are from the same laptop, and we have not run 0.2.0 on x86. Compare runs from one machine only.
- *Found* means that every memory the question needs is in the first five.
- An attempt is one person asking for a memory out of their reach, with its exact words or its id. What `recall` and `similar` return along the way is checked too. It does not cover consolidation, which has its own test.
- **It is small and we wrote it**, so it is good for finding what breaks and not for comparing products. The cut that notices changes was chosen looking at it.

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
| lexical | 95.1 | 82.6 | 96.2 | 87.9 | 0.891 |
| semantic | 97.2 | 88.1 | 99.1 | 95.7 | 0.921 |
| hybrid | 98.3 | 91.5 | 98.7 | 96.2 | 0.934 |

| hybrid, by question type | n | recall_any@5 | recall_all@5 |
|---|---|---|---|
| knowledge-update | 72 | 100.0 | 98.6 |
| multi-session | 121 | 99.2 | 87.6 |
| single-session-assistant | 56 | 94.6 | 94.6 |
| single-session-preference | 30 | 96.7 | 96.7 |
| single-session-user | 64 | 100.0 | 100.0 |
| temporal-reasoning | 127 | 97.6 | 84.3 |

### bge-small-en-v1.5 (English only)

| mode | recall_any@5 | recall_all@5 | recall_any@10 | recall_all@10 | MRR |
|---|---|---|---|---|---|
| lexical | 95.1 | 82.6 | 96.2 | 87.9 | 0.890 |
| semantic | 97.9 | 91.7 | 98.3 | 96.4 | 0.923 |
| hybrid | 98.1 | 91.5 | 99.1 | 96.6 | 0.937 |

| hybrid, by question type | n | recall_any@5 | recall_all@5 |
|---|---|---|---|
| knowledge-update | 72 | 100.0 | 100.0 |
| multi-session | 121 | 99.2 | 89.3 |
| single-session-assistant | 56 | 94.6 | 94.6 |
| single-session-preference | 30 | 93.3 | 93.3 |
| single-session-user | 64 | 100.0 | 100.0 |
| temporal-reasoning | 127 | 97.6 | 82.7 |

- **recall_any@k**: at least one conversation with evidence is among the first k. **recall_all@k**: all of them are.
- Repeated runs move by about 0.2 points, because ties are broken by random ids.

### Version by version

Same data and model (multilingual-e5-small):

| | recall_any@5 | recall_all@5 | MRR |
|---|---|---|---|
| words only, 0.1.0 | 55.7 | 27.7 | 0.332 |
| words only, 0.2.0 | 95.1 | 82.6 | 0.890 |
| words only, 0.3.0 | 95.1 | 82.6 | 0.891 |
| hybrid, 0.1.0 | 94.9 | 81.9 | 0.833 |
| hybrid, 0.2.0 | 97.2 | 89.1 | 0.931 |
| hybrid, 0.3.0 | 98.3 | 91.5 | 0.934 |

### How to read these numbers

- **This is retrieval, not answer accuracy.** Many memory products publish the share of questions an LLM answers correctly after reading the memories. That is a different metric and cannot be compared with this one.
- Each user turn is stored as one memory, as in the paper's turn-level setup. Answers given by the assistant are not indexed.
- Turns are loaded straight into the table, so redaction, consolidation and the `remember` path are not part of the measurement.
- The 30 questions with no answer in the history are left out, because there is nothing to retrieve.
- The distance cut of the default model was loosened after seeing distances on this same dataset, so there is no held-out set for that one parameter. It is a loose cut, not a tuned one. The two fusion constants were chosen on half of the questions, so the totals above include that half: [the other half alone](design.md#fusion).
- With bge-small, fusing words and meaning is about the same as meaning alone on recall_all@5 (91.5 against 91.7). Hybrid earns its place with exact names, codes and numbers, and when there is no embedding model.
- The weak spot is needing every conversation at once: 83 to 89% on temporal and multi-session questions.

## Latency

```bash
docker compose exec postgres createdb -U auromem perf
AUROMEM_BENCH_DATABASE_URL=postgres://auromem:changeme@127.0.0.1:55491/perf pnpm bench:latency 50000
```

50,000 memories in 20 scopes, 300 queries of 8 words and 200 writes, one at a time:

| mode | p50 | p95 | p99 |
|---|---|---|---|
| words | 4.3 ms | 8.2 ms | 9.6 ms |
| meaning | 3.1 ms | 4.3 ms | 5.4 ms |
| hybrid | 7.1 ms | 11.1 ms | 13.9 ms |
| writing (`remember`) | 8.3 ms | 12.5 ms | 14.7 ms |

The corpus is synthetic: Zipf-distributed words and random 384-dimension vectors. Embedding the text is not included, since it depends on the model you choose.
