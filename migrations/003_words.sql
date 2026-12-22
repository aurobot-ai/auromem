-- Postgres reads "E-417" as the number -417 and "src/core.ts" as one word, so searching for the
-- code or the file name found nothing. Punctuation becomes a space, as it already does in queries.
drop index if exists am_memories_tsv;
drop index if exists am_laws_tsv;
alter table am_memories drop column tsv;
alter table am_laws drop column tsv;
alter table am_memories add column tsv tsvector generated always as
  (to_tsvector('{{TS}}'::regconfig, translate(gist, $p$!"#$%&'()*+,-./:;<=>?@[\]^_`{|}~$p$, repeat(' ', 32)))) stored;
alter table am_laws add column tsv tsvector generated always as
  (to_tsvector('{{TS}}'::regconfig, translate(statement, $p$!"#$%&'()*+,-./:;<=>?@[\]^_`{|}~$p$, repeat(' ', 32)))) stored;
create index am_memories_tsv on am_memories using gin (tsv);
create index am_laws_tsv on am_laws using gin (tsv);
-- The word weights come from these statistics, and a new column has none.
analyze am_memories;
