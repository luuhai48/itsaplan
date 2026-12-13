'use client';

import { useState } from 'react';
import { useRouter } from 'next/navigation';
import { Archive, History, MoreHorizontal, RotateCcw, Trash2 } from 'lucide-react';
import { useTranslations } from 'next-intl';
import { toast } from 'sonner';
import DocumentIconButton from '@/features/documents/components/DocumentIconButton';
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from '@/components/ui/dropdown-menu';
import { knowledgePath } from '../knowledgePaths';
import {
  type KnowledgePage,
  useArchiveKnowledgePage,
  useDeleteKnowledgePage,
} from '../useKnowledgePages';
import KnowledgeDeleteDialog from './KnowledgeDeleteDialog';
import KnowledgeHistoryDialog from './KnowledgeHistoryDialog';

export default function KnowledgePageMenu({
  workspaceId,
  page,
  canEdit,
  canDelete,
  onBeforeChange,
}: {
  workspaceId: number;
  page: KnowledgePage;
  canEdit: boolean;
  canDelete: boolean;
  // Saves what is typed, so the change below starts from it.
  onBeforeChange: () => Promise<void>;
}) {
  const t = useTranslations('zuna.knowledge');
  const router = useRouter();
  const archive = useArchiveKnowledgePage(workspaceId);
  const remove = useDeleteKnowledgePage(workspaceId);
  const [dialog, setDialog] = useState<'history' | 'delete' | null>(null);
  const archived = page.archivedAt !== null;

  async function setArchived(next: boolean) {
    await onBeforeChange();
    await archive.mutateAsync({ pageId: page.id, archived: next });
    toast.success(next ? t('pageArchived') : t('pageRestored'));
  }

  async function destroy() {
    await remove.mutateAsync(page.id);
    toast.success(t('pageDeleted'));
    router.replace(knowledgePath(workspaceId));
  }

  return (
    <>
      <DropdownMenu>
        <DropdownMenuTrigger asChild>
          <DocumentIconButton label={t('pageActions')}>
            <MoreHorizontal />
          </DocumentIconButton>
        </DropdownMenuTrigger>
        <DropdownMenuContent align="end">
          <DropdownMenuItem onSelect={() => setDialog('history')}>
            <History />
            {t('history')}
          </DropdownMenuItem>
          {canEdit && !archived && (
            <DropdownMenuItem disabled={archive.isPending} onSelect={() => void setArchived(true)}>
              <Archive />
              {t('archive')}
            </DropdownMenuItem>
          )}
          {canEdit && archived && (
            <>
              <DropdownMenuItem
                disabled={archive.isPending}
                onSelect={() => void setArchived(false)}
              >
                <RotateCcw />
                {t('restore')}
              </DropdownMenuItem>
              {canDelete && (
                <>
                  <DropdownMenuSeparator />
                  <DropdownMenuItem variant="destructive" onSelect={() => setDialog('delete')}>
                    <Trash2 />
                    {t('deletePermanently')}
                  </DropdownMenuItem>
                </>
              )}
            </>
          )}
        </DropdownMenuContent>
      </DropdownMenu>
      {dialog === 'history' && (
        <KnowledgeHistoryDialog
          workspaceId={workspaceId}
          page={page}
          canRestore={canEdit && !archived}
          onBeforeRestore={onBeforeChange}
          onClose={() => setDialog(null)}
        />
      )}
      {dialog === 'delete' && (
        <KnowledgeDeleteDialog
          title={page.title}
          onClose={() => setDialog(null)}
          onDelete={destroy}
        />
      )}
    </>
  );
}
