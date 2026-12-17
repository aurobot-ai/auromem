-- auromem schema. {{DIM}} and {{TS}} are filled by `auromem migrate`
-- (embedding dimension and text search configuration).
create extension if not exists vector;

create table if not exists am_episodes (
  id uuid primary key default gen_random_uuid(),
  tenant text not null,
  scope text not null,
  author text,
  visibility text not null default 'scope' check (visibility in ('private','scope','tenant')),
  content text not null,
  subjects text[] not null default '{}',
  created_at timestamptz not null default now(),
  consolidated_at timestamptz
);
create index if not exists am_episodes_pending on am_episodes (tenant, scope) where consolidated_at is null;
create index if not exists am_episodes_subjects on am_episodes using gin (subjects);

create table if not exists am_memories (
  id uuid primary key default gen_random_uuid(),
  tenant text not null,
  scope text not null,
  kind text not null default 'fact' check (kind in ('fact','decision','lesson','procedure')),
  gist text not null,
  subjects text[] not null default '{}',
  visibility text not null default 'scope' check (visibility in ('private','scope','tenant')),
  author text,
  salience real not null default 0.5,
  salience_at timestamptz not null default now(),
  valid_from timestamptz not null default now(),
  valid_to timestamptz,
  superseded_by uuid references am_memories(id),
  source_episodes uuid[] not null default '{}',
  content_hash text not null,
  embedding vector({{DIM}}),
  tsv tsvector generated always as (to_tsvector('{{TS}}'::regconfig, gist)) stored,
  created_at timestamptz not null default now()
);
-- One live copy per text and audience: a private memory never collides with someone else's.
create unique index if not exists am_memories_live_hash on am_memories
  (tenant, scope, visibility, (case when visibility = 'private' then author else '' end), content_hash) where valid_to is null;
create index if not exists am_memories_scope on am_memories (tenant, scope) where valid_to is null;
create index if not exists am_memories_tsv on am_memories using gin (tsv);
create index if not exists am_memories_subjects on am_memories using gin (subjects);
create index if not exists am_memories_vec on am_memories using hnsw (embedding vector_cosine_ops);

create table if not exists am_laws (
  id uuid primary key default gen_random_uuid(),
  tenant text not null,
  scope text not null,
  statement text not null,
  status text not null default 'proposed' check (status in ('proposed','ratified','retired')),
  evidence uuid[] not null default '{}',
  proposed_by text,
  ratified_by text,
  embedding vector({{DIM}}),
  tsv tsvector generated always as (to_tsvector('{{TS}}'::regconfig, statement)) stored,
  created_at timestamptz not null default now(),
  decided_at timestamptz
);
create index if not exists am_laws_scope on am_laws (tenant, scope, status);
create index if not exists am_laws_tsv on am_laws using gin (tsv);

create table if not exists am_meta (key text primary key, value text not null);
