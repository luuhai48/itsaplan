import type { SQL } from 'bun';
import { db, knowledgeJob } from '@repo/db';
import { and, eq, sql } from 'drizzle-orm';
import { chunkText } from './chunk';
import { embed } from './embed';
import { ensureVectorSchema } from './schema';

type SourceKind = 'page' | 'issue' | 'doc';

interface Job {
  sourceKind: SourceKind;
  sourceId: number;
  attempts: number;
  queuedAt: string;
}

type Source = {
  workspaceId: number;
  projectId: number | null;
  title: string;
  text: string;
};

const BATCH = 16;
const LEASE = '2 minutes';
const MAX_BACKOFF_SEC = 3_600;

// Takes up to BATCH due jobs for this replica. A job whose lease ran out, as when a replica
// stopped mid-way, is taken again.
async function claimJobs(): Promise<Job[]> {
  const rows = await db.execute<{
    source_kind: SourceKind;
    source_id: number;
    attempts: number;
    queued_at: string;
  }>(sql`
    UPDATE knowledge_job AS j
    SET locked_until = now() + ${LEASE}::interval
    FROM (
      SELECT source_kind, source_id FROM knowledge_job
      WHERE next_attempt_at <= now() AND (locked_until IS NULL OR locked_until < now())
      ORDER BY next_attempt_at
      LIMIT ${BATCH}
      FOR UPDATE SKIP LOCKED
    ) AS due
    WHERE j.source_kind = due.source_kind AND j.source_id = due.source_id
    RETURNING j.source_kind, j.source_id, j.attempts, j.queued_at::text AS queued_at`);
  return rows.map((row) => ({
    sourceKind: row.source_kind,
    sourceId: row.source_id,
    attempts: row.attempts,
    queuedAt: row.queued_at,
  }));
}

const SOURCE_QUERIES = {
  page: (id: number) => sql`
    SELECT p.workspace_id AS "workspaceId", NULL::int AS "projectId", p.title, p.content AS text
    FROM knowledge_page p
    JOIN workspace_knowledge wk ON wk.workspace_id = p.workspace_id AND wk.enabled
    WHERE p.id = ${id} AND p.archived_at IS NULL`,
  issue: (id: number) => sql`
    SELECT t.workspace_id AS "workspaceId", i.project_id AS "projectId",
      i.title, i.description AS text
    FROM issue i
    JOIN project pr ON pr.id = i.project_id AND pr.archived_at IS NULL
    JOIN team t ON t.id = pr.team_id
    JOIN workspace_knowledge wk ON wk.workspace_id = t.workspace_id AND wk.enabled
    WHERE i.id = ${id} AND i.archived_at IS NULL`,
  doc: (id: number) => sql`
    SELECT t.workspace_id AS "workspaceId", d.project_id AS "projectId",
      d.title, d.content AS text
    FROM project_document d
    JOIN project pr ON pr.id = d.project_id AND pr.archived_at IS NULL
    JOIN team t ON t.id = pr.team_id
    JOIN workspace_knowledge wk ON wk.workspace_id = t.workspace_id AND wk.enabled
    WHERE d.id = ${id} AND d.archived_at IS NULL`,
};

// The text to index, or null when the source is gone or not indexed: an archived source, an
// issue or document of an archived project, or a workspace whose knowledge base is off. Who may
// read a document is checked when searching, so a private one is indexed too.
async function readSource(kind: SourceKind, id: number): Promise<Source | null> {
  const [row] = await db.execute<Source>(SOURCE_QUERIES[kind](id));
  return row ?? null;
}

// Replaces a source's chunks. Only chunks whose text changed are sent to the embedding server.
async function indexSource(vectors: SQL, kind: SourceKind, id: number): Promise<void> {
  const source = await readSource(kind, id);
  if (!source) {
    await vectors`DELETE FROM knowledge_chunk WHERE source_kind = ${kind} AND source_id = ${id}`;
    return;
  }
  const chunks = chunkText(source.title, source.text);
  const stored: { content_hash: string; embedding: string }[] = await vectors`
    SELECT content_hash, embedding::text AS embedding FROM knowledge_chunk
    WHERE source_kind = ${kind} AND source_id = ${id}`;
  const known = new Map(stored.map((row) => [row.content_hash, row.embedding]));
  const fresh = chunks.filter((chunk) => !known.has(chunk.contentHash));
  const embedded = await embed(fresh.map((chunk) => chunk.content));
  fresh.forEach((chunk, i) => known.set(chunk.contentHash, `[${embedded[i]!.join(',')}]`));

  await vectors.begin(async (tx) => {
    await tx`DELETE FROM knowledge_chunk WHERE source_kind = ${kind} AND source_id = ${id}`;
    for (const [index, chunk] of chunks.entries()) {
      await tx`
        INSERT INTO knowledge_chunk (workspace_id, project_id, source_kind, source_id,
          chunk_index, content, content_hash, embedding)
        VALUES (${source.workspaceId}, ${source.projectId}, ${kind}, ${id}, ${index},
          ${chunk.content}, ${chunk.contentHash}, ${known.get(chunk.contentHash)}::vector)`;
    }
  });
}

