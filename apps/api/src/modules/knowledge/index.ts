import { Elysia, t } from 'elysia';
import { authContext } from '#shared/auth-context';
import { requireUser, type AuthUser } from '#shared/access';
import { editionOn } from '#shared/edition';
import { guards } from '#shared/guards';
import { noContent } from '#shared/http';
import { HttpError } from '#shared/lib';
import { accessErrors, commonErrors, errors } from '#shared/responses';
import { assertWorkspaceOpen } from '#shared/workspace-locks';
import { agentParams } from '#modules/agents/model';
import { agentScopeOf, assertFullAgentAccess, getAgentById } from '#modules/agents/core/service';
import { workspaceParams } from '#modules/workspaces/model';
import { getWorkspaceRole } from '#modules/workspaces/service';
import { teamWorkspaceId, db } from '@repo/db';
import {
  AgentKnowledgeBody,
  AgentKnowledgeResponse,
  ArchivePageBody,
  CreatePageBody,
  IndexStatusResponse,
  PaletteSearchResponse,
  KnowledgeEditorsBody,
  KnowledgeEnabledBody,
  KnowledgeSettingsResponse,
  PageListQuery,
  PageResponse,
  PageSearchQuery,
  PageSearchResponse,
  PageSummary,
  ReadableKnowledgeResponse,
  RevisionResponse,
  RevisionSummary,
  UpdatePageBody,
  pageParams,
  revisionParams,
} from './model';
import { personScope, search, searchForPalette } from './search';
import { indexStatus, reindexWorkspace } from './vector/status';
import {
  createPage,
  deletePage,
  getAgentKnowledge,
  getKnowledgeSettings,
  getPage,
  getRevision,
  listPages,
  listReadableKnowledge,
  listRevisions,
  requireReach,
  restoreRevision,
  setAgentKnowledge,
  setKnowledgeEditors,
  setKnowledgeEnabled,
  setPageArchived,
  updatePage,
} from './service';

function assertEdition(): void {
  if (!editionOn()) throw new HttpError(404, 'Not found');
}

// The caller's id once they may take the action in the workspace's open knowledge base.
async function reach(
  workspaceId: number,
  user: AuthUser | null | undefined,
  wanted: 'read' | 'edit' = 'read',
): Promise<string> {
  assertEdition();
  const userId = requireUser(user).id;
  await requireReach(workspaceId, userId, wanted);
  await assertWorkspaceOpen(workspaceId);
  return userId;
}

