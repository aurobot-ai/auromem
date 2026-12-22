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

## Words: BM25 without an extension

Postgres' `ts_rank_cd` does not know how common a word is. In "what did we decide about kubernetes", *what* and *did* weigh as much as *kubernetes*. On LongMemEval that alone kept the right conversation in the top 5 for only 55.7% of questions.

BM25 fixes it with inverse document frequencies, which normally need their own table or an extension. Postgres already has them: `ANALYZE` stores the most common lexemes of every `tsvector` column and their frequency in `pg_stats`. auromem reads its weights from there, with no extra writes and no extension, and the same benchmark goes to 95.1%.

The frequencies do a second job. Words present in more than 5% of the rows rank candidates but do not select them, so a question full of common words no longer has to score most of the table.

Trade-offs: the statistics cover the whole database rather than one tenant, they are as fresh as the last `ANALYZE` (autovacuum runs it), and term repetition inside a memory is ignored, since memories are short.

## Meaning: loose cuts

Distances of right and wrong answers overlap. With multilingual-e5-small, the best correct turn sits at 0.138 in the median question but at 0.217 in the 99th percentile, while half of the wrong turns are under 0.228. Any cut that removes the noise also removes answers, so the cut only drops what is surely unrelated and the ranking does the work. Each model carries its own scale (`maxDistance` in the embedder), because a distance of 0.3 means "unrelated" in one and "very close" in another.

Models trained with instruction prefixes get them: questions and stored text are embedded differently.

## Fusion

The two lists are combined with Reciprocal Rank Fusion, which uses positions and not scores, so the two scales never have to be compared. Salience is worth half a position: it breaks ties and never puts a popular memory above a more relevant one.

## Filters the planner can estimate

Permission filters run inside the vector search. The first version checked scope prefixes with `left(scope, n) = …`. Postgres cannot estimate that expression, assumed almost no rows would match, and scanned the whole table instead of using the HNSW index: 30 ms over 20,000 rows. With the prefix operator `^@` it estimates well and uses the index: under 3 ms. A test checks the plan, because nothing else would show the regression.

## Two dates per fact

Memories have `valid_from` and `valid_to`. Superseding or forgetting closes a memory and never deletes it, which is what makes `asOf`, `restore` and `explain` possible. The dates record when auromem learned something, not when it became true in the world. Only `eraseSubject` deletes.
