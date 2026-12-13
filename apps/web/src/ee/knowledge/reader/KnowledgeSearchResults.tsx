'use client';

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
      {data.map((hit) => (
        <DocumentsRailLink
          key={hit.id}
          href={knowledgePath(workspaceId, hit.id)}
          active={hit.id === activeId}
          icon={<DocumentsRailIcon icon={null} />}
          title={hit.title.trim() || t('untitled')}
        />
      ))}
    </div>
  );
}
