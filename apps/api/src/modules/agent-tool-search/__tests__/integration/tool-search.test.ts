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
import { withToolSearch } from '../../build';

// An OpenAI-compatible model that searches for document tools on its first call and stops
// on the next one, keeping the tools each call was sent.
let sent: { tools?: { function: { name: string } }[] }[] = [];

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
    endpoint = Bun.serve({
      port: 0,
      fetch: async (req) => {
        const body = (await req.json()) as (typeof sent)[number] & { stream?: boolean };
        sent.push(body);
        const stream = Boolean(body.stream);
        return sent.length === 1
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

  async function run() {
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
        tools: ['create_document', 'add_comment', 'update_issue'],
      })
    ).data!.agent;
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

  it('sends the named tools and search_tools, and loads what a search finds', async () => {
    setAgentBuild(withToolSearch);
    await run();

    expect(sent).toHaveLength(2);
    const first = names(sent[0]);
    expect(first).toContain('search_tools');
    expect(first).toContain('get_project');
    expect(first).toContain('add_comment');
    expect(first).not.toContain('create_document');
    expect(first).not.toContain('load_tool');
    expect(names(sent[1])).toContain('create_document');
  });

  it('sends every tool without the extension', async () => {
    await run();

    expect(names(sent[0])).toContain('create_document');
    expect(names(sent[0])).not.toContain('search_tools');
  });
});
