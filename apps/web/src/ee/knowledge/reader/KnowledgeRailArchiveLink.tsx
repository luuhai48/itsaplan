import { Archive } from 'lucide-react';
import Link from 'next/link';
import { useTranslations } from 'next-intl';
import { cn } from '@/lib/utils';
import { knowledgeArchivePath } from '../knowledgePaths';

export default function KnowledgeRailArchiveLink({
  workspaceId,
  count,
  active,
}: {
  workspaceId: number;
  count: number | null;
  active: boolean;
}) {
  const t = useTranslations('zuna.knowledge');
  return (
    <div className="shrink-0 p-2">
      <Link
        href={knowledgeArchivePath(workspaceId)}
        aria-current={active ? 'page' : undefined}
        className={cn(
          'flex h-8 items-center gap-2.5 rounded-md ps-6.5 pe-2 text-sm text-muted-foreground transition-colors duration-100 outline-none hover:bg-accent hover:text-foreground focus-visible:ring-2 focus-visible:ring-ring/60',
          active && 'bg-accent font-medium text-foreground',
        )}
      >
        <Archive className="size-4 shrink-0" />
        {t('archived')}
        {count !== null && <span className="ms-auto text-xs tabular-nums">{count}</span>}
      </Link>
    </div>
  );
}