// Settings are under the workspace, for its owner and admins. Pages are under /knowledge: everyone
// in the workspace reads them, and only its managers reach /workspaces.
export const knowledgeRoutes = new Elysia({
  name: 'knowledge',
  detail: { tags: ['Knowledge'] },
})
  .use(authContext)
  .use(guards)

  .get(
    '/workspaces/:workspaceId/knowledge',
    ({ standing }) => {
      assertEdition();
      return getKnowledgeSettings(standing.workspaceId);
    },
    {
      workspaceManager: true,
      params: workspaceParams,
      response: { 200: KnowledgeSettingsResponse, ...accessErrors },
      detail: { summary: 'Get the knowledge base settings' },
    },
  )

  .put(
    '/workspaces/:workspaceId/knowledge',
    async ({ standing, body }) => {
      assertEdition();
      await setKnowledgeEnabled(standing.workspaceId, body.enabled, standing.userId);
      return getKnowledgeSettings(standing.workspaceId);
    },
    {
      workspaceOwner: true,
      params: workspaceParams,
      body: KnowledgeEnabledBody,
      response: { 200: KnowledgeSettingsResponse, ...commonErrors },
      detail: {
        summary: 'Turn the knowledge base on or off',
        description: 'Turned off, its pages stay. The first turn-on writes four section pages.',
      },
    },
  )

  .put(
    '/workspaces/:workspaceId/knowledge/editors',
    async ({ standing, body }) => {
      assertEdition();
      await setKnowledgeEditors(standing.workspaceId, body.userIds);
      return getKnowledgeSettings(standing.workspaceId);
    },
    {
      workspaceOwner: true,
      params: workspaceParams,
      body: KnowledgeEditorsBody,
      response: { 200: KnowledgeSettingsResponse, ...commonErrors },
      detail: {
        summary: 'Set who edits the knowledge base',
        description:
          'Replaces the list of people besides the owner and admins who edit the pages. Each ' +
          'must be in a team of the workspace.',
      },
    },
  )

  .get(
    '/workspaces/:workspaceId/knowledge/index',
    ({ standing }) => {
      assertEdition();
      return indexStatus(standing.workspaceId);
    },
    {
      workspaceManager: true,
      params: workspaceParams,
      response: { 200: IndexStatusResponse, ...accessErrors },
      detail: {
        summary: 'Get the search index status',
        description: 'Chunks, waiting and failed jobs of the workspace, and whether search is on.',
      },
    },
  )

  .post(
    '/workspaces/:workspaceId/knowledge/index',
    async ({ standing }) => {
      assertEdition();
      await reindexWorkspace(standing.workspaceId);
      return indexStatus(standing.workspaceId);
    },
    {
      workspaceManager: true,
      params: workspaceParams,
      response: { 200: IndexStatusResponse, ...accessErrors },
      detail: { summary: 'Index every page and issue of the workspace again' },
    },
  )

  .get(
    '/knowledge',
    ({ user }) => (editionOn() ? listReadableKnowledge(requireUser(user).id) : []),
    {
      response: { 200: ReadableKnowledgeResponse, ...errors(401) },
      detail: {
        summary: 'List the knowledge bases you read',
        description: 'The workspaces whose knowledge base is on and which you read.',
      },
    },
  )

  .get(
    '/knowledge/:workspaceId/pages',
    async ({ params, user, query }) => {
      await reach(params.workspaceId, user);
      return listPages(params.workspaceId, query.archived);
    },
    {
      params: workspaceParams,
      query: PageListQuery,
      response: { 200: t.Array(PageSummary), ...accessErrors },
      detail: { summary: 'List knowledge base pages', description: 'Without their text.' },
    },
  )

  .get(
    '/knowledge/:workspaceId/search',
    async ({ params, user, query }) => {
      const userId = await reach(params.workspaceId, user);
      return search(params.workspaceId, query.q, await personScope(params.workspaceId, userId));
    },
    {
      params: workspaceParams,
      query: PageSearchQuery,
      response: { 200: PageSearchResponse, ...commonErrors },
      detail: {
        summary: 'Search knowledge base pages and issues',
        description: 'By meaning and by keywords. Issues come from the projects the caller reads.',
      },
    },
  )

  .get(
    '/knowledge/:workspaceId/palette-search',
    async ({ params, user, query }) => {
      const userId = await reach(params.workspaceId, user);
      return searchForPalette(params.workspaceId, query.q, userId);
    },
    {
      params: workspaceParams,
      query: PageSearchQuery,
      response: { 200: PaletteSearchResponse, ...commonErrors },
      detail: {
        summary: 'Search issues and documents by meaning',
        description:
          'The issues and documents of the workspace the caller may open, found through the ' +
          'knowledge base index. No pages.',
      },
    },
  )

  .post(
    '/knowledge/:workspaceId/pages',
    async ({ params, user, body, set }) => {
      const userId = await reach(params.workspaceId, user, 'edit');
      set.status = 201;
      return createPage(params.workspaceId, userId, body);
    },
    {
      params: workspaceParams,
      body: CreatePageBody,
      response: { 201: PageResponse, ...commonErrors },
      detail: { summary: 'Create a knowledge base page' },
    },
  )

  .get(
    '/knowledge/:workspaceId/pages/:pageId',
    async ({ params, user }) => {
      await reach(params.workspaceId, user);
      return getPage(params.workspaceId, params.pageId);
    },
    {
      params: pageParams,
      response: { 200: PageResponse, ...accessErrors },
      detail: { summary: 'Get a knowledge base page' },
    },
  )

  .patch(
    '/knowledge/:workspaceId/pages/:pageId',
    async ({ params, user, body }) => {
      const userId = await reach(params.workspaceId, user, 'edit');
      return updatePage(params.workspaceId, params.pageId, userId, body);
    },
    {
      params: pageParams,
      body: UpdatePageBody,
      response: { 200: PageResponse, ...commonErrors, ...errors(409) },
      detail: {
        summary: 'Update a knowledge base page',
        description: 'Refused with 409 when the page changed since `version`.',
      },
    },
  )

  .put(
    '/knowledge/:workspaceId/pages/:pageId/archived',
    async ({ params, user, body }) => {
      const userId = await reach(params.workspaceId, user, 'edit');
      return setPageArchived(params.workspaceId, params.pageId, userId, body.archived);
    },
    {
      params: pageParams,
      body: ArchivePageBody,
      response: { 200: PageResponse, ...commonErrors },
      detail: {
        summary: 'Archive or restore a knowledge base page',
        description: 'Its subpages are archived and restored with it.',
      },
    },
  )

  .delete(
    '/knowledge/:workspaceId/pages/:pageId',
    async ({ params, user }) => {
      const userId = await reach(params.workspaceId, user, 'edit');
      if (!(await getWorkspaceRole(params.workspaceId, userId))) {
        throw new HttpError(403, 'Only the workspace owner or an admin deletes a page');
      }
      await deletePage(params.workspaceId, params.pageId);
      return noContent();
    },
    {
      params: pageParams,
      response: { 204: t.Void(), ...commonErrors, ...errors(409) },
      detail: {
        summary: 'Delete an archived knowledge base page',
        description: 'Deletes it with its subpages.',
      },
    },
  )

  .get(
    '/knowledge/:workspaceId/pages/:pageId/revisions',
    async ({ params, user }) => {
      await reach(params.workspaceId, user);
      return listRevisions(params.workspaceId, params.pageId);
    },
    {
      params: pageParams,
      response: { 200: t.Array(RevisionSummary), ...accessErrors },
      detail: { summary: 'List the revisions of a knowledge base page' },
    },
  )

  .get(
    '/knowledge/:workspaceId/pages/:pageId/revisions/:revisionId',
    async ({ params, user }) => {
      await reach(params.workspaceId, user);
      return getRevision(params.workspaceId, params.pageId, params.revisionId);
    },
    {
      params: revisionParams,
      response: { 200: RevisionResponse, ...accessErrors },
      detail: { summary: 'Get a revision of a knowledge base page' },
    },
  )

  .post(
    '/knowledge/:workspaceId/pages/:pageId/revisions/:revisionId/restore',
    async ({ params, user }) => {
      const userId = await reach(params.workspaceId, user, 'edit');
      return restoreRevision(params.workspaceId, params.pageId, params.revisionId, userId);
    },
    {
      params: revisionParams,
      response: { 200: PageResponse, ...commonErrors, ...errors(409) },
      detail: { summary: 'Restore a revision of a knowledge base page' },
    },
  )

  .get(
    '/teams/:teamId/ai-agents/:agentId/knowledge',
    async ({ params, membership }) => {
      assertEdition();
      if (!(await getAgentById(params.agentId, membership.teamId, agentScopeOf(membership)))) {
        throw new HttpError(404, 'Agent not found');
      }
      return { access: await getAgentKnowledge(params.agentId) };
    },
    {
      teamPermission: ['ai_agents', 'read'],
      params: agentParams,
      response: { 200: AgentKnowledgeResponse, ...accessErrors },
      detail: { summary: "Get an AI agent's access to the knowledge base" },
    },
  )

  // Set by someone who may manage the agent and is the owner or an admin of the workspace.
  .put(
    '/teams/:teamId/ai-agents/:agentId/knowledge',
    async ({ params, membership, body }) => {
      assertEdition();
      const agent = await getAgentById(params.agentId, membership.teamId, agentScopeOf(membership));
      if (!agent) throw new HttpError(404, 'Agent not found');
      if (agent.kind !== 'internal') {
        throw new HttpError(400, 'Only an internal agent reaches the knowledge base');
      }
      await assertFullAgentAccess(membership, params.agentId);
      const workspaceId = await teamWorkspaceId(membership.teamId, db);
      if (!(await getWorkspaceRole(workspaceId, membership.userId))) {
        throw new HttpError(403, 'Only the workspace owner or an admin can do this');
      }
      await setAgentKnowledge(params.agentId, body.access);
      return { access: body.access };
    },
    {
      teamPermission: ['ai_agents', 'edit'],
      params: agentParams,
      body: AgentKnowledgeBody,
      response: { 200: AgentKnowledgeResponse, ...commonErrors },
      detail: {
        summary: "Set an AI agent's access to the knowledge base",
        description: "off, read, or edit. It applies to the agent's next run or chat answer.",
      },
    },
  );
