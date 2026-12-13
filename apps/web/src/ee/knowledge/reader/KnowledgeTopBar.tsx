import type { ReactNode } from 'react';
import { ChevronRight } from 'lucide-react';
import Link from 'next/link';
import { useTranslations } from 'next-intl';
import { knowledgeSettingsPath } from '../knowledgePaths';

export default function KnowledgeTopBar({
  workspaceId,
  current,
  children,
}: {
  workspaceId: number;
  current: string;
  children?: ReactNode;
}) {
  const t = useTranslations('zuna.knowledge');
  return (
    <header className="flex h-12 shrink-0 items-center gap-1 bg-background px-3">
      <nav className="flex min-w-0 items-center gap-0.5 text-[13px]" aria-label={t('breadcrumb')}>
        <Link
          href={knowledgeSettingsPath(workspaceId)}
          className="rounded-sm px-1.5 py-0.5 text-muted-foreground transition-colors hover:bg-accent hover:text-foreground"
        >
          {t('title')}
        </Link>
        <ChevronRight
          className="size-3.5 shrink-0 text-muted-foreground/60 rtl:rotate-180"
          aria-hidden
        />
        <span className="truncate px-1.5 py-0.5 font-medium" aria-current="page" dir="auto">
          {current}
        </span>
      </nav>
      {children && <div className="ms-auto flex items-center gap-1">{children}</div>}
    </header>
  );
}
