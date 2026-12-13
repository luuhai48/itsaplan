'use client';

import type { ReactNode } from 'react';
import { useTranslations } from 'next-intl';
import { useReadableKnowledge } from '../useKnowledgePages';
import KnowledgeRail from './KnowledgeRail';

export type KnowledgeView = 'settings' | 'archive' | 'page';

export default function KnowledgeLayout({
  workspaceId,
  view,
  activeId,
  children,
}: {
  workspaceId: number;
  view: KnowledgeView;
  activeId: number | null;
  children: ReactNode;
}) {
  const t = useTranslations('zuna.knowledge');
  const readable = useReadableKnowledge();
  const kb = readable.data?.find((entry) => entry.workspaceId === workspaceId);

  return (
    <div className="flex min-h-0 flex-1 overflow-hidden">
      <KnowledgeRail
        workspaceId={workspaceId}
        view={view}
        activeId={activeId}
        canRead={kb !== undefined}
        canEdit={kb?.canEdit ?? false}
      />
      <div className="flex min-w-0 flex-1 flex-col overflow-hidden bg-background">
        {view !== 'settings' && readable.isSuccess && !kb ? (
          <p className="p-8 text-sm text-muted-foreground">{t('notFound')}</p>
        ) : (
          children
        )}
      </div>
    </div>
  );
}
