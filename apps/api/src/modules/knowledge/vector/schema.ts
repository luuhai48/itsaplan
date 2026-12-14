import type { SQL } from 'bun';

// Raise it with any change below. The table is then dropped and every source is indexed again.
export const VECTOR_SCHEMA_VERSION = 1;

// The vectors bge-m3 returns.
const DIMENSIONS = 1024;

// Any fixed key, so replicas that start together create the schema once.
const LOCK_KEY = 4_270_311;

// Creates the vector schema. Returns true when the chunks are new or were dropped, so every
// source has to be indexed.
export async function ensureVectorSchema(sql: SQL): Promise<boolean> {
  return sql.begin(async (tx) => {
    await tx`select pg_advisory_xact_lock(${LOCK_KEY})`;
    await tx`create extension if not exists vector`;
    await tx`create extension if not exists pg_trgm`;
    await tx`create table if not exists schema_version (version integer not null)`;
    const [row] = await tx`select version from schema_version`;
    if (row?.version === VECTOR_SCHEMA_VERSION) return false;

    await tx`drop table if exists knowledge_chunk`;
    await tx.unsafe(`
      create table knowledge_chunk (
        id bigserial primary key,
        workspace_id integer not null,
        project_id integer,
        source_kind text not null check (source_kind in ('page', 'issue')),
        source_id integer not null,
        chunk_index integer not null,
        content text not null,
        content_hash text not null,
        embedding vector(${DIMENSIONS}) not null,
        updated_at timestamptz not null default now(),
        unique (source_kind, source_id, chunk_index)
      )
    `);
    await tx`create index on knowledge_chunk using hnsw (embedding vector_cosine_ops)`;
    await tx`create index on knowledge_chunk (workspace_id, project_id)`;
    await tx`create index on knowledge_chunk using gin (content gin_trgm_ops)`;
    await tx`delete from schema_version`;
    await tx`insert into schema_version (version) values (${VECTOR_SCHEMA_VERSION})`;
    return true;
  });
}
