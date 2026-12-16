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
  // Topics no source covers: a query naming them is far from every source.
  ['retrospective'],
  ['kanban'],
  ['okr'],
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
        // "appendix" moves a text about 0.04 off its topic: within the spread, past the gap.
        if (text.toLowerCase().includes('appendix')) embedding[TOPICS.length] = 0.3;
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
    const renewal = (await ctx.kb.search.get({ query: { q: 'When is the renewal?' } })).data!.hits;
    const acme = renewal.findIndex((hit) => hit.id === page.id);
    expect(acme).toBeLessThan(2);
    expect(renewal[acme]).toMatchObject({ kind: 'page', title: 'Acme', issueKey: null });
    expect(renewal[acme]!.snippet).toBe('The contract runs to May 2027.');

    const login = (await ctx.kb.search.get({ query: { q: 'Lỗi đăng nhập' } })).data!;
    expect(login.hits[0]).toMatchObject({
      kind: 'issue',
      id: issue.id,
      issueKey: `MKT-${issue.sequenceNumber}`,
    });
  });

  it('drops sources far from the best match and says when the best one stands apart', async () => {
    const ctx = await setup();
    await ctx.kb.pages.post({ title: 'Acme', content: 'The contract runs to May 2027.' });
    const issue = await ctx.issueIn('MKT', 'Users cannot sign in', 'Wrong password error.');
    await ctx.issueIn('MKT', 'Dark mode', 'Add a dark theme.');
    await drain();

    const login = (await ctx.kb.search.get({ query: { q: 'Lỗi đăng nhập' } })).data!;
    expect(login.hits.map((hit) => hit.id)).toEqual([issue.id]);
    expect(login.confident).toBe(true);

    // Acme and the seeded Customers section are equally near, so neither stands apart.
    const renewal = (await ctx.kb.search.get({ query: { q: 'When is the renewal?' } })).data!;
    expect(renewal.hits.length).toBeGreaterThanOrEqual(2);
    expect(renewal.hits.every((hit) => hit.kind === 'page')).toBe(true);
    expect(renewal.confident).toBe(false);
  });

  it('finds the issues the person reads by meaning, as full issue hits with no pages', async () => {
    const ctx = await setup();
    await ctx.kb.pages.post({ title: 'Login help', content: 'Reset your password here.' });
    const issue = await ctx.issueIn('MKT', 'Users cannot sign in', 'Wrong password error.');
    await ctx.issueIn('OPS', 'Password reset broken', 'Login loop.');
    await ctx.issueIn('MKT', 'Dark mode', 'Add a dark theme.');
    await drain();
    const member = await ctx.join();
    await ctx.api
      .projects({ projectKey: 'MKT' })
      .members.post({ userId: member.userId, role: 'member' });
    const issues = member.client.knowledge({ workspaceId: ctx.workspaceId })['palette-search'];

    const login = (await issues.get({ query: { q: 'Lỗi đăng nhập' } })).data!;
    expect(login.issues.map((hit) => hit.id)).toEqual([issue.id]);
    expect(login.issues[0]).toMatchObject({
      identifier: `MKT-${issue.sequenceNumber}`,
      projectKey: 'MKT',
      column: { stateType: expect.any(String) },
    });
    expect(login.confident).toBe(true);

    // Half of this query is on the topic of the issue, so the issue is the nearest by far, yet
    // too far to be a clear match.
    const vague = (await issues.get({ query: { q: 'password retrospective kanban okr' } })).data!;
    expect(vague.issues.map((hit) => hit.id)).toEqual([issue.id]);
    expect(vague.confident).toBe(false);
  });

  it('puts the issue a query names by key first, within the projects the person reads', async () => {
    const ctx = await setup();
    // More issues than results, so the named one is not found by chance.
    const issues = [];
    for (let n = 0; n < 12; n++) issues.push(await ctx.issueIn('MKT', `Task ${n}`, ''));
    const ops = await ctx.issueIn('OPS', 'Ops task', '');
    await drain();
    const named = issues[0]!;

    const byKey = (await ctx.kb.search.get({ query: { q: ` mkt-${named.sequenceNumber} ` } })).data!
      .hits;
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
    ).data!.hits;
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
    ).data!.hits;
    const issues = hits.filter((hit) => hit.kind === 'issue');
    expect(issues.map((hit) => hit.id)).toEqual([visible.id]);
  });

  it('gives an agent the knowledge base, and the issues and public documents of its run project', async () => {
    const ctx = await setup();
    const ops = await ctx.issueIn('OPS', 'Password reset broken', '');
    const mkt = await ctx.issueIn('MKT', 'Login page slow', '');
    const mktDocs = ctx.api.projects({ projectKey: 'MKT' }).documents;
    const publicDoc = (await mktDocs.post({ title: 'Login guide', content: 'Password.' })).data!;
    await mktDocs.post({ title: 'Login secrets', content: 'Password.', isPrivate: true });
    await ctx.api
      .projects({ projectKey: 'OPS' })
      .documents.post({ title: 'Ops login', content: 'Password.' });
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
        prompt: '',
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
    const docs = results.filter((hit) => hit.kind === 'doc');
    expect(docs.map((hit) => hit.id)).toEqual([publicDoc.id]);
  });

  it('finds documents by meaning, with the private ones the person may open', async () => {
    const ctx = await setup();
    const docs = ctx.api.projects({ projectKey: 'MKT' }).documents;
    const open = (await docs.post({ title: 'Sign-in guide', content: 'Reset a password.' })).data!;
    const hidden = (
      await docs.post({ title: 'Login secrets', content: 'Password vault.', isPrivate: true })
    ).data!;
    const shared = (
      await docs.post({ title: 'Login runbook', content: 'Password policy.', isPrivate: true })
    ).data!;
    await ctx.api
      .projects({ projectKey: 'OPS' })
      .documents.post({ title: 'Ops login', content: 'Password rotation.' });
    await drain();
    const member = await ctx.join();
    await ctx.api
      .projects({ projectKey: 'MKT' })
      .members.post({ userId: member.userId, role: 'member' });
    await docs({ documentId: shared.id }).access.post({
      version: shared.version,
      isPrivate: true,
      memberIds: [member.userId],
    });
    const search = (q: string) =>
      member.client.knowledge({ workspaceId: ctx.workspaceId })['palette-search'].get({
        query: { q },
      });

    const login = (await search('đăng nhập')).data!;
    expect(login.documents.map((doc) => doc.id).sort()).toEqual([open.id, shared.id].sort());
    expect(login.documents.find((doc) => doc.id === shared.id)).toMatchObject({
      title: 'Login runbook',
      isPrivate: true,
      projectId: ctx.mkt.id,
    });
    expect(login.documents.map((doc) => doc.id)).not.toContain(hidden.id);

    const owner = (
      await ctx.api.knowledge({ workspaceId: ctx.workspaceId })['palette-search'].get({
        query: { q: 'đăng nhập' },
      })
    ).data!;
    expect(owner.documents.map((doc) => doc.id)).toContain(hidden.id);
    expect(owner.documents).toHaveLength(4);
    // The KB rail links pages and issues only.
    const rail = (await ctx.kb.search.get({ query: { q: 'đăng nhập' } })).data!.hits;
    expect(rail.some((hit) => hit.kind === 'doc')).toBe(false);

    await ctx.api
      .projects({ projectKey: 'MKT' })
      .settings.patch({ features: { documents: false } });
    expect((await search('đăng nhập')).data!.documents).toEqual([]);
  });

  it('is not confident when the nearest source is a document the person cannot open', async () => {
    const ctx = await setup();
    const docs = ctx.api.projects({ projectKey: 'MKT' }).documents;
    await docs.post({ title: 'Renewals', content: 'Contract terms.', isPrivate: true });
    const issue = await ctx.issueIn('MKT', 'Renewal appendix', '');
    await drain();
    const member = await ctx.join();
    await ctx.api
      .projects({ projectKey: 'MKT' })
      .members.post({ userId: member.userId, role: 'member' });
    const result = (
      await member.client.knowledge({ workspaceId: ctx.workspaceId })['palette-search'].get({
        query: { q: 'gia hạn hợp đồng' },
      })
    ).data!;
    expect(result.documents).toEqual([]);
    expect(result.issues.map((hit) => hit.id)).toEqual([issue.id]);
    expect(result.confident).toBe(false);
  });

  it('finds a source by its title when its text is on another topic', async () => {
    const ctx = await setup();
    const doc = (
      await ctx.api.projects({ projectKey: 'MKT' }).documents.post({
        title: 'Renewals',
        content: 'Kanban columns and OKR targets for the next quarter.',
      })
    ).data!;
    await ctx.issueIn('MKT', 'Users cannot sign in', 'Wrong password error.');
    await drain();
    const result = (
      await ctx.api.knowledge({ workspaceId: ctx.workspaceId })['palette-search'].get({
        query: { q: 'gia hạn' },
      })
    ).data!;
    expect(result).toMatchObject({ confident: true, firstKind: 'doc' });
    expect(result.documents.map((hit) => hit.id)).toEqual([doc.id]);
  });

  it('shows the text of a source found by its title as the snippet', async () => {
    const ctx = await setup();
    await ctx.kb.pages.post({ title: 'Login', content: 'Kanban columns for the quarter.' });
    await drain();
    const hits = (await ctx.kb.search.get({ query: { q: 'đăng nhập' } })).data!.hits;
    expect(hits[0]).toMatchObject({ title: 'Login', snippet: 'Kanban columns for the quarter.' });
  });

  it('says when the best hit by meaning is a document', async () => {
    const ctx = await setup();
    const doc = (
      await ctx.api
        .projects({ projectKey: 'MKT' })
        .documents.post({ title: 'Renewals', content: 'Contract terms.' })
    ).data!;
    await ctx.issueIn('MKT', 'Dark mode', 'Add a dark theme.');
    await drain();
    const result = (
      await ctx.api.knowledge({ workspaceId: ctx.workspaceId })['palette-search'].get({
        query: { q: 'gia hạn hợp đồng' },
      })
    ).data!;
    expect(result.documents.map((hit) => hit.id)).toEqual([doc.id]);
    expect(result.issues).toEqual([]);
    expect(result).toMatchObject({ confident: true, firstKind: 'doc' });
  });

  it('answers by keywords while the embedding server is down', async () => {
    const ctx = await setup();
    const page = (await ctx.kb.pages.post({ title: 'Acme', content: 'Contact Lan Nguyen.' })).data!;
    await drain();
    stub.failing = true;
    const result = (await ctx.kb.search.get({ query: { q: 'Lan Nguyen' } })).data!;
    expect(result.hits.map((hit) => hit.id)).toEqual([page.id]);
    expect(result.confident).toBe(false);
  });

  it('matches keywords only when nearly the whole query is in the text', async () => {
    const ctx = await setup();
    await ctx.kb.pages.post({ title: 'Boards', content: 'See the MKT board.' });
    await drain();
    stub.failing = true;
    // "MKT-1" shares the word MKT with the page, two thirds of its trigrams.
    const hits = (await ctx.kb.search.get({ query: { q: 'MKT-1' } })).data!.hits;
    expect(hits).toEqual([]);
  });

  it('drops a source archived since it was indexed', async () => {
    const ctx = await setup();
    const page = (await ctx.kb.pages.post({ title: 'Acme', content: 'Contract renewal.' })).data!;
    await drain();
    await ctx.kb.pages({ pageId: page.id }).archived.put({ archived: true });
    const hits = (await ctx.kb.search.get({ query: { q: 'renewal' } })).data!.hits;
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
