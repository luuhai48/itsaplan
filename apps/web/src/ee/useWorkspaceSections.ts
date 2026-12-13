'use client';

import { BookOpen, MessagesSquare } from 'lucide-react';
import { useTranslations } from 'next-intl';
import type { WorkspaceSummary } from '@/lib/api/endpoints/workspaces';
import type { WorkspaceSection } from '@/features/teams/types/workspaceSection';
import { useWorkspaceSections as useCoreWorkspaceSections } from '@/ce';
import WorkspaceMattermostPage from './mattermost/WorkspaceMattermostPage';
import KnowledgeIndexPage from './knowledge/KnowledgeIndexPage';
import KnowledgeSubPage from './knowledge/KnowledgeSubPage';
import useWorkspaceGuestSection from './knowledge/useWorkspaceGuestSection';
import WorkspaceAuditLogPage from './audit-log/WorkspaceAuditLogPage';
import WorkspaceAgentBudgetsPage from './agent-budgets/WorkspaceAgentBudgetsPage';
import WorkspaceDashboardPage from './dashboard/WorkspaceDashboardPage';
import proEdition from './proEdition';

const EDITION_PAGES: Record<string, WorkspaceSection['Component']> = {
  dashboard: WorkspaceDashboardPage,
  'agent-budgets': WorkspaceAgentBudgetsPage,
  'audit-log': WorkspaceAuditLogPage,
};

// The core's list, with the edition's pages in place of the previews of them, and the
// edition's own sections after it.
export default function useWorkspaceSections(
  workspace: WorkspaceSummary,
  core: WorkspaceSection[],
): WorkspaceSection[] {
  const t = useTranslations('zuna.mattermost');
  const tKnowledge = useTranslations('zuna.knowledge');
  const sections = useCoreWorkspaceSections(workspace, core);
  const guestSection = useWorkspaceGuestSection(workspace.id);
  if (!proEdition) return sections;
  const knowledge: WorkspaceSection = {
    id: 'knowledge',
    label: tKnowledge('title'),
    icon: BookOpen,
    group: 'overview',
    Component: KnowledgeIndexPage,
    SubPage: KnowledgeSubPage,
  };
  // Someone who reads the knowledge base without managing the workspace opens only that.
  if (!workspace.role) return guestSection === knowledge.id ? [knowledge] : [];
  return [
    ...sections.map((section) => {
      const Component = EDITION_PAGES[section.id];
      return Component ? { ...section, Component } : section;
    }),
    knowledge,
    {
      id: 'mattermost',
      label: t('title'),
      icon: MessagesSquare,
      group: 'settings' as const,
      Component: WorkspaceMattermostPage,
    },
  ];
}
