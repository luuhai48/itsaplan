import { db, project, projectDocument, team } from '@repo/db';
import { and, eq, inArray } from 'drizzle-orm';
import { readableProjectIds } from '#shared/access';
import { listIssuesInProjects, type CrossProjectIssueHit } from '#modules/issues/service';
import { searchPages } from './service';
import { vectorDb } from './vector/client';
import { embeddingUrl } from './vector/embed';
import {
  knowledgePageUrl,
  searchKnowledge,
  type SearchResult,
  type SearchScope,
} from './vector/search';

// The projects of the workspace among ids; with docs, only those whose Docs are on.
async function inWorkspace(workspaceId: number, ids: number[], docs = false): Promise<number[]> {
  if (ids.length === 0) return [];
  const rows = await db
    .select({ id: project.id })
    .from(project)
    .innerJoin(team, eq(team.id, project.teamId))
    .where(
      and(
        eq(team.workspaceId, workspaceId),
        inArray(project.id, ids),
        docs ? eq(project.documentsEnabled, true) : undefined,
      ),
    );
  return rows.map((row) => row.id);
}

// The KB and the projects of the workspace whose issues the person reads.
export async function personScope(workspaceId: number, userId: string): Promise<SearchScope> {
  const issues = await readableProjectIds(userId, [['work_items', 'read']]);
  return { pages: true, projectIds: await inWorkspace(workspaceId, issues) };
}

// The run's project for each kind the person may read there; public documents only, since an
// agent's answer can reach anyone who may run it. Without a person, the agent's own reach.
export async function runScope(
  workspaceId: number,
  projectId: number,
  boundBy: string | null,
): Promise<SearchScope> {
  const [issues, docs] = boundBy
    ? await Promise.all([
        readableProjectIds(boundBy, [['work_items', 'read']]),
        readableProjectIds(boundBy, [['documents', 'read']]),
      ])
    : [[projectId], [projectId]];
  const only = (ids: number[]) => (ids.includes(projectId) ? [projectId] : []);
  return {
    pages: true,
    projectIds: only(issues),
    docs: { projectIds: await inWorkspace(workspaceId, only(docs), true), userId: null },
  };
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
    hits: pages.map((page) => ({
      kind: 'page',
      ...page,
      issueKey: null,
      url: knowledgePageUrl(workspaceId, page.id),
    })),
    confident: false,
  };
}

export interface PaletteDocument {
  id: number;
  title: string;
  icon: string | null;
  isPrivate: boolean;
  projectId: number;
}

export interface PaletteResult {
  issues: CrossProjectIssueHit[];
  documents: PaletteDocument[];
  // The best hit is a clear match; firstKind says whether it is an issue or a document.
  confident: boolean;
  firstKind: 'issue' | 'doc' | null;
}

// The issues and documents of the workspace the person may open, found by meaning, best first.
// Pages are left out: a caller outside the knowledge base links only what the person opens
// elsewhere.
export async function searchForPalette(
  workspaceId: number,
  query: string,
  userId: string,
): Promise<PaletteResult> {
  const none: PaletteResult = { issues: [], documents: [], confident: false, firstKind: null };
  const vectors = vectorDb();
  if (!vectors || !embeddingUrl()) return none;
  const [issueProjects, docProjects] = await Promise.all([
    readableProjectIds(userId, [['work_items', 'read']]),
    readableProjectIds(userId, [['documents', 'read']]),
  ]);
  const scope: SearchScope = {
    pages: false,
    projectIds: await inWorkspace(workspaceId, issueProjects),
    docs: { projectIds: await inWorkspace(workspaceId, docProjects, true), userId },
  };
  const { hits, confident } = await searchKnowledge(vectors, workspaceId, query, scope);
  if (hits.length === 0) return none;
  const issueIds = hits.filter((hit) => hit.kind === 'issue').map((hit) => hit.id);
  const docIds = hits.filter((hit) => hit.kind === 'doc').map((hit) => hit.id);
  const [issueRows, docRows] = await Promise.all([
    issueIds.length === 0
      ? []
      : listIssuesInProjects(scope.projectIds, { ids: issueIds, limit: issueIds.length }),
    docIds.length === 0
      ? []
      : db
          .select({
            id: projectDocument.id,
            icon: projectDocument.icon,
            isPrivate: projectDocument.isPrivate,
            projectId: projectDocument.projectId,
          })
          .from(projectDocument)
          .where(inArray(projectDocument.id, docIds)),
  ]);
  const issues = new Map(issueRows.map((row) => [row.id, row]));
  const docs = new Map(docRows.map((row) => [row.id, row]));
  return {
    issues: issueIds.flatMap((id) => issues.get(id) ?? []),
    documents: hits.flatMap((hit) => {
      const doc = hit.kind === 'doc' ? docs.get(hit.id) : undefined;
      return doc ? [{ ...doc, title: hit.title }] : [];
    }),
    confident,
    firstKind: hits[0]!.kind === 'page' ? null : hits[0]!.kind,
  };
}
