'use client';

import { useState } from 'react';
import { Plus, X } from 'lucide-react';
import { useTranslations } from 'next-intl';
import { toast } from 'sonner';
import Avatar from '@/components/common/Avatar';
import OnOffStatus from '@/components/common/fields/OnOffStatus';
import EnabledSwitch from '@/components/common/inputs/EnabledSwitch';
import PageHeader from '@/components/common/page/PageHeader';
import SettingsCard from '@/components/common/page/SettingsCard';
import SettingsSection from '@/components/common/page/SettingsSection';
import { Button } from '@/components/ui/button';
import { Skeleton } from '@/components/ui/skeleton';
import { useWorkspaceQuery } from '@/services/workspaces.service';
import KnowledgeEditorAddDialog from './KnowledgeEditorAddDialog';
import KnowledgeIndexSection from './KnowledgeIndexSection';
import KnowledgeTopBar from './reader/KnowledgeTopBar';
import {
  useKnowledgeSettings,
  useSetKnowledgeEditors,
  useSetKnowledgeEnabled,
} from './useKnowledge';

// The owner turns the knowledge base on and off and keeps its editor list; admins see both.
export default function WorkspaceKnowledgePage({ workspaceId }: { workspaceId: number }) {
  const t = useTranslations('zuna.knowledge');
  const { data } = useKnowledgeSettings(workspaceId);
  const owner = useWorkspaceQuery(workspaceId).data?.role === 'owner';
  const setEnabled = useSetKnowledgeEnabled(workspaceId);
  const setEditors = useSetKnowledgeEditors(workspaceId);
  const [adding, setAdding] = useState(false);

  function removeEditor(userId: string) {
    const userIds = data!.editors.map((e) => e.userId).filter((id) => id !== userId);
    setEditors.mutate(userIds, { onSuccess: () => toast.success(t('editorRemoved')) });
  }

  const status =
    data &&
    (owner ? (
      <EnabledSwitch
        checked={data.enabled}
        disabled={setEnabled.isPending}
        onChange={(enabled) =>
          setEnabled.mutate(enabled, {
            onSuccess: () => toast.success(t(enabled ? 'turnedOn' : 'turnedOff')),
          })
        }
      />
    ) : (
      <OnOffStatus on={data.enabled}>{t(data.enabled ? 'on' : 'off')}</OnOffStatus>
    ));

  return (
    <div className="flex min-h-0 min-w-0 flex-1 flex-col">
      <KnowledgeTopBar workspaceId={workspaceId} current={t('settings')} />
      <div className="min-h-0 flex-1 overflow-y-auto">
        <div className="mx-auto w-full max-w-3xl px-[clamp(16px,2.5vw,32px)] pt-8 pb-24">
          <PageHeader title={t('settings')} description={t('description')} actions={status} />
          {!data ? (
            <Skeleton className="h-40 w-full" />
          ) : (
            <div className="flex flex-col gap-8">
              {!owner && <p className="text-sm text-muted-foreground">{t('ownerOnly')}</p>}
              <SettingsSection
                title={t('editors')}
                description={t('editorsHint')}
                action={
                  owner && (
                    <Button size="sm" className="h-8 gap-1.5" onClick={() => setAdding(true)}>
                      <Plus className="size-3.5" />
                      {t('addEditor')}
                    </Button>
                  )
                }
              >
                <SettingsCard className="divide-y divide-border/60">
                  {data.editors.length === 0 && (
                    <p className="p-4 text-sm text-muted-foreground">{t('noEditors')}</p>
                  )}
                  {data.editors.map((editor) => (
                    <div key={editor.userId} className="flex items-center gap-2.5 p-3">
                      <Avatar name={editor.name || editor.email} className="size-8 text-[11px]" />
                      <div className="min-w-0 flex-1">
                        <p className="truncate text-sm font-medium">
                          {editor.name || editor.email}
                        </p>
                        <p className="truncate text-xs text-muted-foreground">{editor.email}</p>
                      </div>
                      {owner && (
                        <Button
                          variant="ghost"
                          size="icon"
                          className="size-7 text-muted-foreground hover:text-destructive"
                          title={t('removeEditor')}
                          disabled={setEditors.isPending}
                          onClick={() => removeEditor(editor.userId)}
                        >
                          <X className="size-4" />
                        </Button>
                      )}
                    </div>
                  ))}
                </SettingsCard>
              </SettingsSection>
              {data.enabled && <KnowledgeIndexSection workspaceId={workspaceId} />}
            </div>
          )}
          {adding && data && (
            <KnowledgeEditorAddDialog
              workspaceId={workspaceId}
              editorIds={data.editors.map((editor) => editor.userId)}
              onClose={() => setAdding(false)}
            />
          )}
        </div>
      </div>
    </div>
  );
}
