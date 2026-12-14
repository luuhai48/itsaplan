import type { AgentConfig } from '@mastra/core/agent';
import { createTool } from '@mastra/core/tools';
import { agentRun, db } from '@repo/db';
import { eq, sql } from 'drizzle-orm';
import { z } from 'zod';
import type { AgentWork } from '#modules/agents/core/agent-build';
import type { AgentRunTrigger } from '#modules/agents/model';
import { getAgentById } from '#modules/agents/core/service';
import { readableProjectIds } from '#shared/access';
import { HttpError } from '#shared/lib';
import {
  agentKnowledgeBase,
  createPage,
  getPage,
  listPages,
  personReach,
  updatePage,
  type KnowledgeReach,
} from './service';
import { search } from './search';
import { sensitiveData } from './sensitive';
import type { SearchScope } from './vector/search';

const PROMPT_READ = `

## Knowledge base

The workspace keeps a knowledge base of pages about its customers, people, projects and \
processes. Before you answer about a customer, a person or a process, search it with \
kb_search, and say which page an answer comes from. Never repeat national ID numbers, bank \
account or card numbers, passwords, keys or tokens, health data, salaries, home addresses or \
dates of birth.`;

const PROMPT_EDIT = `
When you learn a lasting fact, such as a new contact or a renewal date, add it to its page with \
kb_update_page, or make a page with kb_create_page under the section it belongs to, and name \
where the fact comes from. Never write the data listed above.`;

// Errors go back to the model as the call's result, as the route tools' do.
async function answer<T>(call: () => Promise<T>): Promise<T | { error: string }> {
  try {
    return await call();
  } catch (error) {
    if (error instanceof HttpError) return { error: error.message };
    throw error;
  }
}

function refuseSensitive(...texts: (string | undefined)[]): void {
  for (const text of texts) {
    const found = text && sensitiveData(text);
    if (found) {
      throw new HttpError(
        400,
        `The page would hold ${found}. The knowledge base never stores it: leave it out.`,
      );
    }
  }
}

// Work with no person that the project itself starts. Any other work with no person, such as a
// run an external agent queues with its key, gets no tools: nobody's reach would bound it.
const PROJECT_WORK = new Set<AgentRunTrigger>(['schedule', 'status', 'event']);

// Who started the chain a run belongs to: the person or agent bot that queued its first run or
// made the change that started it; null for a timed schedule.
async function chainStarter(runId: number | undefined): Promise<string | null> {
  if (runId == null) return null;
  const [row] = await db
    .select({ startedBy: agentRun.startedByUserId })
    .from(agentRun)
    .where(
      eq(agentRun.id, sql`(SELECT coalesce(root_run_id, id) FROM ${agentRun} WHERE id = ${runId})`),
    );
  return row?.startedBy ?? null;
}

