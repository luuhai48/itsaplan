import { useTranslations } from 'next-intl';
import OnOffStatus from '@/components/common/fields/OnOffStatus';
import PageHeader from '@/components/common/page/PageHeader';
import KnowledgeTopBar from './KnowledgeTopBar';

// Settings for someone who reads the pages without managing the workspace: the knowledge base
// is on, since they reach it, and only the owner changes it.
export default function KnowledgeGuestSettings({ workspaceId }: { workspaceId: number }) {
  const t = useTranslations('zuna.knowledge');
  return (
    <div className="flex min-h-0 min-w-0 flex-1 flex-col">
      <KnowledgeTopBar workspaceId={workspaceId} current={t('settings')} />
      <div className="mx-auto w-full max-w-3xl px-[clamp(16px,2.5vw,32px)] pt-8">
        <PageHeader
          title={t('settings')}
          description={t('description')}
          actions={<OnOffStatus on>{t('on')}</OnOffStatus>}
        />
        <p className="text-sm text-muted-foreground">{t('ownerOnly')}</p>
      </div>
    </div>
  );
}
