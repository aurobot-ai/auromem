-- The self-reference had no index: deleting a memory (`eraseSubject`) and `explain` scanned the
-- whole table once per row.
create index if not exists am_memories_superseded_by on am_memories (superseded_by) where superseded_by is not null;
