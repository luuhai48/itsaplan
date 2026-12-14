import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { request } from '@/lib/api/core/client';

export type KnowledgeAccess = 'off' | 'read' | 'edit';

const agentKey = (teamId: number, agentId: number) =>
  ['team', teamId, 'ai-agents', agentId, 'knowledge'] as const;
const agentPath = (teamId: number, agentId: number) =>
  `/teams/${teamId}/ai-agents/${agentId}/knowledge`;

export function useAgentKnowledge(teamId: number, agentId: number) {
  return useQuery({
    queryKey: agentKey(teamId, agentId),
    queryFn: () => request<{ access: KnowledgeAccess }>(agentPath(teamId, agentId)),
  });
}

export function useSetAgentKnowledge(teamId: number, agentId: number) {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (access: KnowledgeAccess) =>
      request<{ access: KnowledgeAccess }>(agentPath(teamId, agentId), {
        method: 'PUT',
        body: JSON.stringify({ access }),
      }),
    onSuccess: (data) => qc.setQueryData(agentKey(teamId, agentId), data),
  });
}

export interface KnowledgeSettings {
  enabled: boolean;
  editors: { userId: string; name: string; email: string }[];
}

const settingsKey = (workspaceId: number) => ['workspace', workspaceId, 'knowledge'] as const;
const settingsPath = (workspaceId: number) => `/workspaces/${workspaceId}/knowledge`;
// The knowledge bases the caller reads; useReadableKnowledge fills it.
export const readableKnowledgeKey = ['knowledge'] as const;

export function useKnowledgeSettings(workspaceId: number) {
  return useQuery({
    queryKey: settingsKey(workspaceId),
    queryFn: () => request<KnowledgeSettings>(settingsPath(workspaceId)),
  });
}

export function useSetKnowledgeEnabled(workspaceId: number) {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (enabled: boolean) =>
      request<KnowledgeSettings>(settingsPath(workspaceId), {
        method: 'PUT',
        body: JSON.stringify({ enabled }),
      }),
    onSuccess: (data) => {
      qc.setQueryData(settingsKey(workspaceId), data);
      void qc.invalidateQueries({ queryKey: readableKnowledgeKey });
    },
  });
}

export function useSetKnowledgeEditors(workspaceId: number) {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (userIds: string[]) =>
      request<KnowledgeSettings>(`${settingsPath(workspaceId)}/editors`, {
        method: 'PUT',
        body: JSON.stringify({ userIds }),
      }),
    onSuccess: (data) => qc.setQueryData(settingsKey(workspaceId), data),
  });
}

export interface KnowledgeIndexStatus {
  chunks: number;
  waiting: number;
  failed: number;
  lastError: string | null;
  // off: this instance has no vector database or embedding server, so search is by keywords.
  embeddingServer: 'up' | 'down' | 'off';
}

const indexKey = (workspaceId: number) => ['workspace', workspaceId, 'knowledge', 'index'] as const;

export function useKnowledgeIndex(workspaceId: number) {
  return useQuery({
    queryKey: indexKey(workspaceId),
    queryFn: () => request<KnowledgeIndexStatus>(`${settingsPath(workspaceId)}/index`),
    refetchInterval: (query) => ((query.state.data?.waiting ?? 0) > 0 ? 5_000 : false),
  });
}

export function useReindexKnowledge(workspaceId: number) {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: () =>
      request<KnowledgeIndexStatus>(`${settingsPath(workspaceId)}/index`, { method: 'POST' }),
    onSuccess: (data) => qc.setQueryData(indexKey(workspaceId), data),
  });
}
