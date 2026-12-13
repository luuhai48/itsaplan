'use client';

import PageSkeleton from '@/components/common/skeleton/PageSkeleton';
import { useWorkspacesQuery } from '@/services/workspaces.service';
import KnowledgeGuestSettings from './reader/KnowledgeGuestSettings';
import KnowledgeLayout from './reader/KnowledgeLayout';
import WorkspaceKnowledgePage from './WorkspaceKnowledgePage';

// `role` is null for someone who reads the pages without managing the workspace.
export default function KnowledgeIndexPage({ workspaceId }: { workspaceId: number }) {
  const role = useWorkspacesQuery().data?.find((entry) => entry.id === workspaceId)?.role;

  return (
    <KnowledgeLayout workspaceId={workspaceId} view="settings" activeId={null}>
      {role === undefined && <PageSkeleton />}
      {role === null && <KnowledgeGuestSettings workspaceId={workspaceId} />}
      {role && <WorkspaceKnowledgePage workspaceId={workspaceId} />}
    </KnowledgeLayout>
  );
}
