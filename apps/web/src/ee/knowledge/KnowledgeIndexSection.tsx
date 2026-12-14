'use client';

import { useState } from 'react';
import { RefreshCw } from 'lucide-react';
import { useTranslations } from 'next-intl';
import { toast } from 'sonner';
import OnOffStatus from '@/components/common/fields/OnOffStatus';
import ConfirmDialog from '@/components/common/overlay/ConfirmDialog';
import SettingsCard from '@/components/common/page/SettingsCard';
import SettingsSection from '@/components/common/page/SettingsSection';
import { Button } from '@/components/ui/button';
import { useKnowledgeIndex, useReindexKnowledge } from './useKnowledge';

// What search finds and whether the embedding server answers, for the owner and admins.
export default function KnowledgeIndexSection({ workspaceId }: { workspaceId: number }) {
  const t = useTranslations('zuna.knowledge');
  const { data } = useKnowledgeIndex(workspaceId);
  const reindex = useReindexKnowledge(workspaceId);
  const [confirming, setConfirming] = useState(false);

  if (!data) return null;
  if (data.embeddingServer === 'off') {
    return (
      <SettingsSection title={t('index')}>
        <p className="text-sm text-muted-foreground">{t('indexOff')}</p>
      </SettingsSection>
    );
  }

  const rows = [
    [t('indexChunks'), data.chunks],
    [t('indexWaiting'), data.waiting],
    [t('indexFailed'), data.failed],
  ] as const;

  return (
    <SettingsSection
      title={t('index')}
      description={t('indexHint')}
      action={
        <Button
          size="sm"
          variant="outline"
          className="h-8 gap-1.5"
          onClick={() => setConfirming(true)}
        >
          <RefreshCw className="size-3.5" />
          {t('reindex')}
        </Button>
      }
    >
      <SettingsCard className="divide-y divide-border/60">
        <div className="flex items-center justify-between p-3 text-sm">
          <span>{t('embeddingServer')}</span>
          <OnOffStatus on={data.embeddingServer === 'up'}>
            {t(data.embeddingServer === 'up' ? 'serverUp' : 'serverDown')}
          </OnOffStatus>
        </div>
        {rows.map(([label, value]) => (
          <div key={label} className="flex items-center justify-between p-3 text-sm">
            <span>{label}</span>
            <span className="text-muted-foreground tabular-nums">{value}</span>
          </div>
        ))}
        {data.lastError && (
          <p className="p-3 text-xs break-words text-destructive" dir="auto">
            {data.lastError}
          </p>
        )}
      </SettingsCard>
      {confirming && (
        <ConfirmDialog
          title={t('reindexTitle')}
          confirmLabel={t('reindex')}
          destructive={false}
          onClose={() => setConfirming(false)}
          onConfirm={async () => {
            await reindex.mutateAsync();
            toast.success(t('reindexStarted'));
            setConfirming(false);
          }}
        >
          <p className="text-sm text-muted-foreground">{t('reindexBody')}</p>
        </ConfirmDialog>
      )}
    </SettingsSection>
  );
}