// A done job is deleted only while no change came in during indexing; otherwise it is freed for
// the next tick.
async function finish(job: Job, error: unknown): Promise<void> {
  const match = and(
    eq(knowledgeJob.sourceKind, job.sourceKind),
    eq(knowledgeJob.sourceId, job.sourceId),
  );
  if (!error) {
    const deleted = await db
      .delete(knowledgeJob)
      .where(and(match, sql`${knowledgeJob.queuedAt} = ${job.queuedAt}::timestamptz`))
      .returning({ id: knowledgeJob.sourceId });
    if (deleted.length === 0) await db.update(knowledgeJob).set({ lockedUntil: null }).where(match);
    return;
  }
  const backoff = Math.min(30 * 2 ** job.attempts, MAX_BACKOFF_SEC);
  await db
    .update(knowledgeJob)
    .set({
      attempts: job.attempts + 1,
      lastError: error instanceof Error ? error.message.slice(0, 500) : String(error),
      nextAttemptAt: sql`now() + make_interval(secs => ${backoff})`,
      lockedUntil: null,
    })
    .where(match);
}

// Indexes one batch of due jobs. Returns how many it took, so the caller runs again at once while
// work is waiting.
export async function indexDueJobs(vectors: SQL): Promise<number> {
  const jobs = await claimJobs();
  for (const job of jobs) {
    let error: unknown = null;
    try {
      await indexSource(vectors, job.sourceKind, job.sourceId);
    } catch (caught) {
      error = caught;
    }
    await finish(job, error);
  }
  return jobs.length;
}

// Queues every source the index covers, after the vector schema was created or dropped.
export async function queueAll(): Promise<void> {
  await db.execute(sql`
    SELECT queue_knowledge_job('page', ARRAY(
      SELECT p.id FROM knowledge_page p
      JOIN workspace_knowledge wk ON wk.workspace_id = p.workspace_id AND wk.enabled))`);
  await db.execute(sql`
    SELECT queue_knowledge_job('issue', ARRAY(
      SELECT i.id FROM issue i
      JOIN project pr ON pr.id = i.project_id
      JOIN team t ON t.id = pr.team_id
      JOIN workspace_knowledge wk ON wk.workspace_id = t.workspace_id AND wk.enabled))`);
  await db.execute(sql`
    SELECT queue_knowledge_job('doc', ARRAY(
      SELECT d.id FROM project_document d
      JOIN project pr ON pr.id = d.project_id
      JOIN team t ON t.id = pr.team_id
      JOIN workspace_knowledge wk ON wk.workspace_id = t.workspace_id AND wk.enabled))`);
}

const SOURCE_TABLES = {
  page: sql`knowledge_page`,
  issue: sql`issue`,
  doc: sql`project_document`,
};

const SWEEP_BATCH = 1_000;

// Deletes the chunks of sources that no longer exist, in case a delete reached no queue, as after
// a database restore.
export async function sweepOrphans(vectors: SQL): Promise<number> {
  let removed = 0;
  for (const kind of ['page', 'issue', 'doc'] as const) {
    const rows: { source_id: number }[] = await vectors`
      SELECT DISTINCT source_id FROM knowledge_chunk WHERE source_kind = ${kind}`;
    const table = SOURCE_TABLES[kind];
    for (let i = 0; i < rows.length; i += SWEEP_BATCH) {
      const ids = rows.slice(i, i + SWEEP_BATCH).map((row) => row.source_id);
      const list = sql.join(
        ids.map((id) => sql`${id}`),
        sql`, `,
      );
      const alive = await db.execute<{ id: number }>(
        sql`SELECT id FROM ${table} WHERE id IN (${list})`,
      );
      const kept = new Set(alive.map((row) => row.id));
      const gone = ids.filter((id) => !kept.has(id));
      if (gone.length === 0) continue;
      await vectors`
        DELETE FROM knowledge_chunk WHERE source_kind = ${kind} AND source_id IN ${vectors(gone)}`;
      removed += gone.length;
    }
  }
  return removed;
}

const TICK_MS = 5_000;
const SWEEP_MS = 24 * 3_600_000;

// Creates the vector schema, then indexes due jobs every TICK_MS, at once again while jobs are
// waiting. Started by the api with the edition's jobs; safe with several replicas.
export async function startIndexing(vectors: SQL): Promise<void> {
  if (await ensureVectorSchema(vectors)) await queueAll();
  const tick = async () => {
    let took = 0;
    try {
      took = await indexDueJobs(vectors);
    } catch (error) {
      console.error('[knowledge] indexing failed:', error);
    }
    setTimeout(tick, took > 0 ? 0 : TICK_MS).unref();
  };
  void tick();
  setInterval(() => {
    sweepOrphans(vectors).catch((error: unknown) =>
      console.error('[knowledge] could not delete chunks of deleted sources:', error),
    );
  }, SWEEP_MS).unref();
}
