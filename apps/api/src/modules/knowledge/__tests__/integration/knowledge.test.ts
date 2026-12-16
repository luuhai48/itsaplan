import { afterEach, beforeEach, describe, expect, it } from 'bun:test';
import type { AgentConfig } from '@mastra/core/agent';
import { agentRun, db, knowledgePage, knowledgePageRevision } from '@repo/db';
import { eq } from 'drizzle-orm';
import { apiKeyApi, authedApi, createProject, ownWorkspaceId, type Api } from '#tests/helpers/app';
import { createAgent } from '#tests/helpers/agents';
import { signUpTestUser } from '#tests/helpers/auth';
import { resetDb } from '#tests/helpers/db';
import { setWorkspaceLocks } from '#shared/workspace-locks';
import type { AgentRunTrigger } from '#modules/agents/model';
import { withKnowledge } from '../../tools';

type Tool = { execute: (input: unknown, context: unknown) => Promise<unknown> };

async function setup() {
  const owner = await signUpTestUser({ name: 'Owner' });
  const asOwner = authedApi(owner.cookie);
  const workspaceId = await ownWorkspaceId(asOwner);
  await createProject(asOwner, { key: 'MKT', name: 'Marketing' });
  const mkt = (await asOwner.projects({ projectKey: 'MKT' }).get()).data!.project;
  const teamId = mkt.teamId;
  const join = async () => {
    const user = await signUpTestUser({ team: false });
    const invite = await asOwner
      .teams({ teamId })
      .invites.post({ email: user.email, role: 'member' });
    const client = authedApi(user.cookie);
    await client.invites({ token: invite.data!.token }).accept.post();
    return { userId: user.userId, client, kb: client.knowledge({ workspaceId }) };
  };
  const settings = asOwner.workspaces({ workspaceId }).knowledge;
  const kb = asOwner.knowledge({ workspaceId });
  return { owner, asOwner, workspaceId, teamId, mkt, join, settings, kb };
}

type Ctx = Awaited<ReturnType<typeof setup>>;

async function turnOn(ctx: Ctx) {
  expect((await ctx.settings.put({ enabled: true })).status).toBe(200);
}

async function internalAgent(asOwner: Api) {
  return (await createAgent(asOwner, 'MKT', { name: 'Bot', username: 'bot', kind: 'internal' }))
    .data!.agent;
}

async function setAccess(ctx: Ctx, agentId: number, access: 'off' | 'read' | 'edit') {
  return ctx.asOwner.teams({ teamId: ctx.teamId })['ai-agents']({ agentId }).knowledge.put({
    access,
  });
}

// Work with no person runs as a schedule unless the test names another trigger.
async function kbTools(
  agent: { id: number; teamId: number },
  projectId: number,
  userId: string | null,
  trigger: AgentRunTrigger = 'schedule',
  runId?: number,
) {
  const config = await withKnowledge(
    { id: 'a', name: 'a', instructions: 'Hi', model: 'x' } as AgentConfig,
    {
      agentId: agent.id,
      teamId: agent.teamId,
      projectId,
      userId,
      trigger,
      runId,
      prompt: '',
      routeTools: () => ({}),
    },
  );
  return {
    instructions: String(config.instructions),
    tools: (config.tools ?? {}) as unknown as Record<string, Tool>,
  };
}

