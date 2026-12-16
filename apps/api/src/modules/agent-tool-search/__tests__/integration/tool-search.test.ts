import { describe, it, expect, beforeEach, afterEach } from 'bun:test';
import { authedApi, createProject } from '#tests/helpers/app';
import { signUpTestUser } from '#tests/helpers/auth';
import { resetDb } from '#tests/helpers/db';
import { createAgent } from '#tests/helpers/agents';
import { createCredential } from '#tests/helpers/integrations';
import { enqueueAgentRun } from '#modules/agents/core/run-queue';
import { processAgentRuns } from '#modules/agents/core/run-poller';
import { getMastra } from '#modules/agents/core/runtime/observability';
import { setAgentBuild } from '#modules/agents/core/agent-build';
import { streamAgent } from '#modules/agents/core/runtime/index';
import { withToolSearch } from '../../build';

// An OpenAI-compatible model that searches for document tools on its first call and stops
// on the next one, keeping the tools each call was sent.
let sent: { tools?: { function: { name: string } }[] }[] = [];
let calls = 0;

function reply(stream: boolean, message: object, finish: string): Response {
  const usage = { prompt_tokens: 1, completion_tokens: 1, total_tokens: 2 };
  if (!stream) {
    return Response.json({
      id: 'x',
      object: 'chat.completion',
      created: 0,
      model: 'm',
      choices: [{ index: 0, finish_reason: finish, message: { role: 'assistant', ...message } }],
      usage,
    });
  }
  const chunk = (choice: object, extra: object = {}) =>
    `data: ${JSON.stringify({ id: 'x', object: 'chat.completion.chunk', created: 0, model: 'm', choices: [{ index: 0, ...choice }], ...extra })}\n\n`;
  const delta =
    'tool_calls' in message
      ? {
          role: 'assistant',
          tool_calls: (message.tool_calls as object[]).map((c, index) => ({ index, ...c })),
        }
      : { role: 'assistant', ...message };
  const body = chunk({ delta }) + chunk({ delta: {}, finish_reason: finish }, { usage });
  return new Response(`${body}data: [DONE]\n\n`, {
    headers: { 'content-type': 'text/event-stream' },
  });
}

const searchCall = {
  tool_calls: [
    {
      id: 'call_1',
      type: 'function',
      function: { name: 'search_tools', arguments: JSON.stringify({ query: 'create document' }) },
    },
  ],
};

const names = (call: (typeof sent)[number] | undefined) =>
  (call?.tools ?? []).map((tool) => tool.function.name);

describe('agent tool search', () => {
  let endpoint: ReturnType<typeof Bun.serve>;

  beforeEach(async () => {
    await resetDb();
    sent = [];
    calls = 0;
    endpoint = Bun.serve({
      port: 0,
      fetch: async (req) => {
        const body = (await req.json()) as (typeof sent)[number] & { stream?: boolean };
        sent.push(body);
        const stream = Boolean(body.stream);
        return calls++ === 0
          ? reply(stream, searchCall, 'tool_calls')
          : reply(stream, { content: 'Done.' }, 'stop');
      },
    });
  });

  afterEach(async () => {
    setAgentBuild();
    await endpoint.stop(true);
    await getMastra().observability.flush();
  });

  async function setup(memoryEnabled = false) {
    const owner = await signUpTestUser({ name: 'Owner' });
    const asOwner = authedApi(owner.cookie);
    await createProject(asOwner, { key: 'MKT', name: 'Marketing' });
    const view = await asOwner.projects({ projectKey: 'MKT' }).get();
    const credentialId = await createCredential(asOwner, 'MKT', {
      integrationKey: 'openai-compatible',
      credential: { apiKey: 'sk-test', baseUrl: `http://localhost:${endpoint.port}/v1` },
    });
    const agent = (
      await createAgent(asOwner, 'MKT', {
        name: 'Bot',
        username: 'bot',
        kind: 'internal',
        modelCredentialId: credentialId,
        model: 'any-model',
        tools: ['create_document', 'add_comment', 'update_issue', 'prepare_issue_import'],
        memoryEnabled,
      })
    ).data!.agent;
    return { owner, asOwner, view, agent };
  }

  async function run() {
    const { asOwner, view, agent } = await setup();
    const issue = (
      await asOwner
        .projects({ projectKey: 'MKT' })
        .issues.post({ columnId: view.data!.columns[0].id, title: 'Task' })
    ).data!;
    await enqueueAgentRun({
      agentId: agent.id,
      projectId: agent.projects[0].id,
      issueId: issue.id,
      sourceActivityId: null,
      prompt: 'do it',
    });
    await processAgentRuns();
  }

  // One chat answer: the events the agent streamed, with the thread it went to.
  async function chat(
    agent: { id: number; projects: { id: number }[] },
    userId: string,
    prompt: string,
    threadId?: string,
  ) {
    let thread: string | null = null;
    for await (const event of streamAgent(agent.id, agent.projects[0].id, prompt, {
      callerUserId: userId,
      threadId,
      chat: true,
    })) {
      if (event.type === 'thread') thread = event.threadId;
      if (event.type === 'error') throw new Error(event.message);
    }
    return thread;
  }

  it('sends the named tools and search_tools, and loads what a search finds', async () => {
    setAgentBuild(withToolSearch);
    await run();

    expect(sent).toHaveLength(2);
    const first = names(sent[0]);
    expect(first).toContain('search_tools');
    expect(first).toContain('get_project');
    expect(first).toContain('add_comment');
    // The delegation prompt tells the agent to set the status with update_issue.
    expect(first).toContain('update_issue');
    expect(first).not.toContain('create_document');
    expect(first).not.toContain('read_chat_attachment');
    expect(first).not.toContain('prepare_issue_import');
    expect(first).not.toContain('load_tool');
    expect(names(sent[1])).toContain('create_document');
  });

  it('sends the tools that read and import a file only with a message that attaches one', async () => {
    setAgentBuild(withToolSearch);
    const { owner, agent } = await setup();

    await chat(agent, owner.userId, 'hello');
    expect(names(sent[0])).not.toContain('read_chat_attachment');
    expect(names(sent[0])).not.toContain('update_issue');

    sent = [];
    await chat(
      agent,
      owner.userId,
      'Import this [file: "Jira.csv" (attachment id: 7e01be81-0000-4000-8000-000000000000)]',
    );
    expect(names(sent[0])).toContain('read_chat_attachment');
    expect(names(sent[0])).toContain('prepare_issue_import');
  });

  it('keeps a tool a search loaded for the next message of the conversation', async () => {
    setAgentBuild(withToolSearch);
    const { owner, agent } = await setup(true);

    const threadId = await chat(agent, owner.userId, 'write a document');
    expect(names(sent[1])).toContain('create_document');

    sent = [];
    await chat(agent, owner.userId, 'and another one', threadId!);
    expect(names(sent[0])).toContain('create_document');
  });

  it('sends every tool without the extension', async () => {
    await run();

    expect(names(sent[0])).toContain('create_document');
    expect(names(sent[0])).not.toContain('search_tools');
  });
});
