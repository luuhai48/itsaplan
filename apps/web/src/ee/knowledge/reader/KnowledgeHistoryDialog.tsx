'use client';

import { useState } from 'react';
import { useQuery } from '@tanstack/react-query';
import { useTranslations } from 'next-intl';
import { toast } from 'sonner';
import Markdown from '@/components/common/Markdown';
import Modal from '@/components/common/overlay/Modal';
import { Button } from '@/components/ui/button';
import { Skeleton } from '@/components/ui/skeleton';
import { request } from '@/lib/api/core/client';
import {
  type KnowledgePage,
  useKnowledgeRevisions,
  useRestoreKnowledgeRevision,
} from '../useKnowledgePages';
import KnowledgeHistoryList from './KnowledgeHistoryList';

export default function KnowledgeHistoryDialog({
  workspaceId,
  page,
  canRestore,
  onBeforeRestore,
  onClose,
}: {
  workspaceId: number;
  page: KnowledgePage;
  canRestore: boolean;
  onBeforeRestore: () => Promise<void>;
  onClose: () => void;
}) {
  const t = useTranslations('zuna.knowledge');
  const revisions = useKnowledgeRevisions(workspaceId, page.id);
  const restore = useRestoreKnowledgeRevision(workspaceId, page.id);
  const [selectedId, setSelectedId] = useState<number | null>(null);
  const selected = selectedId ?? revisions.data?.[0]?.id ?? null;
  const preview = useQuery({
    queryKey: ['knowledge', workspaceId, 'page', page.id, 'revision', selected],
    queryFn: () =>
      request<{ id: number; version: number; title: string; content: string }>(
        `/knowledge/${workspaceId}/pages/${page.id}/revisions/${selected}`,
      ),
    enabled: selected !== null,
  });

  async function restoreSelected() {
    if (selected === null) return;
    await onBeforeRestore();
    await restore.mutateAsync(selected);
    toast.success(t('revisionRestored'));
    onClose();
  }

  const isCurrent = preview.data?.version === page.version;

  return (
    <Modal title={t('history')} crumb={page.title || t('untitled')} wide="xl" onClose={onClose}>
      <div className="grid min-h-96 gap-4 md:grid-cols-[16rem_1fr]">
        <KnowledgeHistoryList
          revisions={revisions.data}
          loading={revisions.isLoading}
          version={page.version}
          selectedId={selected}
          onSelect={setSelectedId}
        />
        <div className="flex min-w-0 flex-col gap-3">
          {preview.data ? (
            <>
              <h3 className="text-lg font-semibold" dir="auto">
                {preview.data.title || t('untitled')}
              </h3>
              <div className="max-h-[60vh] overflow-y-auto text-sm" dir="auto">
                <Markdown>{preview.data.content}</Markdown>
              </div>
            </>
          ) : (
            <Skeleton className="h-40" />
          )}
          {canRestore && preview.data && !isCurrent && (
            <Button
              className="self-end"
              disabled={restore.isPending}
              onClick={() => void restoreSelected()}
            >
              {t('restoreRevision')}
            </Button>
          )}
        </div>
      </div>
    </Modal>
  );
}