describe('knowledge base', () => {
  beforeEach(async () => {
    await resetDb();
    process.env.EDITION = 'pro';
  });

  afterEach(() => {
    delete process.env.EDITION;
    setWorkspaceLocks();
  });

  it('writes the four sections on the first turn-on and keeps the pages while off', async () => {
    const ctx = await setup();
    expect((await ctx.kb.pages.get()).status).toBe(404);
    await turnOn(ctx);
    const pages = (await ctx.kb.pages.get()).data!;
    expect(pages.map((page) => page.title)).toEqual([
      'Customers',
      'People',
      'Projects',
      'Processes',
    ]);

    expect((await ctx.settings.put({ enabled: false })).data).toMatchObject({ enabled: false });
    expect((await ctx.kb.pages.get()).status).toBe(404);
    await turnOn(ctx);
    expect((await ctx.kb.pages.get()).data).toHaveLength(4);
  });

  it('lets a person of a team read, and only an editor on the list edit', async () => {
    const ctx = await setup();
    await turnOn(ctx);
    const member = await ctx.join();
    expect((await member.kb.pages.get()).status).toBe(200);
    expect((await member.client.knowledge.get()).data).toEqual([
      { workspaceId: ctx.workspaceId, name: expect.any(String), canEdit: false, canDelete: false },
    ]);
    expect((await ctx.asOwner.knowledge.get()).data).toMatchObject([
      { canEdit: true, canDelete: true },
    ]);
    expect((await member.kb.pages.post({ title: 'Try' })).status).toBe(403);

    const set = await ctx.settings.editors.put({ userIds: [member.userId, ctx.owner.userId] });
    expect(set.data!.editors.map((editor) => editor.userId)).toEqual([member.userId]);
    expect((await member.kb.pages.post({ title: 'Try' })).status).toBe(201);

    await ctx.settings.editors.put({ userIds: [] });
    expect((await member.kb.pages.post({ title: 'Again' })).status).toBe(403);
  });

  it('takes access away at once when the person leaves the team', async () => {
    const ctx = await setup();
    await turnOn(ctx);
    const member = await ctx.join();
    await ctx.asOwner.teams({ teamId: ctx.teamId }).members({ userId: member.userId }).delete();
    expect((await member.kb.pages.get()).status).toBe(404);
    expect((await member.client.knowledge.get()).data).toEqual([]);
  });

  it('refuses an outsider, an editor from outside, and an admin turning it off', async () => {
    const ctx = await setup();
    await turnOn(ctx);
    const outsider = await signUpTestUser({ name: 'Outsider' });
    const asOutsider = authedApi(outsider.cookie).knowledge({ workspaceId: ctx.workspaceId });
    expect((await asOutsider.pages.get()).status).toBe(404);
    expect((await ctx.settings.editors.put({ userIds: [outsider.userId] })).status).toBe(400);

    const admin = await ctx.join();
    await ctx.asOwner.workspaces({ workspaceId: ctx.workspaceId }).managers.post({
      userId: admin.userId,
    });
    const asAdmin = admin.client.workspaces({ workspaceId: ctx.workspaceId }).knowledge;
    expect((await asAdmin.get()).status).toBe(200);
    expect((await asAdmin.put({ enabled: false })).status).toBe(403);
    expect((await admin.kb.pages.post({ title: 'By admin' })).status).toBe(201);
  });

  it('answers 404 without the edition', async () => {
    const ctx = await setup();
    await turnOn(ctx);
    delete process.env.EDITION;
    expect((await ctx.settings.get()).status).toBe(404);
    expect((await ctx.kb.pages.get()).status).toBe(404);
  });

  it('refuses a stale version, a move under a subpage, and a delete of a live page', async () => {
    const ctx = await setup();
    await turnOn(ctx);
    const parent = (await ctx.kb.pages.post({ title: 'Acme' })).data!;
    const child = (await ctx.kb.pages.post({ title: 'Contacts', parentId: parent.id })).data!;

    const page = ctx.kb.pages({ pageId: parent.id });
    const saved = await page.patch({ version: parent.version, content: 'Renews in May.' });
    expect(saved.data).toMatchObject({ content: 'Renews in May.', version: parent.version + 1 });
    expect((await page.patch({ version: parent.version, title: 'Old' })).status).toBe(409);
    const cycle = await page.patch({ version: saved.data!.version, parentId: child.id });
    expect(cycle.status).toBe(400);
    expect((await page.delete()).status).toBe(409);
  });

  it('archives and restores a page with its subpages, then deletes it', async () => {
    const ctx = await setup();
    await turnOn(ctx);
    const parent = (await ctx.kb.pages.post({ title: 'Acme' })).data!;
    const child = (await ctx.kb.pages.post({ title: 'Contacts', parentId: parent.id })).data!;
    const page = ctx.kb.pages({ pageId: parent.id });

    await page.archived.put({ archived: true });
    const archived = (await ctx.kb.pages.get({ query: { archived: true } })).data!;
    expect(archived.map((row) => row.id).sort()).toEqual([parent.id, child.id].sort());
    await page.archived.put({ archived: false });
    expect((await ctx.kb.pages({ pageId: child.id }).get()).data!.archivedAt).toBeNull();

    await page.archived.put({ archived: true });
    expect((await page.delete()).status).toBe(204);
    expect(await db.$count(knowledgePage, eq(knowledgePage.id, child.id))).toBe(0);
  });

  it('restores a subpage archived with its parent together with its own subpages', async () => {
    const ctx = await setup();
    await turnOn(ctx);
    const top = (await ctx.kb.pages.post({ title: 'Acme' })).data!;
    const middle = (await ctx.kb.pages.post({ title: 'Contacts', parentId: top.id })).data!;
    const leaf = (await ctx.kb.pages.post({ title: 'Lan', parentId: middle.id })).data!;
    await ctx.kb.pages({ pageId: top.id }).archived.put({ archived: true });

    await ctx.kb.pages({ pageId: middle.id }).archived.put({ archived: false });
    const live = (await ctx.kb.pages.get()).data!.map((row) => row.id);
    expect(live).toContain(middle.id);
    expect(live).toContain(leaf.id);
    expect(live).not.toContain(top.id);
  });

  it('keeps revisions, merges quick edits by one person, and restores one', async () => {
    const ctx = await setup();
    await turnOn(ctx);
    const created = (await ctx.kb.pages.post({ title: 'Acme', content: 'v1' })).data!;
    const page = ctx.kb.pages({ pageId: created.id });
    const second = (await page.patch({ version: created.version, content: 'v2' })).data!;
    await page.patch({ version: second.version, content: 'v3' });
    expect((await page.revisions.get()).data!.map((revision) => revision.version)).toEqual([3]);

    // An edit more than 10 minutes after the last revision makes a revision of its own.
    await db
      .update(knowledgePageRevision)
      .set({ createdAt: new Date(Date.now() - 11 * 60_000) })
      .where(eq(knowledgePageRevision.pageId, created.id));
    await page.patch({ version: 3, content: 'v4' });
    const all = (await page.revisions.get()).data!;
    expect(all.map((revision) => revision.version)).toEqual([4, 3]);

    const restored = await page.revisions({ revisionId: all[1]!.id }).restore.post();
    expect(restored.data).toMatchObject({ content: 'v3', version: 5 });
    expect((await page.revisions.get()).data!.map((revision) => revision.version)).toEqual([
      5, 4, 3,
    ]);
  });

  it('never merges an edit into a restore', async () => {
    const ctx = await setup();
    await turnOn(ctx);
    const created = (await ctx.kb.pages.post({ title: 'Acme', content: 'v1' })).data!;
    const page = ctx.kb.pages({ pageId: created.id });
    await db
      .update(knowledgePageRevision)
      .set({ createdAt: new Date(Date.now() - 11 * 60_000) })
      .where(eq(knowledgePageRevision.pageId, created.id));
    await page.patch({ version: created.version, content: 'v2' });
    const v1 = (await page.revisions.get()).data!.find((revision) => revision.version === 1)!;

    const restored = (await page.revisions({ revisionId: v1.id }).restore.post()).data!;
    await page.patch({ version: restored.version, content: 'v1 and more' });
    const revisions = (await page.revisions.get()).data!;
    expect(revisions.map((revision) => revision.version)).toEqual([4, 3, 2, 1]);
  });

  it('writes no revision for an archive, and restores a page at the top while its parent is archived', async () => {
    const ctx = await setup();
    await turnOn(ctx);
    const parent = (await ctx.kb.pages.post({ title: 'Acme' })).data!;
    const child = (await ctx.kb.pages.post({ title: 'Contacts', parentId: parent.id })).data!;
    await ctx.kb.pages({ pageId: parent.id }).archived.put({ archived: true });
    const back = await ctx.kb.pages({ pageId: child.id }).archived.put({ archived: false });
    expect(back.data).toMatchObject({ parentId: null, archivedAt: null });
    expect((await ctx.kb.pages({ pageId: child.id }).revisions.get()).data).toHaveLength(1);
  });

  it('answers 403 in a locked workspace and leaves it out of the list', async () => {
    const ctx = await setup();
    await turnOn(ctx);
    setWorkspaceLocks({ locked: () => new Set([ctx.workspaceId]), message: 'Locked' });
    expect((await ctx.kb.pages.get()).status).toBe(403);
    expect((await ctx.asOwner.knowledge.get()).data).toEqual([]);
    const outsider = await signUpTestUser({ name: 'Outsider' });
    const asOutsider = authedApi(outsider.cookie).knowledge({ workspaceId: ctx.workspaceId });
    expect((await asOutsider.pages.get()).status).toBe(404);
  });

  it('writes no sections when the first call turns it off', async () => {
    const ctx = await setup();
    await ctx.settings.put({ enabled: false });
    await turnOn(ctx);
    expect((await ctx.kb.pages.get()).data).toHaveLength(4);
  });

  it('finds a page by the words of a question without a search index', async () => {
    const ctx = await setup();
    await turnOn(ctx);
    const acme = (await ctx.kb.pages.post({ title: 'Acme', content: 'Renews in May.' })).data!;
    const found = await ctx.kb.search.get({ query: { q: 'What about Acme?' } });
    expect(found.data).toEqual({
      hits: [
        {
          kind: 'page',
          id: acme.id,
          title: 'Acme',
          snippet: 'Renews in May.',
          issueKey: null,
          url: `${process.env.APP_URL}/workspaces/${ctx.workspaceId}/knowledge/pages/${acme.id}`,
        },
      ],
      confident: false,
    });
  });

  it('gives an agent no tools while its Knowledge or the knowledge base is off', async () => {
    const ctx = await setup();
    await turnOn(ctx);
    const agent = await internalAgent(ctx.asOwner);
    const off = await kbTools(agent, ctx.mkt.id, null);
    expect(Object.keys(off.tools)).toEqual([]);
    expect(off.instructions).toBe('Hi');

    await setAccess(ctx, agent.id, 'edit');
    await ctx.settings.put({ enabled: false });
    expect(Object.keys((await kbTools(agent, ctx.mkt.id, null)).tools)).toEqual([]);
  });

  it('lets an agent with read search and read, and not write', async () => {
    const ctx = await setup();
    await turnOn(ctx);
    const page = (await ctx.kb.pages.post({ title: 'Acme', content: 'Acme renews in May.' })).data!;
    const agent = await internalAgent(ctx.asOwner);
    expect((await setAccess(ctx, agent.id, 'read')).status).toBe(200);

    const { tools, instructions } = await kbTools(agent, ctx.mkt.id, ctx.owner.userId);
    expect(Object.keys(tools).sort()).toEqual(['kb_get_page', 'kb_list_pages', 'kb_search']);
    expect(instructions).toContain('kb_search');
    expect(instructions).not.toContain('kb_update_page');
    expect(await tools.kb_search!.execute({ query: 'What about Acme?' }, {})).toEqual({
      results: [
        {
          kind: 'page',
          id: page.id,
          title: 'Acme',
          snippet: 'Acme renews in May.',
          issueKey: null,
          url: `${process.env.APP_URL}/workspaces/${ctx.workspaceId}/knowledge/pages/${page.id}`,
        },
      ],
    });
    expect(await tools.kb_get_page!.execute({ pageId: page.id }, {})).toMatchObject({
      content: 'Acme renews in May.',
    });
  });

  it('lets an agent with edit write as its bot user, and refuses sensitive data', async () => {
    const ctx = await setup();
    await turnOn(ctx);
    const agent = await internalAgent(ctx.asOwner);
    await setAccess(ctx, agent.id, 'edit');
    const { tools } = await kbTools(agent, ctx.mkt.id, null);

    const created = (await tools.kb_create_page!.execute(
      { title: 'Acme', content: 'Contact: Lan, sales.', parentId: null },
      {},
    )) as { id: number; version: number };
    const updated = await tools.kb_update_page!.execute(
      { pageId: created.id, version: created.version, content: 'Contact: Lan, head of sales.' },
      {},
    );
    expect(updated).toMatchObject({ id: created.id, version: created.version + 1 });
    const stored = (await ctx.kb.pages({ pageId: created.id }).get()).data!;
    expect(stored.updatedByUserId).toBe(agent.userId);
    expect(
      await tools.kb_update_page!.execute(
        { pageId: created.id, version: created.version + 1, content: 'Lan CCCD: 001203004567' },
        {},
      ),
    ).toMatchObject({ error: expect.stringContaining('national ID') });
  });

  it('refuses the tools for a person who may not read, and a write for a reader', async () => {
    const ctx = await setup();
    await turnOn(ctx);
    const agent = await internalAgent(ctx.asOwner);
    await setAccess(ctx, agent.id, 'edit');
    const outsider = await signUpTestUser({ name: 'Outsider' });
    const asOutsider = (await kbTools(agent, ctx.mkt.id, outsider.userId)).tools;
    expect(await asOutsider.kb_search!.execute({ query: 'acme' }, {})).toMatchObject({
      error: 'The person you work for may not read the knowledge base',
    });

    const reader = await ctx.join();
    const asReader = (await kbTools(agent, ctx.mkt.id, reader.userId)).tools;
    expect(await asReader.kb_list_pages!.execute({}, {})).toMatchObject({
      pages: expect.any(Array),
    });
    expect(
      await asReader.kb_create_page!.execute({ title: 'X', content: 'y', parentId: null }, {}),
    ).toMatchObject({ error: 'The person you work for may not edit the knowledge base' });
  });

  it('gives no tools to work with no person that the project did not start', async () => {
    const ctx = await setup();
    await turnOn(ctx);
    const agent = await internalAgent(ctx.asOwner);
    await setAccess(ctx, agent.id, 'edit');
    for (const trigger of ['api', 'delegation', 'field', 'manual'] as const) {
      expect(Object.keys((await kbTools(agent, ctx.mkt.id, null, trigger)).tools)).toEqual([]);
    }
    expect(Object.keys((await kbTools(agent, ctx.mkt.id, null, 'event')).tools)).toContain(
      'kb_update_page',
    );
  });

  it('bounds a status or event run by the KB reach of whoever started its chain', async () => {
    const ctx = await setup();
    await turnOn(ctx);
    const agent = await internalAgent(ctx.asOwner);
    await setAccess(ctx, agent.id, 'edit');
    const reader = await ctx.join();
    // A status run has no route that queues it without a schedule and an issue move, so the rows
    // are written here: a run the reader started, and one an agent queued during it.
    const queue = (values: {
      startedByUserId: string | null;
      parentRunId?: number;
      rootRunId?: number;
    }) =>
      db
        .insert(agentRun)
        .values({
          agentId: agent.id,
          projectId: ctx.mkt.id,
          trigger: 'status',
          prompt: 'p',
          threadId: 't',
          ...values,
        })
        .returning({ id: agentRun.id })
        .then(([row]) => row!.id);
    const first = await queue({ startedByUserId: reader.userId });
    const chained = await queue({
      startedByUserId: agent.userId,
      parentRunId: first,
      rootRunId: first,
    });
    const timed = await queue({ startedByUserId: null });

    for (const runId of [first, chained]) {
      const { tools } = await kbTools(agent, ctx.mkt.id, null, 'status', runId);
      expect(await tools.kb_list_pages!.execute({}, {})).toMatchObject({
        pages: expect.any(Array),
      });
      expect(
        await tools.kb_create_page!.execute({ title: 'X', content: 'y', parentId: null }, {}),
      ).toMatchObject({ error: 'Whoever started this run may not edit the knowledge base' });
    }
    const { tools } = await kbTools(agent, ctx.mkt.id, null, 'status', timed);
    expect(
      await tools.kb_create_page!.execute({ title: 'X', content: 'y', parentId: null }, {}),
    ).toMatchObject({ id: expect.any(Number) });
  });

  it('never takes an agent bot user as a person', async () => {
    const ctx = await setup();
    await turnOn(ctx);
    const agent = await internalAgent(ctx.asOwner);
    expect((await ctx.settings.editors.put({ userIds: [agent.userId] })).status).toBe(400);

    const external = await createAgent(ctx.asOwner, 'MKT', {
      name: 'Runner',
      username: 'runner',
      kind: 'external',
    });
    const asAgent = apiKeyApi(external.data!.apiKey!).knowledge({ workspaceId: ctx.workspaceId });
    expect((await asAgent.pages.get()).status).toBe(404);
  });

  it('lets only the workspace owner or an admin set an agent Knowledge', async () => {
    const ctx = await setup();
    await turnOn(ctx);
    const agent = await internalAgent(ctx.asOwner);
    const manager = await ctx.join();
    await ctx.asOwner.teams({ teamId: ctx.teamId }).members({ userId: manager.userId }).patch({
      role: 'manager',
    });
    const asManager = manager.client.teams({ teamId: ctx.teamId })['ai-agents']({
      agentId: agent.id,
    }).knowledge;
    expect((await asManager.put({ access: 'read' })).status).toBe(403);
    expect((await asManager.get()).data).toEqual({ access: 'off' });
  });

  it('lets a workspace admin who runs the team set an agent Knowledge', async () => {
    const ctx = await setup();
    const agent = await internalAgent(ctx.asOwner);
    const admin = await ctx.join();
    await ctx.asOwner.workspaces({ workspaceId: ctx.workspaceId }).managers.post({
      userId: admin.userId,
    });
    await ctx.asOwner.teams({ teamId: ctx.teamId }).members({ userId: admin.userId }).patch({
      role: 'owner',
    });
    const setting = admin.client.teams({ teamId: ctx.teamId })['ai-agents']({
      agentId: agent.id,
    }).knowledge;
    expect((await setting.put({ access: 'edit' })).status).toBe(200);
  });
});
