import type { SQL } from 'bun';
import { db } from '@repo/db';
import { sql } from 'drizzle-orm';
import { documentAccessSql } from '#modules/documents/access';
import { documentUrl, webUrl } from '#modules/teams/ref';
import { embed } from './embed';

export type SourceKind = 'page' | 'issue' | 'doc';

// What a caller may find: the KB pages, the issues of projectIds, and the documents of
// docs.projectIds. Documents are public ones, and with docs.userId also the private ones that
// person may open.
export interface SearchScope {
  pages: boolean;
  projectIds: number[];
  docs?: { projectIds: number[]; userId: string | null };
}

export interface SearchHit {
  kind: SourceKind;
  id: number;
  title: string;
  snippet: string;
  // An issue's key, such as MKT-42; null for a page or a document.
  issueKey: string | null;
  // The hit's web page, or null when APP_URL is not set.
  url: string | null;
}

// The web page of a knowledge base page, or null when APP_URL is not set.
export function knowledgePageUrl(workspaceId: number, pageId: number): string | null {
  return webUrl(`/workspaces/${workspaceId}/knowledge/pages/${pageId}`) ?? null;
}

export interface SearchResult {
  hits: SearchHit[];
  // The best hit by meaning stands apart from the next source, so a caller may rank it above
  // matches of its own.
  confident: boolean;
}

interface Ranked {
  source_kind: SourceKind;
  source_id: number;
  content: string;
}

const CANDIDATES = 30;
const RESULTS = 8;
const PER_SOURCE = 2;
const SNIPPET = 300;
// The constant of Reciprocal Rank Fusion: it keeps one list's first hit from outweighing a source
// both lists rank well.
const RRF_K = 60;
// Cosine distances measured with bge-m3 on a workspace of about 60 issues. A source further than
// SPREAD from the best is unrelated. A clear match is no further than CONFIDENT_DISTANCE and
// CONFIDENT_GAP nearer than the next source; without the first rule a query on a topic no source
// covers ("retro") is confident about whichever source is least far.
const SPREAD = 0.05;
const CONFIDENT_GAP = 0.03;
const CONFIDENT_DISTANCE = 0.42;
// The keyword list takes a chunk only when nearly the whole query is in it. pg_trgm's default of
// 0.6 lets "HUB-1" match every text that holds "HUB-".
const WORD_SIMILARITY = 0.8;
// The chunks hold no issue key, so a query that is a key is looked up in the main database.
const ISSUE_KEY = /^([A-Za-z][A-Za-z0-9]{0,9})-([1-9][0-9]{0,8})$/;

let lastEmbedError = 0;

// Merges ranked chunk lists by Reciprocal Rank Fusion. A source counts with at most PER_SOURCE
// chunks; its best chunk is its snippet. Returns the best RESULTS sources.
function fuse(lists: Ranked[][]): { kind: SourceKind; id: number; best: string }[] {
  const chunks = new Map<string, { row: Ranked; score: number }>();
  for (const list of lists) {
    list.forEach((row, rank) => {
      const key = `${row.source_kind}:${row.source_id}:${row.content}`;
      const entry = chunks.get(key) ?? { row, score: 0 };
      entry.score += 1 / (RRF_K + rank + 1);
      chunks.set(key, entry);
    });
  }
  const sources = new Map<
    string,
    { kind: SourceKind; id: number; best: string; score: number; used: number }
  >();
  for (const { row, score } of [...chunks.values()].sort((a, b) => b.score - a.score)) {
    const key = `${row.source_kind}:${row.source_id}`;
    const source = sources.get(key) ?? {
      kind: row.source_kind,
      id: row.source_id,
      best: row.content,
      score: 0,
      used: 0,
    };
    if (source.used === PER_SOURCE) continue;
    source.score += score;
    source.used += 1;
    sources.set(key, source);
  }
  return [...sources.values()]
    .sort((a, b) => b.score - a.score)
    .slice(0, RESULTS)
    .map(({ kind, id, best }) => ({ kind, id, best }));
}

function snippet(chunk: string, title: string): string {
  if (chunk === title) return '';
  const body = chunk.startsWith(`${title}\n\n`) ? chunk.slice(title.length + 2) : chunk;
  return body.slice(0, SNIPPET);
}

