import { afterAll, beforeEach, describe, expect, it } from 'bun:test';
import { SQL } from 'bun';
import { ensureVectorSchema, VECTOR_SCHEMA_VERSION } from '../../vector/schema';

const url = process.env.VECTOR_DATABASE_URL;
if (url && !new URL(url).pathname.includes('test')) {
  throw new Error('VECTOR_DATABASE_URL must name a database whose name contains "test".');
}
const sql = url ? new SQL(url) : null;

describe.skipIf(!sql)('vector schema', () => {
  const db = sql!;

  beforeEach(async () => {
    await db`drop table if exists knowledge_chunk`;
    await db`drop table if exists schema_version`;
  });

  afterAll(() => db.close());

  async function indexes(): Promise<string[]> {
    const rows = await db`select indexdef from pg_indexes where tablename = 'knowledge_chunk'`;
    return rows.map((row: { indexdef: string }) => row.indexdef);
  }

  it('creates the chunks table once, and keeps its rows on the next start', async () => {
    expect(await ensureVectorSchema(db)).toBe(true);
    const embedding = `[${Array(1024).fill(0.1).join(',')}]`;
    await db`
      insert into knowledge_chunk
        (workspace_id, source_kind, source_id, chunk_index, content, content_hash, embedding)
      values (1, 'page', 1, 0, 'Acme', 'h', ${embedding}::vector)
    `;

    expect(await ensureVectorSchema(db)).toBe(false);
    expect((await db`select count(*)::int as n from knowledge_chunk`)[0].n).toBe(1);
    const defs = await indexes();
    expect(defs.some((def) => def.includes('hnsw') && def.includes('vector_cosine_ops'))).toBe(
      true,
    );
    expect(defs.some((def) => def.includes('gin_trgm_ops'))).toBe(true);
  });

  it('creates the schema once when replicas start together', async () => {
    const results = await Promise.all([1, 2, 3].map(() => ensureVectorSchema(db)));
    expect(results.filter(Boolean)).toHaveLength(1);
    expect((await db`select count(*)::int as n from schema_version`)[0].n).toBe(1);
  });

  it('drops the chunks of another schema version and asks for a full index', async () => {
    await ensureVectorSchema(db);
    await db`update schema_version set version = ${VECTOR_SCHEMA_VERSION - 1}`;
    await db`insert into knowledge_chunk
      (workspace_id, source_kind, source_id, chunk_index, content, content_hash, embedding)
      values (1, 'issue', 1, 0, 'x', 'h', ${`[${Array(1024).fill(0).join(',')}]`}::vector)`;

    expect(await ensureVectorSchema(db)).toBe(true);
    expect((await db`select count(*)::int as n from knowledge_chunk`)[0].n).toBe(0);
    expect((await db`select version from schema_version`)[0].version).toBe(VECTOR_SCHEMA_VERSION);
  });
});
