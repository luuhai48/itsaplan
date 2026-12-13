'use client';

import { useEffect } from 'react';
import { notFound, useRouter } from 'next/navigation';
import { useTranslations } from 'next-intl';
import PageSkeleton from '@/components/common/skeleton/PageSkeleton';
import { knowledgePath } from './knowledgePaths';
import KnowledgeArchive from './reader/KnowledgeArchive';
import KnowledgeLayout from './reader/KnowledgeLayout';
import KnowledgePageView from './reader/KnowledgePageView';
import { useKnowledgePages, useReadableKnowledge } from './useKnowledgePages';

// `knowledge/pages/:pageId` and `knowledge/archived`. `knowledge/pages` opens the first page.
export default function KnowledgeSubPage({
  workspaceId,
  path,
}: {
  workspaceId: number;
  path: string[];
}) {
  const t = useTranslations('zuna.knowledge');
  const router = useRouter();
  const kb = useReadableKnowledge().data?.find((entry) => entry.workspaceId === workspaceId);
  const pages = useKnowledgePages(workspaceId, false, kb !== undefined);
  const [segment, rawId, ...rest] = path;
  const pageId = rawId && /^\d+$/.test(rawId) ? Number(rawId) : null;
  const archive = segment === 'archived' && path.length === 1;
  const page = segment === 'pages' && rest.length === 0 && (rawId === undefined || pageId !== null);
  const first = pages.data?.find((entry) => entry.parentId === null);

  useEffect(() => {
    if (page && pageId === null && first) router.replace(knowledgePath(workspaceId, first.id));
  }, [page, pageId, first, router, workspaceId]);

  if (!archive && !page) notFound();

  return (
    <KnowledgeLayout
      workspaceId={workspaceId}
      view={archive ? 'archive' : 'page'}
      activeId={pageId}
    >
      {archive && (
        <KnowledgeArchive
          workspaceId={workspaceId}
          canEdit={kb?.canEdit ?? false}
          canDelete={kb?.canDelete ?? false}
        />
      )}
      {page && pageId === null && pages.isSuccess && !first && (
        <p className="p-10 text-sm text-muted-foreground">{t('noPages')}</p>
      )}
      {page && pageId === null && !(pages.isSuccess && !first) && <PageSkeleton />}
      {page && pageId !== null && (
        <KnowledgePageView
          key={pageId}
          workspaceId={workspaceId}
          pageId={pageId}
          canEdit={kb?.canEdit ?? false}
          canDelete={kb?.canDelete ?? false}
        />
      )}
    </KnowledgeLayout>
  );
}