// Searches the chunks of a workspace by meaning and by keywords, within the scope. When the
// embedding server does not answer, the keyword matches alone are ranked.
export async function searchKnowledge(
  vectors: SQL,
  workspaceId: number,
  query: string,
  scope: SearchScope,
): Promise<SearchResult> {
  const docProjectIds = scope.docs?.projectIds ?? [];
  const kinds = [
    ...(scope.pages ? [vectors`source_kind = 'page'`] : []),
    ...(scope.projectIds.length > 0
      ? [vectors`(source_kind = 'issue' AND project_id IN ${vectors(scope.projectIds)})`]
      : []),
    ...(docProjectIds.length > 0
      ? [vectors`(source_kind = 'doc' AND project_id IN ${vectors(docProjectIds)})`]
      : []),
  ];
  if (kinds.length === 0) return { hits: [], confident: false };
  const inScope = kinds.slice(1).reduce((all, kind) => vectors`${all} OR ${kind}`, kinds[0]!);
  // The vector database holds no document access, so readHits drops the private documents the
  // person may not open after ranking, and a search can return fewer hits than the limit.

  let byMeaning: Ranked[] = [];
  let nearest: Ranked | undefined;
  let confident = false;
  try {
    const [vector] = await embed([query]);
    const near: (Ranked & { distance: number })[] = await vectors`
      SELECT source_kind, source_id, content,
        embedding <=> ${`[${vector!.join(',')}]`}::vector AS distance
      FROM knowledge_chunk
      WHERE workspace_id = ${workspaceId} AND (${inScope})
      ORDER BY distance
      LIMIT ${CANDIDATES}`;
    nearest = near[0];
    const best = near[0]?.distance ?? 0;
    byMeaning = near.filter((row) => row.distance <= best + SPREAD);
    const next = near.find(
      (row) => row.source_kind !== near[0]!.source_kind || row.source_id !== near[0]!.source_id,
    );
    confident =
      near.length > 0 &&
      best <= CONFIDENT_DISTANCE &&
      (!next || next.distance - best >= CONFIDENT_GAP);
  } catch (error) {
    if (Date.now() - lastEmbedError > 60_000) {
      lastEmbedError = Date.now();
      console.error('[knowledge] search by meaning failed, using keywords only:', error);
    }
  }
  const byWords: Ranked[] = await vectors`
    SELECT source_kind, source_id, content FROM knowledge_chunk
    WHERE workspace_id = ${workspaceId} AND (${inScope}) AND ${query} <% content
      AND word_similarity(${query}, content) >= ${WORD_SIMILARITY}
    ORDER BY word_similarity(${query}, content) DESC
    LIMIT ${CANDIDATES}`;

  // A project key is unique within a team only, so a key can name an issue in several teams.
  const named = await issuesByKey(query, scope.projectIds);
  const isNamed = (hit: { kind: string; id: number }) =>
    hit.kind === 'issue' && named.includes(hit.id);
  const fused = fuse([byMeaning, byWords]);
  const top = [
    ...named.map(
      (id) =>
        fused.find((hit) => isNamed(hit) && hit.id === id) ?? {
          kind: 'issue' as const,
          id,
          best: '',
        },
    ),
    ...fused.filter((hit) => !isNamed(hit)),
  ].slice(0, RESULTS);
  await withText(vectors, top);
  const hits = await readHits(workspaceId, top, scope);
  // The nearest source may be one the person cannot open, such as a private document; the
  // answer is then not confident, whatever is left.
  const shown = hits[0]?.kind === nearest?.source_kind && hits[0]?.id === nearest?.source_id;
  return { hits, confident: confident && shown };
}

// A source found by its title chunk shows the start of its text: its first chunk after the title.
async function withText(vectors: SQL, top: { kind: SourceKind; id: number; best: string }[]) {
  const bare = top.filter((hit) => !hit.best.includes('\n\n'));
  if (bare.length === 0) return;
  const rows: Ranked[] = await vectors`
    SELECT source_kind, source_id, content FROM knowledge_chunk
    WHERE chunk_index = 1 AND source_id IN ${vectors(bare.map((hit) => hit.id))}`;
  for (const row of rows) {
    const hit = bare.find((h) => h.kind === row.source_kind && h.id === row.source_id);
    if (hit) hit.best = row.content;
  }
}

