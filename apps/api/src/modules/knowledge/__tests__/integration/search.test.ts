import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it } from 'bun:test';
import type { AgentConfig } from '@mastra/core/agent';
import { SQL } from 'bun';
import { authedApi, createProject, ownWorkspaceId } from '#tests/helpers/app';
import { createAgent } from '#tests/helpers/agents';
import { signUpTestUser } from '#tests/helpers/auth';
import { resetDb } from '#tests/helpers/db';
import { withKnowledge } from '../../tools';
import { indexDueJobs } from '../../vector/indexer';
import { ensureVectorSchema } from '../../vector/schema';

const url = process.env.VECTOR_DATABASE_URL;
if (url && !new URL(url).pathname.includes('test')) {
  throw new Error('VECTOR_DATABASE_URL must name a database whose name contains "test".');
}
const vectors = url ? new SQL(url) : null;

// A stand-in embedding server that puts each text on the axis of the topics it names, so texts
// on the same topic are near even when they share no word.
const TOPICS = [
  ['renewal', 'contract', 'gia hạn', 'hợp đồng'],
  ['login', 'password', 'đăng nhập', 'mật khẩu'],
];
const stub = { failing: false };
const server = Bun.serve({
  port: 0,
  async fetch(request) {
    if (stub.failing) return new Response('down', { status: 500 });
    const { input } = (await request.json()) as { input: string[] };
    return Response.json({
      data: input.map((text, index) => {
        const embedding = Array(1024).fill(0.001);
        TOPICS.forEach((words, axis) => {
          if (words.some((word) => text.toLowerCase().includes(word))) embedding[axis] = 1;
        });
        return { index, embedding };
      }),
    });
  },
});

