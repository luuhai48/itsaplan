import { db } from '@repo/db';
import { sql } from 'drizzle-orm';
import { vectorDb } from './client';
import { embed, embeddingUrl } from './embed';

const CHECK_TIMEOUT_MS = 5_000;

// The jobs of a workspace's sources: its pages, and the issues and documents of its projects.
const workspaceJobs = (workspaceId: number) => sql`
  FROM knowledge_job j
  LEFT JOIN knowledge_page kp ON j.source_kind = 'page' AND kp.id = j.source_id
  LEFT JOIN issue i ON j.source_kind = 'issue' AND i.id = j.source_id
  LEFT JOIN project_document d ON j.source_kind = 'doc' AND d.id = j.source_id
  LEFT JOIN project p ON p.id = coalesce(i.project_id, d.project_id)
  LEFT JOIN team t ON t.id = p.team_id
  WHERE coalesce(kp.workspace_id, t.workspace_id) = ${workspaceId}`;

async function serverState(): Promise<'up' | 'down' | 'off'> {
  if (!vectorDb() || !embeddingUrl()) return 'off';
  try {
    await Promise.race([
      embed(['ping']),
      new Promise((_, reject) => setTimeout(() => reject(new Error('timeout')), CHECK_TIMEOUT_MS)),
    ]);
    return 'up';
  } catch {
    return 'down';
  }
}

export async function indexStatus(workspaceId: number) {
  const vectors = vectorDb();
  const [counts, chunks, embeddingServer] = await Promise.all([
    db.execute<{ waiting: number; failed: number; last_error: string | null }>(sql`
      SELECT count(*)::int AS waiting,
        count(*) FILTER (WHERE j.attempts > 0)::int AS failed,
        (array_agg(j.last_error ORDER BY j.next_attempt_at DESC)
          FILTER (WHERE j.last_error IS NOT NULL))[1] AS last_error
      ${workspaceJobs(workspaceId)}`),
    vectors
      ? vectors`SELECT count(*)::int AS n FROM knowledge_chunk WHERE workspace_id = ${workspaceId}`
      : Promise.resolve([{ n: 0 }]),
    serverState(),
  ]);
  return {
    chunks: (chunks as { n: number }[])[0]!.n,
    waiting: counts[0]!.waiting,
    failed: counts[0]!.failed,
    lastError: counts[0]!.last_error,
    embeddingServer,
  };
}

// Queues every page, issue and document of the workspace. A source that is not indexed, as a page
// of a KB that is off, loses its chunks when its job runs.
export async function reindexWorkspace(workspaceId: number): Promise<void> {
  await db.execute(sql`
    SELECT queue_knowledge_job('page',
      ARRAY(SELECT id FROM knowledge_page WHERE workspace_id = ${workspaceId}))`);
  await db.execute(sql`
    SELECT queue_knowledge_job('issue', ARRAY(
      SELECT i.id FROM issue i
      JOIN project p ON p.id = i.project_id
      JOIN team t ON t.id = p.team_id
      WHERE t.workspace_id = ${workspaceId}))`);
  await db.execute(sql`
    SELECT queue_knowledge_job('doc', ARRAY(
      SELECT d.id FROM project_document d
      JOIN project p ON p.id = d.project_id
      JOIN team t ON t.id = p.team_id
      WHERE t.workspace_id = ${workspaceId}))`);
}
