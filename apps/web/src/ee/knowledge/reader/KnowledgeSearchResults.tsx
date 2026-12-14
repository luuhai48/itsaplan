'use client';

import { SquareDot } from 'lucide-react';
import { useTranslations } from 'next-intl';
import DocumentsRailIcon from '@/features/documents/components/DocumentsRailIcon';
import DocumentsRailLink from '@/features/documents/components/rail/DocumentsRailLink';
import { useDebouncedValue } from '@/hooks/useDebouncedValue';
import { knowledgePath } from '../knowledgePaths';
import { useKnowledgeSearch } from '../useKnowledgePages';

export default function KnowledgeSearchResults({
  workspaceId,
  query,
  activeId,
}: {
  workspaceId: number;
  query: string;
  activeId: number | null;
}) {
  const t = useTranslations('zuna.knowledge');
  const term = useDebouncedValue(query, 250);
  const { data, isFetching } = useKnowledgeSearch(workspaceId, term);

  if (!data) return null;
  if (data.length === 0 && !isFetching) {
    return <p className="py-4 ps-6.5 text-[13px] text-muted-foreground">{t('noResults')}</p>;
  }
  return (
    <div className="flex flex-col">
      {data.map((hit) =>
        hit.kind === 'page' ? (
          <DocumentsRailLink
            key={`page-${hit.id}`}
            href={knowledgePath(workspaceId, hit.id)}
            active={hit.id === activeId}
            icon={<DocumentsRailIcon icon={null} />}
            title={hit.title.trim() || t('untitled')}
          />
        ) : (
          <DocumentsRailLink
            key={`issue-${hit.id}`}
            href={`/issue/${hit.id}`}
            active={false}
            icon={<SquareDot className="size-4 shrink-0 text-muted-foreground" aria-hidden />}
            title={hit.title}
            detail={
              <span className="shrink-0 text-xs text-muted-foreground tabular-nums" dir="ltr">
                {hit.issueKey}
              </span>
            }
          />
        ),
      )}
    </div>
  );
}