// The knowledge base tools of an agent whose Knowledge setting is on. A write is recorded as the
// agent's bot user. For a person's work, they act only while that person may take the same
// action in the knowledge base. Project work that a change started is bounded the same way by
// whoever made the change, so a status or event run cannot write what its starter may not.
export async function withKnowledge(config: AgentConfig, work: AgentWork): Promise<AgentConfig> {
  if (!work.userId && !(work.trigger && PROJECT_WORK.has(work.trigger))) return config;
  const kb = await agentKnowledgeBase(work.agentId, work.teamId);
  if (!kb) return config;
  const agent = await getAgentById(work.agentId, work.teamId);
  if (!agent) return config;
  const agentUserId = agent.userId;
  const { workspaceId } = kb;
  const boundBy = work.userId ?? (await chainStarter(work.runId));
  const who = work.userId ? 'The person you work for' : 'Whoever started this run';

  async function assertReach(wanted: KnowledgeReach = 'read'): Promise<void> {
    if (!boundBy) return;
    const reach = await personReach(workspaceId, boundBy);
    if (!reach || (wanted === 'edit' && reach !== 'edit')) {
      throw new HttpError(403, `${who} may not ${wanted} the knowledge base`);
    }
  }

  // The KB, and the run's project while whoever the run is bound by reads its issues.
  async function runScope(): Promise<SearchScope> {
    if (!boundBy) return { pages: true, projectIds: [work.projectId] };
    const readable = await readableProjectIds(boundBy, [['work_items', 'read']]);
    return { pages: true, projectIds: readable.includes(work.projectId) ? [work.projectId] : [] };
  }

  async function livePage(pageId: number) {
    const page = await getPage(workspaceId, pageId);
    if (page.archivedAt) throw new HttpError(404, 'Page not found');
    return page;
  }

  const tools: Record<string, ReturnType<typeof createTool>> = {
    kb_search: createTool({
      id: 'kb_search',
      description:
        'Search the knowledge base and the issues of this project by meaning and by keywords. ' +
        'Returns the best pages and issues with a snippet; read a page with kb_get_page, an ' +
        'issue by its key.',
      inputSchema: z.object({ query: z.string().min(1).max(500) }),
      execute: async ({ query }) =>
        answer(async () => {
          await assertReach();
          return { results: (await search(workspaceId, query, await runScope())).hits };
        }),
    }),
    kb_list_pages: createTool({
      id: 'kb_list_pages',
      description: 'List the knowledge base pages, without their text, as a tree by parentId.',
      inputSchema: z.object({}),
      execute: async () =>
        answer(async () => {
          await assertReach();
          const pages = await listPages(workspaceId);
          return {
            pages: pages.map(({ id, parentId, title, updatedAt }) => ({
              id,
              parentId,
              title,
              updatedAt,
            })),
          };
        }),
    }),
    kb_get_page: createTool({
      id: 'kb_get_page',
      description: 'Read one knowledge base page with its Markdown and version.',
      inputSchema: z.object({ pageId: z.number().int().positive() }),
      execute: async ({ pageId }) =>
        answer(async () => {
          await assertReach();
          const page = await livePage(pageId);
          return {
            id: page.id,
            parentId: page.parentId,
            title: page.title,
            version: page.version,
            updatedAt: page.updatedAt,
            content: page.content,
          };
        }),
    }),
  };

  if (kb.access === 'edit') {
    tools.kb_create_page = createTool({
      id: 'kb_create_page',
      description:
        'Create a knowledge base page in Markdown under a parent page (a section such as ' +
        'Customers or People, from kb_list_pages).',
      inputSchema: z.object({
        title: z.string().min(1).max(255),
        content: z.string().max(250_000),
        parentId: z.number().int().positive().nullable(),
      }),
      execute: async ({ title, content, parentId }) =>
        answer(async () => {
          await assertReach('edit');
          refuseSensitive(title, content);
          const page = await createPage(workspaceId, agentUserId, { title, content, parentId });
          return { id: page.id, version: page.version };
        }),
    });
    tools.kb_update_page = createTool({
      id: 'kb_update_page',
      description:
        "Replace a knowledge base page's title or Markdown. Send the version you read with " +
        'kb_get_page and the whole new text: a page changed since returns an error, so read it ' +
        'again.',
      inputSchema: z.object({
        pageId: z.number().int().positive(),
        version: z.number().int().positive(),
        title: z.string().min(1).max(255).optional(),
        content: z.string().max(250_000).optional(),
      }),
      execute: async ({ pageId, version, title, content }) =>
        answer(async () => {
          await assertReach('edit');
          refuseSensitive(title, content);
          const page = await updatePage(workspaceId, pageId, agentUserId, {
            version,
            title,
            content,
          });
          return { id: page.id, version: page.version };
        }),
    });
  }

  return {
    ...config,
    instructions:
      String(config.instructions ?? '') + PROMPT_READ + (kb.access === 'edit' ? PROMPT_EDIT : ''),
    tools: { ...config.tools, ...tools },
  };
}
