'use client';

import { useState } from 'react';
import Link from 'next/link';
import { RotateCcw, Trash2 } from 'lucide-react';
import { useTranslations } from 'next-intl';
import { toast } from 'sonner';
import { EmptyState } from '@/components/common/page/EmptyState';
import PageHeader from '@/components/common/page/PageHeader';
import ListSkeleton from '@/components/common/skeleton/ListSkeleton';
import DocumentIconButton from '@/features/documents/components/DocumentIconButton';
import DocumentsRailIcon from '@/features/documents/components/DocumentsRailIcon';
import { formatShortDate } from '@/utils/dates';
import { knowledgePath } from '../knowledgePaths';
import {
  type KnowledgePageSummary,
  useKnowledgePages,
  useArchiveKnowledgePage,
  useDeleteKnowledgePage,
} from '../useKnowledgePages';
import KnowledgeDeleteDialog from './KnowledgeDeleteDialog';
import KnowledgeTopBar from './KnowledgeTopBar';

// The archived pages, newest first. Editors restore them; the owner and admins delete them.
export default function KnowledgeArchive({
  workspaceId,
  canEdit,
  canDelete,
}: {
  workspaceId: number;
  canEdit: boolean;
  canDelete: boolean;
}) {
  const t = useTranslations('zuna.knowledge');
  const archived = useKnowledgePages(workspaceId, true);
  const restore = useArchiveKnowledgePage(workspaceId);
  const remove = useDeleteKnowledgePage(workspaceId);
  const [deleting, setDeleting] = useState<KnowledgePageSummary | null>(null);
  const name = (page: KnowledgePageSummary) => page.title.trim() || t('untitled');
  const pages = [...(archived.data ?? [])].sort(
    (a, b) => Date.parse(b.archivedAt ?? '') - Date.parse(a.archivedAt ?? ''),
  );

  return (
    <div className="flex min-h-0 min-w-0 flex-1 flex-col">
      <KnowledgeTopBar workspaceId={workspaceId} current={t('archived')} />
      <div className="min-h-0 flex-1 overflow-y-auto">
        <div className="px-[clamp(16px,2.5vw,32px)] pt-8 pb-24">
          <PageHeader title={t('archived')} description={t('archiveDescription')} />
          {archived.isLoading && <ListSkeleton rows={4} rowClassName="h-12" />}
          {archived.isSuccess && pages.length === 0 && (
            <EmptyState title={t('noArchived')} description={t('archiveDescription')} />
          )}
          {pages.length > 0 && (
            <ul className="divide-y rounded-lg border">
              {pages.map((page) => (
                <li key={page.id} className="flex items-center gap-3 px-3 py-2.5">
                  <Link
                    href={knowledgePath(workspaceId, page.id)}
                    className="flex min-w-0 flex-1 items-center gap-2.5 text-sm font-medium hover:underline"
                  >
                    <DocumentsRailIcon icon={page.icon} />
                    <span className="truncate" dir="auto">
                      {name(page)}
                    </span>
                  </Link>
                  {page.archivedAt && (
                    <time
                      dateTime={page.archivedAt}
                      className="shrink-0 text-[13px] text-muted-foreground tabular-nums"
                    >
                      {formatShortDate(page.archivedAt)}
                    </time>
                  )}
                  {canEdit && (
                    <DocumentIconButton
                      label={t('restore')}
                      disabled={restore.isPending}
                      onClick={() =>
                        restore.mutate(
                          { pageId: page.id, archived: false },
                          {
                            onSuccess: () => toast.success(t('pageRestored')),
                          },
                        )
                      }
                    >
                      <RotateCcw />
                    </DocumentIconButton>
                  )}
                  {canDelete && (
                    <DocumentIconButton
                      label={t('deletePermanently')}
                      className="hover:text-destructive"
                      onClick={() => setDeleting(page)}
                    >
                      <Trash2 />
                    </DocumentIconButton>
                  )}
                </li>
              ))}
            </ul>
          )}
        </div>
      </div>
      {deleting && (
        <KnowledgeDeleteDialog
          title={deleting.title}
          onClose={() => setDeleting(null)}
          onDelete={async () => {
            await remove.mutateAsync(deleting.id);
            setDeleting(null);
            toast.success(t('pageDeleted'));
          }}
        />
      )}
    </div>
  );
}
