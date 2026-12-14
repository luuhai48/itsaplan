'use client';

import { useState } from 'react';
import { useRouter } from 'next/navigation';
import { Plus, Settings } from 'lucide-react';
import { useTranslations } from 'next-intl';
import { useDebouncedValue } from '@/hooks/useDebouncedValue';
import { toast } from 'sonner';
import DocumentIconButton from '@/features/documents/components/DocumentIconButton';
import DocumentsRailIcon from '@/features/documents/components/DocumentsRailIcon';
import DocumentsRailLink from '@/features/documents/components/rail/DocumentsRailLink';
import { knowledgePath, knowledgeSettingsPath } from '../knowledgePaths';
import { useCreateKnowledgePage, useKnowledgePages } from '../useKnowledgePages';
import KnowledgeRailArchiveLink from './KnowledgeRailArchiveLink';
import KnowledgeRailSearch from './KnowledgeRailSearch';
import KnowledgeSearchResults from './KnowledgeSearchResults';
import KnowledgeTree from './KnowledgeTree';
import type { KnowledgeView } from './KnowledgeLayout';

export default function KnowledgeRail({
  workspaceId,
  view,
  activeId,
  canRead,
  canEdit,
}: {
  workspaceId: number;
  view: KnowledgeView;
  activeId: number | null;
  canRead: boolean;
  canEdit: boolean;
}) {
  const t = useTranslations('zuna.knowledge');
  const router = useRouter();
  const pages = useKnowledgePages(workspaceId, false, canRead);
  const archived = useKnowledgePages(workspaceId, true, canRead);
  const create = useCreateKnowledgePage(workspaceId);
  const [search, setSearch] = useState('');
  // Each search calls the embedding server, so a query is sent once typing pauses.
  const term = useDebouncedValue(search.trim(), 500);
  const live = pages.data ?? [];

  async function addPage(parentId: number | null) {
    const page = await create.mutateAsync({ parentId });
    toast.success(t('pageCreated'));
    router.push(knowledgePath(workspaceId, page.id));
  }

  return (
    <aside
      aria-label={t('title')}
      className="flex w-68 shrink-0 flex-col overflow-hidden bg-rail max-md:hidden"
    >
      <div className="flex h-12 shrink-0 items-center gap-1.5 ps-4 pe-2">
        <h2 className="text-sm font-semibold tracking-[-0.01em]">{t('title')}</h2>
        {pages.isSuccess && (
          <span className="text-xs text-muted-foreground tabular-nums">{live.length}</span>
        )}
        {canEdit && (
          <DocumentIconButton
            label={t('newPage')}
            className="ms-auto"
            disabled={create.isPending}
            onClick={() => void addPage(null)}
          >
            <Plus />
          </DocumentIconButton>
        )}
      </div>
      {canRead && <KnowledgeRailSearch value={search} onChange={setSearch} />}
      <div className="min-h-0 flex-1 [scrollbar-width:thin] overflow-y-auto px-2 pt-1 pb-4">
        {term ? (
          <KnowledgeSearchResults workspaceId={workspaceId} query={term} activeId={activeId} />
        ) : (
          <>
            <DocumentsRailLink
              href={knowledgeSettingsPath(workspaceId)}
              active={view === 'settings'}
              icon={<DocumentsRailIcon icon={null} fallback={<Settings className="size-3.5" />} />}
              title={t('settings')}
            />
            {canRead && (
              <section className="mt-4">
                <h3 className="flex h-7 items-center ps-6.5 text-xs font-medium text-muted-foreground">
                  {t('pagesGroup')}
                </h3>
                {pages.isSuccess && live.length === 0 ? (
                  <p className="py-2 ps-6.5 text-[13px] text-muted-foreground">{t('noPages')}</p>
                ) : (
                  <KnowledgeTree
                    workspaceId={workspaceId}
                    pages={live}
                    parentId={null}
                    depth={0}
                    activeId={activeId}
                    onAddChild={canEdit && !create.isPending ? (id) => void addPage(id) : undefined}
                  />
                )}
              </section>
            )}
          </>
        )}
      </div>
      {canRead && (live.length > 0 || Boolean(archived.data?.length)) && (
        <KnowledgeRailArchiveLink
          workspaceId={workspaceId}
          count={archived.data?.length ?? null}
          active={view === 'archive'}
        />
      )}
    </aside>
  );
}
