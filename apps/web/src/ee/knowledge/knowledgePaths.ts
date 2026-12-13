const root = (workspaceId: number) => `/workspaces/${workspaceId}/knowledge`;

export const knowledgeSettingsPath = root;
export const knowledgeArchivePath = (workspaceId: number) => `${root(workspaceId)}/archived`;
export const knowledgePath = (workspaceId: number, pageId?: number) =>
  `${root(workspaceId)}/pages${pageId === undefined ? '' : `/${pageId}`}`;