// The issues a query names by key, such as MKT-42, within the projects of the scope.
async function issuesByKey(query: string, projectIds: number[]): Promise<number[]> {
  const match = ISSUE_KEY.exec(query.trim());
  if (!match || projectIds.length === 0) return [];
  const rows = await db.execute<{ id: number }>(sql`
    SELECT i.id FROM issue i JOIN project p ON p.id = i.project_id
    WHERE p.key = ${match[1]!.toUpperCase()} AND i.sequence_number = ${Number(match[2])}
      AND i.project_id IN (${sql.join(
        projectIds.map((id) => sql`${id}`),
        sql`, `,
      )})`);
  return rows.map((row) => row.id);
}

// Reads the title and key of each hit from the main database, and drops a source archived or
// deleted since it was indexed, or out of scope by now.
async function readHits(
  workspaceId: number,
  top: { kind: SourceKind; id: number; best: string }[],
  scope: SearchScope,
): Promise<SearchHit[]> {
  const pageIds = scope.pages ? top.filter((hit) => hit.kind === 'page').map((hit) => hit.id) : [];
  const issueIds = top.filter((hit) => hit.kind === 'issue').map((hit) => hit.id);
  const docIds = top.filter((hit) => hit.kind === 'doc').map((hit) => hit.id);
  const docProjectIds = scope.docs?.projectIds ?? [];
  const ids = (list: number[]) =>
    sql.join(
      list.map((id) => sql`${id}`),
      sql`, `,
    );
  const pages =
    pageIds.length === 0
      ? []
      : await db.execute<{ id: number; title: string }>(sql`
          SELECT id, title FROM knowledge_page
          WHERE id IN (${ids(pageIds)}) AND workspace_id = ${workspaceId} AND archived_at IS NULL`);
  const issues =
    issueIds.length === 0 || scope.projectIds.length === 0
      ? []
      : await db.execute<{ id: number; title: string; key: string; team_ref: string }>(sql`
          SELECT i.id, i.title, p.key || '-' || i.sequence_number AS key,
            coalesce(t.slug, t.id::text) AS team_ref
          FROM issue i JOIN project p ON p.id = i.project_id JOIN team t ON t.id = p.team_id
          WHERE i.id IN (${ids(issueIds)}) AND i.archived_at IS NULL AND p.archived_at IS NULL
            AND i.project_id IN (${ids(scope.projectIds)})`);
  const docs =
    docIds.length === 0 || docProjectIds.length === 0
      ? []
      : await db.execute<{ id: number; title: string; key: string; team_ref: string }>(sql`
          SELECT d.id, d.title, p.key, coalesce(t.slug, t.id::text) AS team_ref
          FROM project_document d JOIN project p ON p.id = d.project_id
            JOIN team t ON t.id = p.team_id
          WHERE d.id IN (${ids(docIds)}) AND d.archived_at IS NULL AND p.archived_at IS NULL
            AND d.project_id IN (${ids(docProjectIds)})
            AND ${documentAccessSql(sql`d`, scope.docs!.userId)}`);
  const found = new Map<string, { title: string; key: string | null; url: string | null }>([
    ...pages.map(
      (row) =>
        [
          `page:${row.id}`,
          {
            title: row.title,
            key: null,
            url: knowledgePageUrl(workspaceId, row.id),
          },
        ] as const,
    ),
    ...issues.map(
      (row) =>
        [
          `issue:${row.id}`,
          {
            title: row.title,
            key: row.key,
            url: webUrl(`/${row.team_ref}/issue/${row.key}`) ?? null,
          },
        ] as const,
    ),
    ...docs.map(
      (row) =>
        [
          `doc:${row.id}`,
          { title: row.title, key: null, url: documentUrl(row.team_ref, row.key, row.id) ?? null },
        ] as const,
    ),
  ]);
  return top.flatMap((hit) => {
    const source = found.get(`${hit.kind}:${hit.id}`);
    if (!source) return [];
    return [
      {
        kind: hit.kind,
        id: hit.id,
        title: source.title,
        snippet: snippet(hit.best, source.title),
        issueKey: source.key,
        url: source.url,
      },
    ];
  });
}