describe.skipIf(!vectors)('knowledge search', () => {
  const v = vectors!;

  beforeAll(async () => {
    await v`drop table if exists knowledge_chunk`;
    await v`drop table if exists schema_version`;
    await ensureVectorSchema(v);
  });

  beforeEach(async () => {
    await resetDb();
    await v`truncate knowledge_chunk`;
    process.env.EDITION = 'pro';
    process.env.EMBEDDING_URL = `http://localhost:${server.port}/v1`;
    stub.failing = false;
  });

  afterEach(() => {
    delete process.env.EDITION;
    delete process.env.EMBEDDING_URL;
  });

  afterAll(async () => {
    server.stop(true);
    await v.close();
  });

  async function setup() {
    const owner = await signUpTestUser({ name: 'Owner' });
    const api = authedApi(owner.cookie);
    const workspaceId = await ownWorkspaceId(api);
    await api.workspaces({ workspaceId }).knowledge.put({ enabled: true });
    const issueIn = async (key: string, title: string, description: string) => {
      const { columns } = (await api.projects({ projectKey: key }).get()).data!;
      return (
        await api
          .projects({ projectKey: key })
          .issues.post({ columnId: columns[0]!.id, title, description })
      ).data!;
    };
    await createProject(api, { key: 'MKT', name: 'Marketing' });
    await createProject(api, { key: 'OPS', name: 'Operations' });
    const mkt = (await api.projects({ projectKey: 'MKT' }).get()).data!.project;
    const kb = api.knowledge({ workspaceId });
    const join = async () => {
      const user = await signUpTestUser({ team: false });
      const invite = await api
        .teams({ teamId: mkt.teamId })
        .invites.post({ email: user.email, role: 'member' });
      const client = authedApi(user.cookie);
      await client.invites({ token: invite.data!.token }).accept.post();
      return { userId: user.userId, client };
    };
    return { owner, api, workspaceId, kb, mkt, issueIn, join };
  }

  async function drain(): Promise<void> {
    while ((await indexDueJobs(v)) > 0);
  }

  it('finds a page and an issue by meaning', async () => {
    const ctx = await setup();
    const page = (
      await ctx.kb.pages.post({ title: 'Acme', content: 'The contract runs to May 2027.' })
    ).data!;
    const issue = await ctx.issueIn('MKT', 'Users cannot sign in', 'Wrong password error.');
    await drain();

    // The seeded Customers section also speaks of renewals; both rank above the other sections.
    const renewal = (await ctx.kb.search.get({ query: { q: 'When is the renewal?' } })).data!;
    const acme = renewal.findIndex((hit) => hit.id === page.id);
    expect(acme).toBeLessThan(2);
    expect(renewal[acme]).toMatchObject({ kind: 'page', title: 'Acme', issueKey: null });
    expect(renewal[acme]!.snippet).toBe('The contract runs to May 2027.');

    const login = (await ctx.kb.search.get({ query: { q: 'Lỗi đăng nhập' } })).data!;
    expect(login[0]).toMatchObject({
      kind: 'issue',
      id: issue.id,
      issueKey: `MKT-${issue.sequenceNumber}`,
    });
  });

  it('puts the issue a query names by key first, within the projects the person reads', async () => {
    const ctx = await setup();
    // More issues than results, so the named one is not found by chance.
    const issues = [];
    for (let n = 0; n < 12; n++) issues.push(await ctx.issueIn('MKT', `Task ${n}`, ''));
    const ops = await ctx.issueIn('OPS', 'Ops task', '');
    await drain();
    const named = issues[0]!;

    const byKey = (await ctx.kb.search.get({ query: { q: ` mkt-${named.sequenceNumber} ` } }))
      .data!;
    expect(byKey[0]).toMatchObject({
      kind: 'issue',
      id: named.id,
      issueKey: `MKT-${named.sequenceNumber}`,
    });
    expect(byKey.filter((hit) => hit.id === named.id && hit.kind === 'issue')).toHaveLength(1);

    const member = await ctx.join();
    await ctx.api
      .projects({ projectKey: 'MKT' })
      .members.post({ userId: member.userId, role: 'member' });
    const hidden = (
      await member.client.knowledge({ workspaceId: ctx.workspaceId }).search.get({
        query: { q: `OPS-${ops.sequenceNumber}` },
      })
    ).data!;
    expect(hidden.some((hit) => hit.kind === 'issue' && hit.id === ops.id)).toBe(false);
  });

  it('never returns an issue of a project the person does not read', async () => {
    const ctx = await setup();
    await ctx.issueIn('OPS', 'Password reset broken', 'Login loop.');
    const visible = await ctx.issueIn('MKT', 'Login page slow', '');
    await drain();
    const member = await ctx.join();
    await ctx.api
      .projects({ projectKey: 'MKT' })
      .members.post({ userId: member.userId, role: 'member' });

    const hits = (
      await member.client.knowledge({ workspaceId: ctx.workspaceId }).search.get({
        query: { q: 'login password' },
      })
    ).data!;
    const issues = hits.filter((hit) => hit.kind === 'issue');
    expect(issues.map((hit) => hit.id)).toEqual([visible.id]);
  });

  it('gives an agent the knowledge base and the issues of its run project only', async () => {
    const ctx = await setup();
    const ops = await ctx.issueIn('OPS', 'Password reset broken', '');
    const mkt = await ctx.issueIn('MKT', 'Login page slow', '');
    await drain();
    const agent = (
      await createAgent(ctx.api, 'MKT', { name: 'Bot', username: 'bot', kind: 'internal' })
    ).data!.agent;
    await ctx.api
      .teams({ teamId: ctx.mkt.teamId })
      ['ai-agents']({ agentId: agent.id })
      .knowledge.put({
        access: 'read',
      });
    const config = await withKnowledge(
      { id: 'a', name: 'a', instructions: '', model: 'x' } as AgentConfig,
      {
        agentId: agent.id,
        teamId: agent.teamId,
        projectId: ctx.mkt.id,
        userId: ctx.owner.userId,
        routeTools: () => ({}),
      },
    );
    const tools = config.tools as unknown as Record<
      string,
      {
        execute: (
          input: unknown,
          context: unknown,
        ) => Promise<{ results: { kind: string; id: number }[] }>;
      }
    >;
    const { results } = await tools.kb_search!.execute({ query: 'login password' }, {});
    const issues = results.filter((hit) => hit.kind === 'issue');
    expect(issues.map((hit) => hit.id)).toEqual([mkt.id]);
    expect(issues.map((hit) => hit.id)).not.toContain(ops.id);
  });

  it('answers by keywords while the embedding server is down', async () => {
    const ctx = await setup();
    const page = (await ctx.kb.pages.post({ title: 'Acme', content: 'Contact Lan Nguyen.' })).data!;
    await drain();
    stub.failing = true;
    const hits = (await ctx.kb.search.get({ query: { q: 'Lan Nguyen' } })).data!;
    expect(hits.map((hit) => hit.id)).toEqual([page.id]);
  });

  it('drops a source archived since it was indexed', async () => {
    const ctx = await setup();
    const page = (await ctx.kb.pages.post({ title: 'Acme', content: 'Contract renewal.' })).data!;
    await drain();
    await ctx.kb.pages({ pageId: page.id }).archived.put({ archived: true });
    const hits = (await ctx.kb.search.get({ query: { q: 'renewal' } })).data!;
    expect(hits.map((hit) => hit.id)).not.toContain(page.id);
  });

  it('shows the index status to the owner and starts a reindex', async () => {
    const ctx = await setup();
    await ctx.kb.pages.post({ title: 'Acme', content: 'Text.' });
    await drain();
    const index = ctx.api.workspaces({ workspaceId: ctx.workspaceId }).knowledge.index;
    const before = (await index.get()).data!;
    expect(before).toMatchObject({ waiting: 0, failed: 0, lastError: null, embeddingServer: 'up' });
    expect(before.chunks).toBeGreaterThan(0);

    const after = (await index.post()).data!;
    expect(after.waiting).toBeGreaterThan(0);

    const member = await ctx.join();
    expect(
      (await member.client.workspaces({ workspaceId: ctx.workspaceId }).knowledge.index.get())
        .status,
    ).toBe(404);
  });
});
