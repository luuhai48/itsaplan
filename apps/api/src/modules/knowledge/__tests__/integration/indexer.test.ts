import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it } from 'bun:test';
import { SQL } from 'bun';
import { db, knowledgeJob } from '@repo/db';
import { authedApi, createProject, ownWorkspaceId } from '#tests/helpers/app';
import { signUpTestUser } from '#tests/helpers/auth';
import { resetDb } from '#tests/helpers/db';
import { indexDueJobs, sweepOrphans } from '../../vector/indexer';
import { ensureVectorSchema } from '../../vector/schema';

const url = process.env.VECTOR_DATABASE_URL;
if (url && !new URL(url).pathname.includes('test')) {
  throw new Error('VECTOR_DATABASE_URL must name a database whose name contains "test".');
}
const vectors = url ? new SQL(url) : null;

// A stand-in embedding server: counts the texts it embeds, and fails while `failing` is set.
const stub = { inputs: 0, failing: false };
const server = Bun.serve({
  port: 0,
  async fetch(request) {
    if (stub.failing) return new Response('down', { status: 500 });
    const { input } = (await request.json()) as { input: string[] };
    stub.inputs += input.length;
    return Response.json({
      data: input.map((_, index) => ({ index, embedding: Array(1024).fill(index / 10) })),
    });
  },
});

