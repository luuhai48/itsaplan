'use client';

import { useIsFetching } from '@tanstack/react-query';
import { notFound } from 'next/navigation';
import type { WorkspaceSummary } from '@/lib/api/endpoints/workspaces';
import { useWorkspaceQuery } from '@/services/workspaces.service';
import { useWorkspaceSettingsSections } from '../../hooks/useWorkspaceSettingsSections';

// A build's sections can depend on the workspace and on queries of their own, so a link
// straight to one waits for those to load before it calls the section unknown.
export default function WorkspaceExtraSectionPage({
  workspace,
  sectionId,
  path,
}: {
  workspace: WorkspaceSummary;
  sectionId: string;
  path?: string[];
}) {
  const sections = useWorkspaceSettingsSections(workspace);
  const pending = useWorkspaceQuery(workspace.id, workspace.role !== null).isLoading;
  const loading = useIsFetching() > 0;
  const section = sections.find((entry) => entry.id === sectionId);
  if (path) {
    if (section?.SubPage) return <section.SubPage workspaceId={workspace.id} path={path} />;
  } else if (section?.Component) {
    return <section.Component workspaceId={workspace.id} />;
  }
  if (pending || loading) return null;
  notFound();
}
