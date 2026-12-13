'use client';

import { useState } from 'react';
import Link from 'next/link';
import { ChevronRight, Plus } from 'lucide-react';
import { useTranslations } from 'next-intl';
import DocumentIconButton from '@/features/documents/components/DocumentIconButton';
import DocumentsRailIcon from '@/features/documents/components/DocumentsRailIcon';
import { cn } from '@/lib/utils';
import { knowledgePath } from '../knowledgePaths';
import type { KnowledgePageSummary } from '../useKnowledgePages';

// A row with subpages starts open. `onAddChild` is set while the reader may create pages.
export default function KnowledgeTree({
  workspaceId,
  pages,
  parentId,
  depth,
  activeId,
  onAddChild,
}: {
  workspaceId: number;
  pages: KnowledgePageSummary[];
  parentId: number | null;
  depth: number;
  activeId: number | null;
  onAddChild?: (parentId: number) => void;
}) {
  const t = useTranslations('zuna.knowledge');
  const [closed, setClosed] = useState<Set<number>>(new Set());
  const children = pages.filter((page) => page.parentId === parentId);
  if (children.length === 0) return null;

  function toggle(id: number) {
    setClosed((previous) => {
      const next = new Set(previous);
      if (next.has(id)) next.delete(id);
      else next.add(id);
      return next;
    });
  }

  return (
    <ul role={depth === 0 ? 'tree' : 'group'}>
      {children.map((page) => {
        const title = page.title.trim() || t('untitled');
        const hasChildren = pages.some((entry) => entry.parentId === page.id);
        const expanded = hasChildren && !closed.has(page.id);
        const active = page.id === activeId;
        return (
          <li
            key={page.id}
            role="treeitem"
            aria-selected={active}
            aria-expanded={hasChildren ? expanded : undefined}
          >
            <div
              style={{ paddingInlineStart: `${2 + Math.min(depth, 12) * 14}px` }}
              className={cn(
                'group/row flex h-8 items-center rounded-md pe-1 text-sm transition-colors duration-100 hover:bg-accent',
                active && 'bg-accent font-medium',
              )}
            >
              <button
                type="button"
                className={cn(
                  'grid size-5.5 shrink-0 place-items-center rounded-sm text-muted-foreground hover:bg-foreground/8 hover:text-foreground',
                  !hasChildren && 'invisible',
                )}
                tabIndex={hasChildren ? 0 : -1}
                aria-label={expanded ? t('collapse', { title }) : t('expand', { title })}
                onClick={() => toggle(page.id)}
              >
                <ChevronRight
                  className={cn(
                    'size-3.5 transition-transform duration-200 rtl:rotate-180',
                    expanded && 'rotate-90 rtl:rotate-90',
                  )}
                />
              </button>
              <Link
                href={knowledgePath(workspaceId, page.id)}
                aria-current={active ? 'page' : undefined}
                className="flex h-full min-w-0 flex-1 items-center gap-2 rounded-sm pe-1 outline-none focus-visible:ring-2 focus-visible:ring-ring/60"
              >
                <DocumentsRailIcon icon={page.icon} />
                <span className="min-w-0 flex-1 truncate" dir="auto">
                  {title}
                </span>
              </Link>
              {onAddChild && (
                <DocumentIconButton
                  label={t('newSubpage')}
                  className="size-6 opacity-0 group-hover/row:opacity-100 focus-visible:opacity-100 pointer-coarse:opacity-100"
                  onClick={() => onAddChild(page.id)}
                >
                  <Plus />
                </DocumentIconButton>
              )}
            </div>
            {expanded && (
              <KnowledgeTree
                workspaceId={workspaceId}
                pages={pages}
                parentId={page.id}
                depth={depth + 1}
                activeId={activeId}
                onAddChild={onAddChild}
              />
            )}
          </li>
        );
      })}
    </ul>
  );
}
