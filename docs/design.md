# Design notes

Decisions that are not obvious from the code, and the evidence behind them.

## Why similar memories are not merged

auromem 0.1.0 treated a new memory within a cosine distance of 0.06 of an existing one as the same idea: it reinforced the old one and dropped the new text. Many systems deduplicate this way. With real models it loses data, because a *changed* fact is often closer than a *rephrased* one:

| | multilingual-e5-small | bge-small-en-v1.5 |
|---|---|---|
| "The deploy window is **Tuesday** at 14:30" / "…is **Thursday** at 14:30" | 0.026 | 0.048 |
| "Las facturas se envían el día **1**" / "…el día **5**" | 0.038 | 0.057 |
| "We use Redis for the job queue" / "The job queue is backed by Redis" | **0.057** | **0.067** |
| "We use Redis…" / "We do **not** use Redis…" | 0.086 | 0.175 |

No threshold merges the third row without swallowing the first two. So only identical text is deduplicated. For anything close, `remember` stores the memory and returns the neighbours in `similar`, and the agent, which can read, decides whether to call it again with `supersedes`.

Distance is not enough to *notice* a change either. In the made-up company of `bench/company`, "the queue runs on Redis" and "the queue runs on Postgres, one service less to operate" are at 0.133, further apart than two different error codes (0.110). The share of words in common does separate them: every changed fact shares 42% or more, and no other pair in the same scope goes over 20%. So a memory is similar when it is close *or* shares 35% of its words. The cut comes from those few pairs, and a change told in completely different words still goes unnoticed.

## Words: BM25 without an extension

Postgres' `ts_rank_cd` does not know how common a word is. In "what did we decide about kubernetes", *what* and *did* weigh as much as *kubernetes*. On LongMemEval that alone kept the right conversation in the top 5 for only 55.7% of questions.

BM25 fixes it with inverse document frequencies, which normally need their own table or an extension. Postgres already has them: `ANALYZE` stores the most common lexemes of every `tsvector` column and their frequency in `pg_stats`. auromem reads its weights from there, with no extra writes and no extension, and the same benchmark goes to 95.1%.

The frequencies do a second job. Words present in more than 5% of the rows rank candidates but do not select them, so a question full of common words no longer has to score most of the table.

Punctuation is replaced by spaces before indexing, as it is in questions. Postgres otherwise reads `E-417` as the word `e` and the number `-417`, and `src/core.ts` as a single word, so asking for them found nothing.

Trade-offs: the statistics cover the whole database rather than one tenant, they are as fresh as the last `ANALYZE` (autovacuum runs it), and term repetition inside a memory is ignored, since memories are short.

## Meaning: loose cuts

Distances of right and wrong answers overlap. With multilingual-e5-small, the best correct turn sits at 0.138 in the median question but at 0.217 in the 99th percentile, while half of the wrong turns are under 0.228. Any cut that removes the noise also removes answers, so the cut only drops what is surely unrelated and the ranking does the work. Each model carries its own scale (`maxDistance` in the embedder), because a distance of 0.3 means "unrelated" in one and "very close" in another.

Models trained with instruction prefixes get them: questions and stored text are embedded differently.

## Fusion

The two lists are combined with Reciprocal Rank Fusion, which uses positions and not scores, so the two scales never have to be compared. Salience is worth half a position at the head of the list: it breaks ties and does not put a popular memory above a more relevant one.

Until 0.3.0 this was not what the code did. The database driver returns `bigint` as text, so `60 + "3"` was `"603"` and not 63. Results looked reasonable and the benchmark was good, which is why nobody noticed. It came out when a simulation of the fusion promised two points more than the real code gave.

With it fixed, we tried 25 combinations of the constant and the weight of words on half of LongMemEval-S (219 questions, multilingual-e5-small), and looked at the other 251 to check. Two combinations tied for the best recall_all@5 (91.8). We kept the one whose neighbours were good too; the other, constant 60 with words at 0.3, does worse on the second half (99.2 / 89.2 / 97.2).

| | recall_any@5 | recall_all@5 | recall_all@10 |
|---|---|---|---|
| constant 60, equal weights (the textbook values) | 97.6 | 89.2 | 94.4 |
| constant 10, words at 0.7 | 99.6 | 91.2 | 97.2 |

These are the numbers of that second half. bge-small-en-v1.5 was not used to choose either, and goes from 98.4 / 88.8 / 95.2 to 99.6 / 91.6 / 97.6 on the same half.

## What the model reads, its readers can read

Consolidation shows the model the memories it may need to update. Whatever a model reads can end up in what it writes, so that context is an access-control boundary: the [write-path leak](https://arxiv.org/abs/2612.12108) described for other systems. auromem had a version of it, because distilling notes for the whole team included the caller's own private memories. Now each audience is distilled apart, with context that everyone in it can already see, and only memories of that same audience can be closed. A test plays the worst possible model, one that copies everything it reads and closes everything it can.

## Filters the planner can estimate

Permission filters run inside the vector search. The first version checked scope prefixes with `left(scope, n) = …`. Postgres cannot estimate that expression, assumed almost no rows would match, and scanned the whole table instead of using the HNSW index: 30 ms over 20,000 rows. With the prefix operator `^@` it estimates well and uses the index: under 3 ms. A test checks the plan, because nothing else would show the regression.

## Two dates per fact

Memories have `valid_from` and `valid_to`. Superseding or forgetting closes a memory and never deletes it, which is what makes `asOf`, `restore` and `explain` possible. The dates record when auromem learned something, not when it became true in the world. Only `eraseSubject` deletes.
