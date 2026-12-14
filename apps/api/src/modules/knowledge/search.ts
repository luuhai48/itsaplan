import { db, project, team } from '@repo/db';
import { and, eq, inArray } from 'drizzle-orm';
import { readableProjectIds } from '#shared/access';
import { searchPages } from './service';
import { vectorDb } from './vector/client';
import { embeddingUrl } from './vector/embed';
import { searchKnowledge, type SearchHit, type SearchScope } from './vector/search';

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
): Promise<SearchHit[]> {
  const vectors = vectorDb();
  if (vectors && embeddingUrl()) return searchKnowledge(vectors, workspaceId, query, scope);
  if (!scope.pages) return [];
  const pages = await searchPages(workspaceId, query);
  return pages.map((page) => ({ kind: 'page', ...page, issueKey: null }));
}
