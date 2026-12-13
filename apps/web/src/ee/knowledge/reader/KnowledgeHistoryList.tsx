import { Check } from 'lucide-react';
import { useTranslations } from 'next-intl';
import { Skeleton } from '@/components/ui/skeleton';
import { useRelativeTime } from '@/context/relativeTimeContext';
import { cn } from '@/lib/utils';
import type { KnowledgeRevision } from '../useKnowledgePages';

export default function KnowledgeHistoryList({
  revisions,
  loading,
  version,
  selectedId,
  onSelect,
}: {
  revisions: KnowledgeRevision[] | undefined;
  loading: boolean;
  version: number;
  selectedId: number | null;
  onSelect: (revisionId: number) => void;
}) {
  const t = useTranslations('zuna.knowledge');
  const relativeTime = useRelativeTime();

  if (loading) return <Skeleton className="h-40" />;
  if (!revisions?.length) {
    return <p className="p-3 text-sm text-muted-foreground">{t('noHistory')}</p>;
  }

  return (
    <ol aria-label={t('history')} className="max-h-[60vh] overflow-y-auto">
      {revisions.map((revision) => {
        const current = revision.version === version;
        return (
          <li key={revision.id}>
            <button
              type="button"
              className={cn(
                'flex w-full flex-col gap-1 rounded-md px-3 py-2 text-start outline-none hover:bg-muted/70 focus-visible:ring-2 focus-visible:ring-ring',
                selectedId === revision.id && 'bg-accent text-accent-foreground',
              )}
              aria-current={selectedId === revision.id ? 'true' : undefined}
              onClick={() => onSelect(revision.id)}
            >
              <span className="flex items-center justify-between gap-2 text-sm font-medium">
                {current
                  ? t('currentVersion', { version: revision.version })
                  : t('savedVersion', { version: revision.version })}
                {current && <Check className="size-3.5 text-primary" aria-hidden />}
              </span>
              <span className="truncate text-xs text-muted-foreground">
                {t('versionBy', {
                  name: revision.createdByName ?? t('unknownAuthor'),
                  time: relativeTime(revision.createdAt),
                })}
              </span>
            </button>
          </li>
        );
      })}
    </ol>
  );
}
