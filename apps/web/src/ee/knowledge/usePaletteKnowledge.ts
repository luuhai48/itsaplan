'use client';

import { useQueries } from '@tanstack/react-query';
import type { PaletteExtras } from '@/ce/usePaletteExtras';
import type { CrossProjectIssueHit } from '@/lib/api/endpoints/issues';
import { request } from '@/lib/api/core/client';
import { useDebouncedValue } from '@/hooks/useDebouncedValue';
import { useReadableKnowledge } from './useKnowledgePages';

// The issues the palette finds by meaning, through the index of every knowledge base the user
// reads. The palette links only issues: a knowledge base page is never a palette hit. An answer
// that is not confident adds nothing: its issues are only the least far ones, and they would push
// the documents down.
export default function usePaletteKnowledge(query: string): PaletteExtras {
  const current = query.trim();
  // Each search calls the embedding server, so a query is sent once typing pauses.
  const term = useDebouncedValue(current, 500, '');
  const readable = useReadableKnowledge();
  const bases = readable.data ?? [];
  const results = useQueries({
    queries: bases.map((base) => ({
      queryKey: ['knowledge', base.workspaceId, 'issue-search', term],
      queryFn: () =>
        request<{ issues: CrossProjectIssueHit[]; confident: boolean }>(
          `/knowledge/${base.workspaceId}/issues/search?${new URLSearchParams({ q: term })}`,
        ),
      enabled: term !== '',
    })),
  });
  return {
    answered:
      !readable.isLoading &&
      (bases.length === 0 ||
        current === '' ||
        (term === current && results.every((result) => result.isError || result.data))),
    confident: results.some((result) => result.data?.confident),
    issues: results.flatMap((result) => (result.data?.confident ? result.data.issues : [])),
  };
}
