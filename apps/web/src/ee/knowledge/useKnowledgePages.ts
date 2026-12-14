import { keepPreviousData, useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { request } from '@/lib/api/core/client';
import proEdition from '../proEdition';
import { readableKnowledgeKey } from './useKnowledge';

export interface KnowledgePageSummary {
  id: number;
  parentId: number | null;
  title: string;
  icon: string | null;
  position: number;
  archivedAt: string | null;
  updatedAt: string;
}

export interface KnowledgePage extends KnowledgePageSummary {
  content: string;
  contentJson: Record<string, unknown> | null;
  version: number;
  updatedByUserId: string | null;
  updatedByName: string | null;
  createdAt: string;
}

export interface KnowledgeRevision {
  id: number;
  version: number;
  title: string;
  createdByUserId: string | null;
  createdByName: string | null;
  createdAt: string;
}

export interface KnowledgePageInput {
  title?: string;
  content?: string;
  contentJson?: Record<string, unknown> | null;
  icon?: string | null;
  parentId?: number | null;
}

const base = (workspaceId: number) => `/knowledge/${workspaceId}`;
const pagesKey = (workspaceId: number) => ['knowledge', workspaceId, 'pages'] as const;
const pageKey = (workspaceId: number, pageId: number) =>
  ['knowledge', workspaceId, 'page', pageId] as const;
const revisionsKey = (workspaceId: number, pageId: number) =>
  ['knowledge', workspaceId, 'page', pageId, 'revisions'] as const;

export function useReadableKnowledge() {
  return useQuery({
    queryKey: readableKnowledgeKey,
    queryFn: () =>
      request<{ workspaceId: number; name: string; canEdit: boolean; canDelete: boolean }[]>(
        '/knowledge',
      ),
    enabled: proEdition,
  });
}

export function useKnowledgePages(workspaceId: number, archived = false, enabled = true) {
  return useQuery({
    enabled,
    queryKey: [...pagesKey(workspaceId), archived],
    queryFn: () =>
      request<KnowledgePageSummary[]>(
        `${base(workspaceId)}/pages${archived ? '?archived=true' : ''}`,
      ),
  });
}

export function useKnowledgePage(workspaceId: number, pageId: number | null) {
  return useQuery({
    queryKey: pageKey(workspaceId, pageId ?? 0),
    queryFn: () => request<KnowledgePage>(`${base(workspaceId)}/pages/${pageId}`),
    enabled: pageId !== null,
  });
}

export interface KnowledgeSearchHit {
  kind: 'page' | 'issue';
  id: number;
  title: string;
  snippet: string;
  issueKey: string | null;
}

export interface KnowledgeSearchResult {
  hits: KnowledgeSearchHit[];
  // The best hit is a clear match by meaning, well ahead of the next one.
  confident: boolean;
}

export function knowledgeSearch(workspaceId: number, q: string) {
  return {
    queryKey: ['knowledge', workspaceId, 'search', q],
    queryFn: () =>
      request<KnowledgeSearchResult>(`${base(workspaceId)}/search?${new URLSearchParams({ q })}`),
    enabled: q.length > 0,
    placeholderData: keepPreviousData,
  };
}

export function useKnowledgeSearch(workspaceId: number, q: string) {
  return useQuery(knowledgeSearch(workspaceId, q));
}

export function useKnowledgeRevisions(workspaceId: number, pageId: number) {
  return useQuery({
    queryKey: revisionsKey(workspaceId, pageId),
    queryFn: () => request<KnowledgeRevision[]>(`${base(workspaceId)}/pages/${pageId}/revisions`),
  });
}

// A write answers with the page as stored; the tree is read again for its titles and order.
function useWrite<Input, Result extends KnowledgePage | void>(
  workspaceId: number,
  call: (input: Input) => Promise<Result>,
) {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: call,
    onSuccess: (page) => {
      if (page) qc.setQueryData(pageKey(workspaceId, page.id), page);
      void qc.invalidateQueries({ queryKey: pagesKey(workspaceId) });
      if (page) void qc.invalidateQueries({ queryKey: revisionsKey(workspaceId, page.id) });
    },
  });
}

export function useCreateKnowledgePage(workspaceId: number) {
  return useWrite(workspaceId, (input: KnowledgePageInput) =>
    request<KnowledgePage>(`${base(workspaceId)}/pages`, {
      method: 'POST',
      body: JSON.stringify(input),
    }),
  );
}

export function useUpdateKnowledgePage(workspaceId: number, pageId: number) {
  return useWrite(workspaceId, (input: KnowledgePageInput & { version: number }) =>
    request<KnowledgePage>(`${base(workspaceId)}/pages/${pageId}`, {
      method: 'PATCH',
      body: JSON.stringify(input),
    }),
  );
}

export function useRestoreKnowledgeRevision(workspaceId: number, pageId: number) {
  return useWrite(workspaceId, (revisionId: number) =>
    request<KnowledgePage>(`${base(workspaceId)}/pages/${pageId}/revisions/${revisionId}/restore`, {
      method: 'POST',
    }),
  );
}

export function useArchiveKnowledgePage(workspaceId: number) {
  return useWrite(workspaceId, ({ pageId, archived }: { pageId: number; archived: boolean }) =>
    request<KnowledgePage>(`${base(workspaceId)}/pages/${pageId}/archived`, {
      method: 'PUT',
      body: JSON.stringify({ archived }),
    }),
  );
}

export function useDeleteKnowledgePage(workspaceId: number) {
  return useWrite(workspaceId, (pageId: number) =>
    request<void>(`${base(workspaceId)}/pages/${pageId}`, { method: 'DELETE' }),
  );
}
