import { db, project, team } from '@repo/db';
import { and, eq, inArray } from 'drizzle-orm';
import { readableProjectIds } from '#shared/access';
import { listIssuesInProjects, type CrossProjectIssueHit } from '#modules/issues/service';
import { searchPages } from './service';
import { vectorDb } from './vector/client';
import { embeddingUrl } from './vector/embed';
import { searchKnowledge, type SearchResult, type SearchScope } from './vector/search';

// The projects of the workspace whose issues the person reads.
export async function personScope(workspaceId: number, userId: string): Promise<SearchScope> {
  const readable = await readableProjectIds(userId, [['work_items', 'read']]);
  if (readable.length === 0) return { pages: true, projectIds: [] };
  const rows = await db
    .select({ id: project.id })
    .from(project)
    .innerJoin(team, eq(team.id, project.teamId))
    .where(and(eq(team.workspaceId, workspaceId), inArray(project.id, readable)));
  return { pages: true, projectIds: rows.map((row) => row.id) };
}

// Searches by meaning while the vector database and the embedding server are set; otherwise by
// the words of the query in page titles and text.
export async function search(
  workspaceId: number,
  query: string,
  scope: SearchScope,
): Promise<SearchResult> {
  const vectors = vectorDb();
  if (vectors && embeddingUrl()) return searchKnowledge(vectors, workspaceId, query, scope);
  if (!scope.pages) return { hits: [], confident: false };
  const pages = await searchPages(workspaceId, query);
  return {
    hits: pages.map((page) => ({ kind: 'page', ...page, issueKey: null })),
    confident: false,
  };
}

// The issues of the workspace the person reads, found by meaning, as full issue hits. Pages are
// left out: a caller outside the knowledge base links only what the person opens elsewhere.
export async function searchIssuesByMeaning(
  workspaceId: number,
  query: string,
  userId: string,
): Promise<{ issues: CrossProjectIssueHit[]; confident: boolean }> {
  const vectors = vectorDb();
  const { projectIds } = await personScope(workspaceId, userId);
  if (!vectors || !embeddingUrl() || projectIds.length === 0) {
    return { issues: [], confident: false };
  }
  const { hits, confident } = await searchKnowledge(vectors, workspaceId, query, {
    pages: false,
    projectIds,
  });
  const ids = hits.map((hit) => hit.id);
  if (ids.length === 0) return { issues: [], confident: false };
  const rows = await listIssuesInProjects(projectIds, { ids, limit: ids.length });
  const byId = new Map(rows.map((row) => [row.id, row]));
  return { issues: ids.flatMap((id) => byId.get(id) ?? []), confident };
}
