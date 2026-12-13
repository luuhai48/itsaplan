'use client';

import { useState } from 'react';
import { BookOpen } from 'lucide-react';
import { useTranslations } from 'next-intl';
import { toast } from 'sonner';
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from '@/components/ui/select';
import { TeamFormSection } from '@/features/teams/components/TeamFormSection';
import type { AiAgent } from '@/lib/api/endpoints/agents';
import { useTeamQuery } from '@/services/teams.service';
import { useWorkspacesQuery } from '@/services/workspaces.service';
import { type KnowledgeAccess, useAgentKnowledge, useSetAgentKnowledge } from './useKnowledge';

const ACCESS: KnowledgeAccess[] = ['off', 'read', 'edit'];

// What an internal agent may do in the workspace's knowledge base. Saved at once, not with the
// form: the workspace owner and admins set it, when they may manage the agent.
export default function AgentKnowledgeSection({
  teamId,
  agent,
}: {
  teamId: number;
  agent: AiAgent;
}) {
  const t = useTranslations('zuna.knowledge.agent');
  const [open, setOpen] = useState(false);
  const { data } = useAgentKnowledge(teamId, agent.id);
  const save = useSetAgentKnowledge(teamId, agent.id);
  const workspaceId = useTeamQuery(teamId).data?.workspaceId;
  const role = useWorkspacesQuery().data?.find((w) => w.id === workspaceId)?.role ?? null;
  const editable = role !== null && agent.canManage;
  const access = data?.access ?? 'off';

  return (
    <TeamFormSection
      open={open}
      onOpenChange={setOpen}
      icon={BookOpen}
      title={t('title')}
      hint={t('hint')}
      headerRight={data ? t(`access.${access}`) : undefined}
    >
      <div className="flex flex-wrap items-center justify-between gap-2">
        <span className="min-w-0 text-xs text-muted-foreground">{t(`help.${access}`)}</span>
        {editable ? (
          <Select
            value={access}
            disabled={!data || save.isPending}
            onValueChange={(v) =>
              save.mutate(v as KnowledgeAccess, { onSuccess: () => toast.success(t('saved')) })
            }
          >
            <SelectTrigger className="min-w-[150px]" aria-label={t('title')}>
              <SelectValue />
            </SelectTrigger>
            <SelectContent>
              {ACCESS.map((value) => (
                <SelectItem key={value} value={value}>
                  {t(`access.${value}`)}
                </SelectItem>
              ))}
            </SelectContent>
          </Select>
        ) : (
          <span className="text-sm font-medium">{t(`access.${access}`)}</span>
        )}
      </div>
      {!editable && <p className="text-xs text-muted-foreground">{t('adminOnly')}</p>}
    </TeamFormSection>
  );
}
