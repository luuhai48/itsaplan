import type { db } from '@repo/db';
import { sql, type SQL } from 'drizzle-orm';
import { HttpError } from '#shared/lib';
import { listAccessCandidates, type AccessCandidate } from '#modules/members/service';

type Executor = typeof db | Parameters<Parameters<typeof db.transaction>[0]>[0];

// Deeper than any real tree; parent_id cannot form a cycle (assertValidParent).
const MAX_DEPTH = 64;

// Who may open the page in `page` (a row of project_document under that alias):
// - the page's own owner, always;
// - everyone, when its access source is public. The access source is the nearest page from it
//   upwards whose access is its own: private, or not inheriting. A chain of inheriting pages with
//   no such page is public;
// - the owner and the members of a private access source.
// With no person, only the public branch applies. docs/dev/access-model.md, "Docs pages".
export function documentAccessSql(page: SQL, userId: string | null): SQL {
  const opens =
    userId === null
      ? sql`NOT src.is_private`
      : sql`(NOT src.is_private OR src.owner_user_id = ${userId} OR EXISTS (
          SELECT 1 FROM project_document_member m
          WHERE m.document_id = src.id AND m.user_id = ${userId}))`;
  const owner = userId === null ? sql`false` : sql`${page}.owner_user_id = ${userId}`;
  return sql`(${owner} OR EXISTS (
    WITH RECURSIVE chain AS (
      SELECT start_page.id, start_page.parent_id, start_page.is_private, start_page.access_inherit,
        start_page.owner_user_id, 0 AS depth
      FROM project_document start_page WHERE start_page.id = ${page}.id
      UNION ALL
      SELECT p.id, p.parent_id, p.is_private, p.access_inherit, p.owner_user_id, c.depth + 1
      FROM project_document p JOIN chain c ON p.id = c.parent_id
      WHERE c.access_inherit AND NOT c.is_private AND c.depth < ${MAX_DEPTH})
    SELECT 1 FROM chain src
    WHERE (src.is_private OR NOT src.access_inherit OR src.parent_id IS NULL
        OR src.depth = ${MAX_DEPTH})
      AND ${opens}))`;
}

// For each page, the page its access comes from: the page itself when its access is its own, or
// the nearest such page above it. null for a page that inherits with nothing above (public).
export async function accessSources(
  executor: Executor,
  ids: number[],
): Promise<Map<number, { id: number; isPrivate: boolean } | null>> {
  const result = new Map<number, { id: number; isPrivate: boolean } | null>();
  if (ids.length === 0) return result;
  const rows = await executor.execute<{
    page_id: number;
    source_id: number | null;
    source_private: boolean | null;
  }>(sql`
    WITH RECURSIVE chain AS (
      SELECT d.id AS page_id, d.id, d.parent_id, d.is_private, d.access_inherit, 0 AS depth
      FROM project_document d
      WHERE d.id IN (${sql.join(
        ids.map((id) => sql`${id}`),
        sql`, `,
      )})
      UNION ALL
      SELECT c.page_id, p.id, p.parent_id, p.is_private, p.access_inherit, c.depth + 1
      FROM project_document p JOIN chain c ON p.id = c.parent_id
      WHERE c.access_inherit AND NOT c.is_private AND c.depth < ${MAX_DEPTH})
    SELECT DISTINCT ON (page_id) page_id,
      CASE WHEN is_private OR NOT access_inherit THEN id END AS source_id,
      CASE WHEN is_private OR NOT access_inherit THEN is_private END AS source_private
    FROM chain ORDER BY page_id, depth DESC`);
  for (const row of rows) {
    result.set(
      row.page_id,
      row.source_id === null ? null : { id: row.source_id, isPrivate: row.source_private! },
    );
  }
  return result;
}

// Whether the page in `page` resolves to private: its access source is private.
export function documentPrivateSql(page: SQL): SQL<boolean> {
  return sql<boolean>`EXISTS (
    WITH RECURSIVE chain AS (
      SELECT start_page.id, start_page.parent_id, start_page.is_private, start_page.access_inherit,
        0 AS depth
      FROM project_document start_page WHERE start_page.id = ${page}.id
      UNION ALL
      SELECT p.id, p.parent_id, p.is_private, p.access_inherit, c.depth + 1
      FROM project_document p JOIN chain c ON p.id = c.parent_id
      WHERE c.access_inherit AND NOT c.is_private AND c.depth < ${MAX_DEPTH})
    SELECT 1 FROM chain WHERE is_private)`;
}

// The same rule for a query over the project_document table, unaliased.
const table = sql`${sql.identifier('project_document')}`;

export function documentVisibleTo(userId: string | null): SQL {
  return documentAccessSql(table, userId);
}

export function documentIsPrivate(): SQL<boolean> {
  return documentPrivateSql(table);
}

// The project members a private page can be shared with. Agents are left out: an
// agent's tools run as the agent for anyone who may run it, so sharing a page with one
// would open the page to all of them.
export async function listDocumentAccessCandidates(projectId: number): Promise<AccessCandidate[]> {
  const candidates = await listAccessCandidates(projectId, 'documents');
  return candidates.filter((candidate) => candidate.kind === 'member');
}

// The list a page's owner asked for, as it is stored: without duplicates and without
// the owner. Adding someone who is not a project member, or whose role cannot read
// Docs, is refused. Someone already on the list who has since become one of those is
// dropped, so the owner can still save the list.
export async function sharedMemberIds(
  projectId: number,
  ownerUserId: string,
  requested: string[],
  current: string[],
): Promise<string[]> {
  const ids = [...new Set(requested)].filter((id) => id !== ownerUserId);
  if (ids.length === 0) return [];
  const candidates = await listDocumentAccessCandidates(projectId);
  const grantable = new Set(candidates.filter((c) => c.canAccess).map((c) => c.userId));
  if (ids.some((id) => !grantable.has(id) && !current.includes(id))) {
    throw new HttpError(400, 'A page can only be shared with project members who may read Docs');
  }
  return ids.filter((id) => grantable.has(id));
}
