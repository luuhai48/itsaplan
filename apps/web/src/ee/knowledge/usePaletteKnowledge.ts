'use client';

import { useQueries } from '@tanstack/react-query';
import type { PaletteDocument, PaletteExtras } from '@/ce/usePaletteExtras';
import type { CrossProjectIssueHit } from '@/lib/api/endpoints/issues';
import { request } from '@/lib/api/core/client';
import { useDebouncedValue } from '@/hooks/useDebouncedValue';
import { useReadableKnowledge } from './useKnowledgePages';

const LEADS = { issue: 'issues', doc: 'documents', none: null } as const;

// The issues and documents the palette finds by meaning, through the index of every knowledge
// base the user reads. A knowledge base page is never a palette hit. An answer that is not
// confident adds nothing: its hits are only the least far ones, and they would push the text
// matches down.
export default function usePaletteKnowledge(query: string): PaletteExtras {
  const current = query.trim();
  // Each search calls the embedding server, so a query is sent once typing pauses.
  const term = useDebouncedValue(current, 500, '');
  const readable = useReadableKnowledge();
  const bases = readable.data ?? [];
  const results = useQueries({
    queries: bases.map((base) => ({
      queryKey: ['knowledge', base.workspaceId, 'palette-search', term],
      queryFn: () =>
        request<{
          issues: CrossProjectIssueHit[];
          documents: PaletteDocument[];
          confident: boolean;
          firstKind: 'issue' | 'doc' | null;
        }>(`/knowledge/${base.workspaceId}/palette-search?${new URLSearchParams({ q: term })}`),
      enabled: term !== '',
    })),
  });
  const confident = results.flatMap((result) => (result.data?.confident ? [result.data] : []));
  return {
    answered:
      !readable.isLoading &&
      (bases.length === 0 ||
        current === '' ||
        (term === current && results.every((result) => result.isError || result.data))),
    leads: LEADS[confident[0]?.firstKind ?? 'none'],
    issues: confident.flatMap((data) => data.issues),
    documents: confident.flatMap((data) => data.documents),
  };
}