describe.skipIf(!vectors)('knowledge indexing', () => {
  const v = vectors!;

  beforeAll(async () => {
    process.env.EMBEDDING_URL = `http://localhost:${server.port}/v1`;
    await v`drop table if exists knowledge_chunk`;
    await v`drop table if exists schema_version`;
    await ensureVectorSchema(v);
  });

  beforeEach(async () => {
    await resetDb();
    await v`truncate knowledge_chunk`;
    process.env.EDITION = 'pro';
    stub.inputs = 0;
    stub.failing = false;
  });

  afterEach(() => {
    delete process.env.EDITION;
  });

  afterAll(async () => {
    delete process.env.EMBEDDING_URL;
    server.stop(true);
    await v.close();
  });

  async function setup() {
    const owner = await signUpTestUser({ name: 'Owner' });
    const api = authedApi(owner.cookie);
    const workspaceId = await ownWorkspaceId(api);
    await createProject(api, { key: 'MKT', name: 'Marketing' });
    const { project, columns } = (await api.projects({ projectKey: 'MKT' }).get()).data!;
    const kb = api.knowledge({ workspaceId });
    const settings = api.workspaces({ workspaceId }).knowledge;
    const addIssue = async (title: string, description = '') =>
      (
        await api.projects({ projectKey: 'MKT' }).issues.post({
          columnId: columns[0]!.id,
          title,
          description,
        })
      ).data!.id;
    return { api, project, kb, settings, addIssue };
  }

  async function drain(): Promise<void> {
    while ((await indexDueJobs(v)) > 0);
  }

  async function chunksOf(kind: 'page' | 'issue' | 'doc', id: number): Promise<string[]> {
    const rows: { content: string }[] = await v`
      select content from knowledge_chunk
      where source_kind = ${kind} and source_id = ${id} order by chunk_index`;
    return rows.map((row) => row.content);
  }

  it('follows a page through create, edit, archive, restore and delete', async () => {
    const ctx = await setup();
    await ctx.settings.put({ enabled: true });
    const page = (await ctx.kb.pages.post({ title: 'Acme', content: 'Contact: Lan.' })).data!;
    await drain();
    expect(await chunksOf('page', page.id)).toEqual(['Acme', 'Acme\n\nContact: Lan.']);

    await ctx.kb
      .pages({ pageId: page.id })
      .patch({ version: page.version, content: 'Contact: Minh.' });
    await drain();
    expect(await chunksOf('page', page.id)).toEqual(['Acme', 'Acme\n\nContact: Minh.']);

    await ctx.kb.pages({ pageId: page.id }).archived.put({ archived: true });
    await drain();
    expect(await chunksOf('page', page.id)).toEqual([]);

    await ctx.kb.pages({ pageId: page.id }).archived.put({ archived: false });
    await drain();
    expect(await chunksOf('page', page.id)).toHaveLength(2);

    await ctx.kb.pages({ pageId: page.id }).archived.put({ archived: true });
    await ctx.kb.pages({ pageId: page.id }).delete();
    await drain();
    expect(await chunksOf('page', page.id)).toEqual([]);
  });

  it('indexes issues only while the knowledge base is on, and not in an archived project', async () => {
    const ctx = await setup();
    const before = await ctx.addIssue('Login fails', 'Users see a 500.');
    expect(await db.select().from(knowledgeJob)).toEqual([]);
    await drain();
    expect(await chunksOf('issue', before)).toEqual([]);

    await ctx.settings.put({ enabled: true });
    const after = await ctx.addIssue('Export is slow');
    await drain();
    expect(await chunksOf('issue', before)).toEqual([
      'Login fails',
      'Login fails\n\nUsers see a 500.',
    ]);
    expect(await chunksOf('issue', after)).toHaveLength(1);

    const team = ctx.api
      .teams({ teamId: ctx.project.teamId })
      .projects({ projectId: ctx.project.id });
    await team.archive.post();
    await drain();
    expect(await chunksOf('issue', before)).toEqual([]);
    await team.restore.post();
    await drain();
    expect(await chunksOf('issue', before)).toHaveLength(2);

    await ctx.settings.put({ enabled: false });
    await drain();
    expect(await chunksOf('issue', after)).toEqual([]);
  });

  it('follows a document through create, edit, Docs off, archive and delete', async () => {
    const ctx = await setup();
    await ctx.settings.put({ enabled: true });
    const project = ctx.api.projects({ projectKey: 'MKT' });
    const doc = (await project.documents.post({ title: 'Release', content: 'Tag on Friday.' }))
      .data!;
    await drain();
    expect(await chunksOf('doc', doc.id)).toEqual(['Release', 'Release\n\nTag on Friday.']);

    const edited = (
      await project.documents({ documentId: doc.id }).patch({
        version: doc.version,
        content: 'Tag on Monday.',
      })
    ).data!;
    await drain();
    expect(await chunksOf('doc', doc.id)).toEqual(['Release', 'Release\n\nTag on Monday.']);

    await project.settings.patch({ features: { documents: false } });
    await drain();
    expect(await chunksOf('doc', doc.id)).toHaveLength(2);
    await project.settings.patch({ features: { documents: true } });

    const archived = (
      await project.documents({ documentId: doc.id }).archive.post({ version: edited.version })
    ).data!;
    await drain();
    expect(await chunksOf('doc', doc.id)).toEqual([]);

    await project.documents({ documentId: doc.id }).delete(
      {},
      {
        query: { version: archived.version },
      },
    );
    await drain();
    expect(await chunksOf('doc', doc.id)).toEqual([]);

    const later = (await project.documents.post({ title: 'Later', content: 'Text.' })).data!;
    await ctx.settings.put({ enabled: false });
    await drain();
    expect(await chunksOf('doc', later.id)).toEqual([]);
  });

  it('embeds only the chunks whose text changed, and keeps one job per source', async () => {
    const ctx = await setup();
    await ctx.settings.put({ enabled: true });
    await drain();
    stub.inputs = 0;
    const long = ['First part.', 'x '.repeat(700), 'Last part.'].join('\n\n');
    let page = (await ctx.kb.pages.post({ title: 'Guide', content: long })).data!;
    for (const tail of ['Last part!', 'Last part?']) {
      page = (
        await ctx.kb.pages({ pageId: page.id }).patch({
          version: page.version,
          content: long.replace('Last part.', tail),
        })
      ).data!;
    }
    const waiting = await db.select().from(knowledgeJob);
    expect(waiting.filter((job) => job.sourceKind === 'page')).toHaveLength(1);
    await drain();
    const first = stub.inputs;
    expect(first).toBe((await chunksOf('page', page.id)).length);

    await ctx.kb.pages({ pageId: page.id }).patch({
      version: page.version,
      content: long.replace('Last part.', 'Last part, edited.'),
    });
    await drain();
    expect(stub.inputs - first).toBe(1);
  });

  it('retries a source later when the embedding server fails', async () => {
    const ctx = await setup();
    await ctx.settings.put({ enabled: true });
    await drain();
    stub.failing = true;
    const page = (await ctx.kb.pages.post({ title: 'Acme', content: 'Text.' })).data!;
    expect(await indexDueJobs(v)).toBe(1);
    const [job] = await db.select().from(knowledgeJob);
    expect(job).toMatchObject({ attempts: 1, lastError: expect.stringContaining('500') });
    expect(job!.nextAttemptAt.getTime()).toBeGreaterThan(Date.now());
    expect(await indexDueJobs(v)).toBe(0);

    stub.failing = false;
    await db.update(knowledgeJob).set({ nextAttemptAt: new Date() });
    await drain();
    expect(await chunksOf('page', page.id)).toHaveLength(2);
    expect(await db.select().from(knowledgeJob)).toEqual([]);
  });

  it('gives each job to one indexer when two run together', async () => {
    const ctx = await setup();
    await ctx.settings.put({ enabled: true });
    const pages = [];
    for (let i = 0; i < 20; i++) {
      pages.push((await ctx.kb.pages.post({ title: `Page ${i}`, content: 'Text.' })).data!);
    }
    await drain();
    stub.inputs = 0;
    for (const page of pages) {
      await ctx.kb.pages({ pageId: page.id }).patch({ version: page.version, content: 'New.' });
    }
    const taken = await Promise.all([indexDueJobs(v), indexDueJobs(v)]);
    expect(taken[0]! + taken[1]!).toBe(pages.length);
    await drain();
    expect(stub.inputs).toBe(pages.length);
  });

  it('deletes the chunks of a source that no longer exists', async () => {
    const embedding = `[${Array(1024).fill(0).join(',')}]`;
    await v`insert into knowledge_chunk
      (workspace_id, source_kind, source_id, chunk_index, content, content_hash, embedding)
      values (1, 'issue', 999999, 0, 'x', 'h', ${embedding}::vector)`;
    expect(await sweepOrphans(v)).toBe(1);
    expect(await chunksOf('issue', 999999)).toEqual([]);
  });
});
